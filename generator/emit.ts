import { createHash } from "node:crypto";
import { type Shapes, responseType } from "./decode.ts";
import { request } from "./request.ts";
import { checks } from "./errors.ts";
import { tencent } from "./tencent.ts";
import { binaryMember, response } from "./response.ts";
import type { CborCodecs } from "./aws-cbor.ts";
import type { QueryCodecs } from "./aws-query.ts";
import { awsProtocol, awsCall } from "./aws.ts";
import { type Model, type Operation, snake, pascal, Unsupported, quote } from "./model.ts";

export function emit(
  model: Model,
  op: Operation,
  shapes: Shapes,
  qualified: boolean,
  codecs: QueryCodecs,
  binaryCodecs: CborCodecs,
) {
  if (model.provider === "modal") throw new Unsupported("gRPC");
  if (model.provider === "acme") throw new Unsupported("ACME JWS");
  const tc = model.provider === "tencentcloud" ? tencent(model, op) : undefined;
  if (!["OperationMethod", "PaginatedOperationMethod"].includes(op.kind))
    throw new Unsupported("streaming");
  const aws = model.provider === "aws" ? awsProtocol(model, op) : undefined;
  const xml = aws?.version === "xml" ? codecs : undefined;
  const rest = !!xml || aws?.version === "rest";
  const rpc = aws && !rest;
  const bindings = Object.values(model.shapes[op.output]?.members ?? {}).flatMap((m) =>
    Object.keys(m.traits ?? {}),
  );
  const binary =
    !rpc &&
    Object.values(model.shapes[op.output]?.members ?? {}).some((m) => binaryMember(model, m));
  if (binary && (op.pagination || tc)) throw new Unsupported("paginated or signed binary response");
  const base = (qualified ? model.resource + "_" : "") + op.name;
  const raw = snake(base);
  const fn =
    raw.length <= 118
      ? raw
      : raw.slice(0, 101) + "_" + createHash("sha256").update(base).digest("hex").slice(0, 12);
  const prefix = pascal(fn);
  if (!/^[A-Z][A-Za-z0-9]*$/.test(prefix)) throw new Unsupported("invalid operation name");
  const req = rpc ? undefined : request(model, op, prefix, fn, shapes, xml, aws?.glacierVersion);
  const input = rpc ? shapes.resolve(model, op.input) : prefix + "Request";
  const special =
    binary ||
    (xml && Object.keys(model.shapes[op.output]?.members ?? {}).length > 0) ||
    (rest && bindings.includes("smithy.api#httpPayload")) ||
    (!rpc && bindings.some((k) => /#http(?:Header|PrefixHeaders|ResponseCode)$/.test(k)))
      ? response(model, op, shapes, prefix, xml)
      : undefined;
  const type =
    special?.type ?? (aws ? shapes.resolve(model, op.output) : responseType(model, op, shapes));
  const paged = model.provider === "cloudflare" && !!op.pagination;
  const ret = paged ? "Page<" + type + ">" : type;
  const empty =
    type === "UnitObject" ||
    (model.shapes[op.output]?.type === "structure" &&
      !Object.keys(model.shapes[op.output]?.members ?? {}).length);
  const query = aws?.apiVersion
    ? codecs.operation(op, aws.version === "ec2", aws.apiVersion, empty)
    : undefined;
  const cbor = aws?.version === "cbor" ? binaryCodecs.operation(op, empty) : undefined;
  const wire = query ?? cbor;
  const errors = checks(
    model,
    op,
    prefix,
    !special && !wire && !(xml && empty),
    binary,
    query || xml ? "xml" : cbor ? "cbor" : undefined,
  );
  const decodePayload = "std.json.decode<" + type + ">(payload)?";
  const expression =
    special?.expression ??
    (empty && xml
      ? type + " {}"
      : empty
        ? "if payload.is_empty() { std.json.decode<" +
          type +
          '>("{}")? } else { ' +
          decodePayload +
          " }"
        : decodePayload);
  const decode = paged
    ? ["    let value = " + expression, "    Page { value: move value, info: move result.info }"]
    : ["    " + expression];
  if (binary && req?.nextLink) throw new Unsupported("paginated download");
  const send = binary ? "download" : req?.rawBytes ? "send_bytes" : "send_headers";
  const body = binary && !req?.rawBytes ? "std.bytes.of_str(req.body)" : "req.body";
  const call = aws
    ? awsCall(aws, op, binary, !!req?.rawBytes, !!req?.rawText)
    : tc
      ? "tencent_send(client, " +
        [tc.service, tc.action, tc.version].map(quote).join(", ") +
        ", req.body, req.headers)"
      : send + "(client, " + quote(op.method) + ", req.path, " + body + ", req.headers)";
  const code = [
    ...(req ? ["/// " + op.method + " " + op.uri, req.code, ""] : []),
    ...(special ? [special.code, ""] : []),
    errors.error,
    "",
    "/// " +
      model.provider +
      " " +
      model.resource +
      "." +
      op.name +
      " (" +
      op.method +
      " " +
      op.uri +
      ")",
    "pub fn r#" +
      fn +
      (req?.endpoint
        ? "(endpoint: " + req.endpoint.type
        : "(client: " +
          (aws?.bearer
            ? "AwsBearerClient"
            : aws?.unsigned
              ? "AwsPublicClient"
              : aws
                ? "AwsClient"
                : tc
                  ? "TencentClient"
                  : "Client")) +
      ", input: " +
      input +
      ") -> " +
      ret,
    "    needs { Transport" +
      ((aws && !aws.unsigned && !aws.bearer) || tc || req?.azureDate ? ", std.sys.Clock" : "") +
      " } fails { " +
      prefix +
      "Error } {",
    ...(wire?.prepare ?? []),
    ...(req?.endpoint
      ? [
          "    let client = match (try " +
            req.endpoint.resolve +
            ") { .Ok(v) => v, .Err(e) => fail .Transport(e) }",
        ]
      : []),
    ...(req?.azureDate
      ? [
          '    client.headers.push(Header { name: "x-ms-version", value: ' +
            quote(req.azureDate) +
            " })",
          '    client.headers.push(Header { name: "x-ms-date", value: http_date(std.sys.Clock.wall()) })',
        ]
      : []),
    ...(req?.nextLink
      ? [
          "    let res = if input." + req.nextLink + " is .Some(link) {",
          "        match (try page_request(client, link, " +
            (req.apiVersion ? quote(req.apiVersion) : '""') +
            ")) { .Ok(v) => v, .Err(e) => fail .Transport(e) }",
          "    } else {",
        ]
      : []),
    ...(req
      ? [
          !req.canFail
            ? "    let req = prepare_" + fn + "(input)"
            : "    let req = match (try prepare_" +
              fn +
              "(input)) { .Ok(v) => v, .Err(e) => fail .Transport(e) }",
        ]
      : []),
    (req?.nextLink ? "        " : binary ? "    let (res, data) = " : "    let res = ") +
      "match (try " +
      call +
      ") { .Ok(v) => v, .Err(e) => fail .Transport(e) }",
    ...(req?.nextLink ? ["    }"] : []),
    // REST-XML operations with no output never parse a successful response.
    // Error tags are optional, so Blood rejects a catch for a decoder that cannot fail.
    ...(xml && empty && !special
      ? [...errors.lines, ...decode]
      : [
          "    try {",
          ...[...errors.lines, ...(wire?.decode ?? decode)].map((line) => "    " + line),
          "    } catch { std.json.Bad { .. } => fail .Decode, _ => ? }",
        ]),
    "}",
  ].join("\n");
  return { fn, code, endpoint: req?.endpoint, unmatched: errors.unmatched };
}
