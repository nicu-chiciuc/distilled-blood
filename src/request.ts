import { xmlRoot, xmlElement } from "./aws-xml.ts";
import type { QueryCodecs } from "./aws-query.ts";
import { endpointFor } from "./endpoint.ts";
import { binaryMember } from "./response.ts";
import { bracketQuery, formBody } from "./form.ts";
import { fieldName, kindOf, nullable, type Shapes } from "./decode.ts";
import { enumText } from "./enum.ts";
import { quote, Unsupported, type Model, type Operation } from "./model.ts";

function text(model: Model, target: string, type: string, value: string) {
  switch (kindOf(model, target)) {
    case "string":
      return value;
    case "timestamp":
      if (type === "AwsTimestamp")
        return "url_number(std.json.encode(" + value + ".epoch_seconds))";
      if (type === "JsonDateTime") return "std.time.format_rfc3339(" + value + ".value)";
      throw new Unsupported("timestamp binding: " + target);
    case "intEnum":
    case "enum":
      return enumText(type, value);
    case "float":
    case "double":
      return "url_number(std.json.encode(" + value + "))";
    case "boolean":
    case "byte":
    case "short":
    case "integer":
    case "long":
      return "std.json.encode(" + value + ")";
    default:
      throw new Unsupported("complex URL or header parameter: " + target);
  }
}

export function request(
  model: Model,
  op: Operation,
  prefix: string,
  fn: string,
  shapes: Shapes,
  xml?: QueryCodecs,
  glacierVersion?: string,
) {
  const method = op.method;
  const aws = model.provider === "aws";
  const google = model.provider === "google" || model.provider === "gcp";
  const restli = model.provider === "linkedin" && /^\/(rest|v2)\//.test(op.uri);
  const [route, fixed] = aws || restli ? op.uri.split("?") : [op.uri];
  if (
    (aws || restli) &&
    (op.uri.split("?").length > 2 ||
      (fixed !== undefined && !/^[\w.~-]+(?:=[\w.~-]*)?(?:&[\w.~-]+(?:=[\w.~-]*)?)*$/.test(fixed)))
  )
    throw new Unsupported("nonstandard route");
  const traits = model.shapes[op.id]?.traits ?? {};
  const upload =
    model.provider === "google"
      ? (traits["com.gcp.protocols#mediaUpload"] as { root: string; path: string } | undefined)
      : undefined;
  if (
    upload &&
    (!/^https:\/\/[a-z0-9.-]+\.googleapis\.com\/$/.test(upload.root) ||
      !upload.path.startsWith("upload/") ||
      !upload.path.endsWith(op.uri))
  )
    throw new Unsupported("unrecognized media endpoint");
  const uri = upload
    ? upload.path.slice("upload".length)
    : google && !op.uri.startsWith("/")
      ? "/" + op.uri
      : route;
  if (
    !/^(GET|HEAD|POST|PUT|PATCH|DELETE)$/.test(method) ||
    !/^\/(?!\/)/.test(uri) ||
    /[?#\s]/.test(uri)
  )
    throw new Unsupported("nonstandard route");
  const input = model.shapes[op.input];
  if (input?.type !== "structure" && !(model.provider === "aws" && op.input === "smithy.api#Unit"))
    throw new Unsupported("unresolved request shape");
  const fields: string[] = [],
    labels: string[] = [],
    params: string[] = [],
    body: string[] = [],
    headers: string[] = [];
  const http = (traits["smithy.api#http"] ?? {}) as Record<string, unknown>;
  const endpoint = upload
    ? {
        type: "GoogleMediaClient",
        code: "",
        labels: new Set<string>(),
        resolve: "google_media_client(endpoint, " + quote(upload.root.slice(0, -1)) + ")",
      }
    : endpointFor(model, op, http);
  const azureDate =
    model.provider === "azure" && http.apiVersionHeader === "x-ms-version" && !!http.apiVersion;
  const contentType = http.contentType ?? traits["com.distilled.openapi#contentType"];
  const form = formBody(model, op);
  const multipart = contentType === "multipart" && method !== "GET" && method !== "HEAD";
  const parts: string[] = [];
  if (
    contentType &&
    !multipart &&
    !["form-urlencoded", "application/x-www-form-urlencoded"].includes(String(contentType))
  )
    throw new Unsupported("request media: " + contentType);
  const rawBytes = Object.values(input?.members ?? {}).some(
    (m) => m.traits?.["smithy.api#httpPayload"] !== undefined && kindOf(model, m.target) === "blob",
  );
  const rawMember = Object.values(input?.members ?? {}).find(
    (m) => m.traits?.["smithy.api#httpPayload"] !== undefined,
  );
  const media =
    rawMember &&
    (http.bodyMediaType ??
      (aws ? model.shapes[rawMember.target]?.traits?.["smithy.api#mediaType"] : undefined));
  const rawText =
    rawMember &&
    (aws || !!media) &&
    kindOf(model, rawMember.target) === "string" &&
    !nullable(rawMember);
  const download = Object.values(model.shapes[op.output]?.members ?? {}).some((m) =>
    binaryMember(model, m),
  );
  if (
    (http.bodyMediaType && !rawBytes && !rawText) ||
    http.xmlRoot ||
    (http.rawDownload && !download) ||
    http.storage
  )
    throw new Unsupported("non-JSON media");

  if (http.tokenExchange || http.authScheme) throw new Unsupported("custom credentials");
  const literalHeader = (key: string, value: unknown) =>
    headers.push(
      "    headers.push(Header { name: " + quote(key) + ", value: " + quote(String(value)) + " })",
    );
  const literalQuery = (key: string, value: unknown) =>
    params.push(
      "    append_query_param(mut path, " + quote(key) + ", " + quote(String(value)) + ")",
    );
  const restliMethod = traits["com.linkedin#restliMethod"];
  if (restliMethod !== undefined) {
    if (!restli || typeof restliMethod !== "string" || !/^[A-Z_]+$/.test(restliMethod))
      throw new Unsupported("LinkedIn REST.li method");
    literalHeader("X-RestLi-Method", restliMethod);
  }
  if (glacierVersion) literalHeader("X-Amz-Glacier-Version", glacierVersion);
  if (fixed)
    for (const pair of fixed.split("&")) {
      const [key, value] = pair.split("=");
      if (value) literalQuery(key, value);
      else params.push("    append_query_param(mut path, " + quote(key) + ', "")');
    }
  if (model.provider === "azure" && !azureDate && http.apiVersion) {
    if (http.apiVersionHeader) literalHeader(String(http.apiVersionHeader), http.apiVersion);
    else literalQuery("api-version", http.apiVersion);
  }
  for (const [key, value] of Object.entries(http.query ?? {})) literalQuery(key, value);
  for (const [key, value] of Object.entries(http.headers ?? {})) literalHeader(key, value);
  if (http.jsonContentType) literalHeader("Content-Type", http.jsonContentType);
  if (http.accept) literalHeader("Accept", http.accept);
  let nextLink: string | undefined;
  let defaultAlt = google ? 'append_query_param(mut path, "alt", "json")' : "";
  let rootBody: string | undefined;
  let canFail = form || multipart || !!upload;
  let mediaField: string | undefined, mimeField: string | undefined;
  const isMerge = (traits: Record<string, unknown>) =>
    Object.keys(traits).some((k) => k.endsWith("#mergePatch"));
  const patch =
    method === "PATCH" && Object.values(input?.members ?? {}).some((m) => isMerge(m.traits ?? {}));
  let patchType: string | undefined;
  let mergeFields = 0;
  const seen = new Set<string>();
  const pattern = /\{(\+?)([\w-]+)(\+?)\}/g;
  const expected = new Map([...uri.matchAll(pattern)].map((m) => [m[2], m[0]]));
  if (/[{}]/.test(uri.replace(pattern, ""))) throw new Unsupported("unrecognized path template");
  for (const [key, member] of Object.entries(input?.members ?? {})) {
    const t = member.traits ?? {};
    if (endpoint?.labels.has(key)) continue;
    if (upload && ("com.gcp.protocols#media" in t || "com.gcp.protocols#mediaContentType" in t)) {
      const bytes = "com.gcp.protocols#media" in t;
      if (
        "smithy.api#required" in t ||
        (bytes ? mediaField : mimeField) ||
        kindOf(model, member.target) !== (bytes ? "blob" : "string")
      )
        throw new Unsupported("unsupported media field: " + key);
      const prop = "r#" + fieldName(key, seen);
      fields.push("    pub " + prop + ": Option<" + (bytes ? "Vec<u8>" : "str") + "> = .None,");
      if (bytes) mediaField = prop;
      else mimeField = prop;
      continue;
    }
    const label = "smithy.api#httpLabel" in t;
    const query = t["smithy.api#httpQuery"];
    const header = t["smithy.api#httpHeader"];
    const payload = "smithy.api#httpPayload" in t || "com.distilled.codegen#spread" in t;
    const need =
      label ||
      "smithy.api#required" in t ||
      (model.provider === "aws" && "smithy.api#idempotencyToken" in t);
    if (
      ["com.azure.protocols#hostLabel", "com.ui#console", "smithy.api#hostLabel"].some(
        (k) => k in t,
      )
    )
      throw new Unsupported("dynamic endpoint: " + key);
    if (
      key === "nextLink" &&
      op.pagination?.inputToken === key &&
      ["azure", "microsoft-graph"].includes(model.provider) &&
      !need &&
      kindOf(model, member.target) === "string"
    ) {
      nextLink = "r#" + fieldName(key, seen);
      fields.push("    pub " + nextLink + ": Option<str> = .None,");
      continue;
    }
    if (isMerge(t)) {
      if (!patch) throw new Unsupported("unexpected merge patch");
      mergeFields++;
    }
    const deep = t["com.cloudflare.protocols#deepQuery"];
    const complex = Object.keys(t).find((k) =>
      /#(?:formdata|queryparams|httpqueryparams|deepquery|multipart|rawbody|binary|httpcookie|stringencoded|httpprefixheaders)/i.test(
        k,
      ),
    );
    const expand = t["com.distilled.openapi#queryParams"] !== undefined;
    const part = multipart && !label && !query && !header && !deep;
    const byFilename = part && "com.cloudflare.protocols#formDataFile" in t;
    if (part && payload) throw new Unsupported("multipart whole-body upload");
    if (
      complex &&
      !(
        part &&
        (complex.endsWith("#stringEncoded") || (byFilename && complex.endsWith("#formDataFile")))
      ) &&
      !(
        complex === "distilled.protocols#stringEncoded" &&
        (query || (kindOf(model, member.target) === "boolean" && !payload && !label && !header))
      ) &&
      !deep &&
      !(query && expand && complex.endsWith("#queryParams"))
    )
      throw new Unsupported("unsupported binding " + complex + ": " + key);
    // Distilled sends ordinary GET body members only when populated.
    if (
      !deep &&
      !label &&
      !query &&
      !header &&
      (method === "HEAD" || (method === "GET" && payload))
    )
      throw new Unsupported("unbound read argument: " + key);
    const kind = kindOf(model, member.target);
    const element = model.shapes[member.target]?.member;
    const files =
      part &&
      ((kind === "list" && element && kindOf(model, element.target) === "blob") ||
        (byFilename && kind === "document"));
    const file = part && kind === "blob";
    if (byFilename && !files && !file) throw new Unsupported("unsupported file field");
    const bytes = rawBytes && payload && kindOf(model, member.target) === "blob";
    if (bytes && (nullable(member) || label || query || header || form))
      throw new Unsupported("conflicting binary payload binding");
    const stamp =
      t["smithy.api#timestampFormat"] ??
      model.shapes[member.target]?.traits?.["smithy.api#timestampFormat"] ??
      (header ? "http-date" : "date-time");
    const time = aws && kind === "timestamp" && (label || query || header);
    if (
      time &&
      stamp !== "date-time" &&
      stamp !== "epoch-seconds" &&
      !(header && stamp === "http-date")
    )
      throw new Unsupported("timestamp binding: " + key);
    const valueType = time
      ? stamp !== "epoch-seconds"
        ? "JsonDateTime"
        : "AwsTimestamp"
      : files
        ? "Vec<Upload>"
        : file
          ? "Upload"
          : bytes
            ? "Vec<u8>"
            : shapes.resolve(model, member.target);
    const type =
      nullable(member) && !label && !query && !header ? "Option<" + valueType + ">" : valueType;
    const prop = "r#" + fieldName(key, seen);
    const defaultAccount = glacierVersion && label && key === "accountId" && type === "str";
    fields.push(
      "    pub " +
        prop +
        ": " +
        (defaultAccount ? 'str = "-"' : need ? type : "Option<" + type + "> = .None") +
        ",",
    );
    const v = need ? "input." + prop : "v";
    const optional = (line: string) =>
      "    " + (need ? line : "if input." + prop + " is .Some(v) { " + line + " }");
    if (part) {
      const name = quote(String(t["smithy.api#jsonName"] ?? key));
      const value = nullable(member) ? "present" : v;
      const append = (item: string) =>
        "multipart_file(mut parts, " + name + ", " + item + ", " + byFilename + ")?";
      let line = files
        ? "for file in " + value + " { " + append("file") + " }"
        : file
          ? append(value)
          : "multipart_field(mut parts, " + name + ", std.json.encode(" + value + "))?";
      if (nullable(member)) line = "if " + v + " is .Some(present) { " + line + " }";
      parts.push(optional(line));
    } else if (label) {
      const placeholder = expected.get(key);
      if (!placeholder) throw new Unsupported("unmatched path label: " + key);
      expected.delete(key);
      if (type === "str") {
        canFail = true;
        labels.push("    if " + v + ".is_empty() { fail .InvalidRequest }");
      }
      const raw = text(model, member.target, type, v);
      const greedy = placeholder.includes("+");
      if (google && greedy) canFail = true;
      const encoded = google
        ? greedy
          ? "google_resource(" + raw + ")?"
          : "google_component(" + raw + ")"
        : "escape(" + raw + ")" + (greedy ? '.replace("%2F", "/")' : "");
      labels.push("    path = path.replace(" + quote(placeholder) + ", " + encoded + ")");
    } else if (typeof deep === "string") {
      const obj = model.shapes[member.target];
      if (obj?.type !== "structure") throw new Unsupported("deep query type: " + key);
      const names = new Set<string>();
      for (const [part, sub] of Object.entries(obj.members ?? {})) {
        const name = quote(deep + "." + String(sub.traits?.["smithy.api#jsonName"] ?? part));
        const access = v + ".r#" + fieldName(part, names);
        const required = sub.traits?.["smithy.api#required"] !== undefined;
        const value = text(
          model,
          sub.target,
          shapes.resolve(model, sub.target),
          required ? access : "item",
        );
        const add = "append_query_param(mut path, " + name + ", " + value + ")";
        params.push(optional(required ? add : "if " + access + " is .Some(item) { " + add + " }"));
      }
    } else if (restli && query) {
      params.push(
        optional(
          "restli_query(mut path, " + quote(String(query)) + ", std.json.encode(" + v + "))?",
        ),
      );
      canFail = true;
    } else if (query || header) {
      if (google && query === "alt")
        defaultAlt = need ? "" : "if input." + prop + " is .None { " + defaultAlt + " }";
      if (patch && need && kind === "enum" && String(header).toLowerCase() === "content-type")
        patchType = enumText(type, v);
      const item = model.shapes[member.target]?.member;
      const keyText = quote(String(query || header));
      const serialize = (value: string) =>
        query
          ? "append_query_param(mut path, " + keyText + ", " + value + ")"
          : "headers.push(Header { name: " + keyText + ", value: " + value + ".clone() })";
      let line: string;
      const comma = Object.keys(t).some((k) => k.endsWith("#commaDelimited"));
      const nested = ["structure", "map", "document", "union", "list"];
      const compound = item
        ? nullable(item) ||
          model.shapes[member.target].traits?.["smithy.api#sparse"] !== undefined ||
          nested.includes(kindOf(model, item.target))
        : nested.includes(kindOf(model, member.target));
      if (query && bracketQuery(model, member)) {
        line = "form_query(mut path, " + keyText + ", std.json.encode(" + v + "))?";
        canFail = true;
      } else if (query && (expand || (compound && !comma))) {
        line =
          "dotted_query(mut path, " + (expand ? '""' : keyText) + ", std.json.encode(" + v + "))?";
        canFail = true;
      } else if (item) {
        if (compound) throw new Unsupported("non-scalar delimited parameter: " + key);
        const scalar = text(model, item.target, shapes.resolve(model, item.target), "item");
        if (header || comma) {
          line =
            "let values: Vec<str> = []; for item in " +
            v +
            " { values.push(" +
            scalar +
            ".clone()) }; " +
            serialize('std.text.join(values, ",")');
        } else line = "for item in " + v + " { " + serialize(scalar) + " }";
      } else
        line = serialize(
          time && stamp === "http-date"
            ? "http_date(" + v + ".value)"
            : text(model, member.target, type, v),
        );
      (query ? params : headers).push(optional(line));
    } else if (xml) {
      if (payload && !["structure", "union"].includes(kind))
        throw new Unsupported("AWS XML raw request");
      const call = xml.writeXml(member, v);
      const root = xmlRoot(model, op, payload ? member : undefined);
      if (payload) {
        if (body.length || rootBody) throw new Unsupported("mixed XML payload");
        rootBody = '""';
        body.push(
          optional("body.push(" + root.open + "); " + call + "; body.push(" + root.close + ")"),
        );
      } else {
        if (rootBody) throw new Unsupported("mixed XML payload");
        body.push(optional(xmlElement(model, member, key, call)));
      }
      canFail = true;
    } else if (payload) {
      if (rootBody) throw new Unsupported("multiple payloads");
      if (bytes) {
        rootBody = need
          ? v + ".clone()"
          : "if input." + prop + " is .Some(v) { v.clone() } else { [] }";
        continue;
      }
      const encoded = rawText ? v + ".clone()" : "std.json.encode(" + v + ")";
      const empty = aws && kind === "structure" ? '"{}"' : '""';
      rootBody = need
        ? encoded
        : "if input." + prop + " is .Some(v) { " + encoded + " } else { " + empty + " }";
    } else {
      const name = quote(String(t["smithy.api#jsonName"] ?? key));
      const encoded =
        "distilled.protocols#stringEncoded" in t
          ? nullable(member)
            ? "if " + v + ' is .Some(b) { std.json.encode(std.json.encode(b)) } else { "null" }'
            : "std.json.encode(std.json.encode(" + v + "))"
          : "std.json.encode(" + v + ")";
      body.push(optional("add_member(mut body, " + name + ", " + encoded + ")"));
    }
  }
  if (expected.size) throw new Unsupported("missing path label");
  if (defaultAlt) params.push("    " + defaultAlt);
  const finalBody: string[] = [];
  if (patch && !patchType) literalHeader("Content-Type", "application/merge-patch+json");
  if (!xml && rootBody && body.length) {
    if (
      !patchType ||
      mergeFields !== body.length ||
      !rawMember ||
      kindOf(model, rawMember.target) !== "document"
    )
      throw new Unsupported("mixed body bindings");
    canFail = true;
    finalBody.push(
      "    let patch = " + rootBody,
      "    if !patch.is_empty() {",
      "        if body.len() != 2 { fail .InvalidRequest }",
      "        body = move patch",
      "    } else if " + patchType + ' != "application/merge-patch+json" { fail .InvalidRequest }',
    );
  }
  if (!xml && method === "GET" && body.length)
    finalBody.push('    if body.len() == 2 { body = "" }');
  if (form) literalHeader("Content-Type", "application/x-www-form-urlencoded");
  if (rawBytes || rawText) {
    if (!rootBody || form || nextLink || http.jsonContentType)
      throw new Unsupported("mixed binary bindings");
    const mime = quote(String(media ?? (rawText ? "text/plain" : "application/octet-stream")));
    headers.push(
      "    let typed = false",
      '    for h in headers { if std.text.eq_ignore_ascii_case(h.name, "content-type") { typed = true } }',
      '    if !typed { headers.push(Header { name: "Content-Type", value: ' + mime + " }) }",
    );
  }
  if (multipart && (nextLink || rootBody || body.length || http.jsonContentType))
    throw new Unsupported("mixed multipart body");
  const root = xml && body.length && !rootBody ? xmlRoot(model, op) : undefined;
  if (upload && (!mediaField || !mimeField || rawBytes || rawText || multipart || form || nextLink))
    throw new Unsupported("conflicting media fields");
  const bytesRequest = rawBytes || multipart || !!upload;
  const withHeaders = !!upload || multipart || headers.length > 0;
  const requestType = bytesRequest ? "BytesRequest" : "Request";
  const code = [
    "pub struct " + prefix + "Request {",
    ...fields,
    "}",
    "",
    "pub fn prepare_" +
      fn +
      "(input: " +
      prefix +
      "Request) -> " +
      requestType +
      (canFail ? " fails { TransportError }" : "") +
      " {",
    "    let path = " +
      (upload
        ? "if input." +
          mediaField +
          " is .Some(_) { " +
          quote("/" + upload.path) +
          " } else { " +
          quote(uri) +
          " }"
        : quote(uri)),
    ...labels,
    ...params,
    ...(withHeaders ? ["    let headers: Vec<Header> = []", ...headers] : []),
    ...(multipart
      ? [
          "    let parts: Vec<FormPart> = []",
          ...parts,
          "    let body = multipart_body(parts, mut headers)?",
        ]
      : xml && body.length
        ? [
            "    let body = " + (root?.open ?? '""'),
            ...body,
            ...(root ? ["    body.push(" + root.close + ")"] : []),
          ]
        : body.length
          ? ['    let body = "{"', ...body, '    body.push("}")']
          : ["    let body = " + (rootBody ?? (form ? '"{}"' : '""'))]),
    ...finalBody,
    ...(form ? ['    body = form_body(if body.is_empty() { "{}" } else { body.clone() })?'] : []),
    ...(upload
      ? [
          "    let payload = google_media_request(mut path, body, input." +
            mediaField +
            ", input." +
            mimeField +
            ", mut headers)?",
        ]
      : []),
    "    " +
      requestType +
      " { path: move path, body: move " +
      (upload ? "payload" : "body") +
      (withHeaders ? ", headers: move headers" : "") +
      " }",
    "}",
  ].join("\n");
  return {
    code,
    endpoint,
    rawBytes: bytesRequest,
    azureDate: azureDate ? String(http.apiVersion) : undefined,
    rawText: !!rawText,
    canFail,
    nextLink,
    apiVersion: http.apiVersion && !http.apiVersionHeader ? String(http.apiVersion) : "",
  };
}
