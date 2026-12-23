import type { QueryCodecs } from "./aws-query.ts";
import { fieldName, kindOf, nullable, type Shapes } from "./decode.ts";
import { pascal, quote, Unsupported, type Member, type Model, type Operation } from "./model.ts";

const header = "smithy.api#httpHeader";
const prefixHeaders = "smithy.api#httpPrefixHeaders";
const status = "smithy.api#httpResponseCode";
const payloads = ["smithy.api#httpPayload", "com.distilled.openapi#rawResponse"];
const cloudflareBytes = "com.cloudflare.protocols#binaryResponseBody";

export function binaryMember(model: Model, member: Member) {
  const t = member.traits ?? {};
  return (
    cloudflareBytes in t ||
    (payloads.some((k) => k in t) && kindOf(model, member.target) === "blob")
  );
}

const azureJson = "com.azure.protocols#jsonHeader";

function bad(expected: string, missing = false) {
  return `fail std.json.Bad { at: 0, expected: ${quote(expected)}, found: .${missing ? "Missing" : "Other"} }`;
}

function headerName(name: unknown) {
  if (typeof name !== "string" || !/^[!#$%&'*+.^_`|~a-zA-Z0-9-]+$/.test(name))
    throw new Unsupported("invalid response header name");
  return name;
}

function scalar(model: Model, member: Member, type: string) {
  const traits = member.traits ?? {};
  if (azureJson in traits || "com.distilled.openapi#jsonHeader" in traits)
    return `std.json.decode<${type}>(raw)?`;
  switch (kindOf(model, member.target)) {
    case "string":
      return "raw.clone()";
    case "enum":
      return `std.json.decode<${type}>(std.json.encode(raw))?`;
    case "intEnum":
      return `std.json.decode<${type}>(raw)?`;
    case "boolean":
      return `std.num.parse_bool(std.text.ascii_lower_str(raw)) ?? ${bad("boolean header")}`;
    case "integer":
    case "long":
    case "byte":
    case "short":
      return `std.num.parse_${type}(raw) ?? ${bad("integer header")}`;
    case "float":
    case "double":
      return `std.json.decode<${type}>(raw)?`;
    default:
      throw new Unsupported("complex response header: " + member.target);
  }
}

// A bound response is not a JSON object. Only ordinary body fields use the
// indexed JSON reader. Header names are matched independently of JSON keys.
export function response(
  model: Model,
  op: Operation,
  shapes: Shapes,
  prefix = pascal(op.name),
  xml?: QueryCodecs,
) {
  const output = model.shapes[op.output];
  if (output?.type !== "structure") throw new Unsupported("unresolved response shape");
  if (output.traits?.["com.distilled.openapi#additionalProperties"] !== undefined)
    throw new Unsupported("open response body with headers");
  const type = prefix + "Response";
  const names = new Set<string>();
  const keys = new Set<string>();
  const fields: string[] = [],
    values: string[] = [],
    prepare: string[] = [];
  let payload = false;
  let bound = !!xml;
  let binary = false;

  for (const [key, member] of Object.entries(output.members ?? {})) {
    const t = member.traits ?? {};
    const binding = [header, prefixHeaders, status, ...payloads, cloudflareBytes, azureJson].filter(
      (k) => k in t,
    );
    if (binding.length > 1) throw new Unsupported("conflicting response bindings: " + key);
    if (Object.keys(t).some((k) => /#xml/i.test(k) && (!xml || k !== "smithy.api#xmlName")))
      throw new Unsupported("XML response body");
    const bytes = binaryMember(model, member);
    if (!bytes && kindOf(model, member.target) === "blob")
      throw new Unsupported("binary response body without raw binding");
    const name = "r#" + fieldName(key, names);
    const base = bytes ? "Vec<u8>" : shapes.resolve(model, member.target);
    const inner = nullable(member) ? `Option<${base}>` : base;
    const optional = !("smithy.api#required" in t || "smithy.api#idempotencyToken" in t);
    const decl = optional ? `Option<${inner}> = .None` : inner;
    fields.push(`    pub ${name}: ${decl},`);
    const absent = optional ? ".None" : bad("required response member", true);
    const present = (value: string) => (optional ? `.Some(${value})` : value);
    const scalarValue = (value: string) => present(nullable(member) ? `.Some(${value})` : value);
    let read: string;
    if (bytes) {
      if (payload) throw new Unsupported("multiple response payloads");
      binary = payload = bound = true;
      read = scalarValue("move data");
    } else if (header in t || azureJson in t) {
      bound = true;
      const wire = quote(headerName(t[header] ?? t[azureJson]));
      const value = scalar(model, member, base);
      read = `if response_header(res, ${wire}) is .Some(raw) { ${scalarValue(value)} } else { ${absent} }`;
    } else if (status in t) {
      bound = true;
      if (base !== "i32" && base !== "i64" && base !== "i16")
        throw new Unsupported("non-integer response code");
      read = scalarValue(`std.json.decode<${base}>(std.json.encode(res.status))?`);
    } else if (prefixHeaders in t) {
      bound = true;
      if (base !== "Map<str, str>")
        throw new Unsupported("unsupported response header map: " + key);
      const wire = headerName(t[prefixHeaders]).toLowerCase();
      const map = "fields_" + fields.length;
      prepare.push(
        `    let ${map}: Map<str, str> = Map.new()`,
        "    for header in res.headers {",
        "        let key = std.text.ascii_lower_str(header.name)",
        `        if key.starts_with(${quote(wire)}) { ${map}.insert(key[${wire.length}..].clone(), header.value.clone()) }`,
        "    }",
      );
      read = `if ${map}.is_empty() { ${absent} } else { ${scalarValue("move " + map)} }`;
    } else if (xml) {
      const whole = "smithy.api#httpPayload" in t;
      if (whole) {
        if (payload) throw new Unsupported("multiple response payloads");
        payload = true;
        const decoded = xml.readXml(member, "0");
        read = optional ? "if nodes.is_empty() { .None } else { .Some(" + decoded + ") }" : decoded;
      } else {
        const wire = String(t["smithy.api#xmlName"] ?? key);
        if (keys.has(wire)) throw new Unsupported("duplicate XML element");
        keys.add(wire);
        read =
          "if query_one(nodes, 0, " +
          quote(wire) +
          ")? is .Some(pos) { " +
          present(xml.readXml(member, "pos")) +
          " } else { " +
          (optional ? ".None" : "fail query_bad()") +
          " }";
      }
    } else if (payloads.some((k) => k in t)) {
      if (payload) throw new Unsupported("multiple response payloads");
      payload = bound = true;
      // Raw text must survive byte for byte, even if it is itself valid JSON.
      const value =
        base === "str" && !nullable(member)
          ? "payload.clone()"
          : `std.json.decode<${inner}>(payload)?`;
      read = optional ? `if payload.is_empty() { .None } else { ${present(value)} }` : value;
    } else {
      const wire = t["smithy.api#jsonName"] ?? key;
      if (typeof wire !== "string" || keys.has(wire))
        throw new Unsupported("invalid response wire key: " + key);
      keys.add(wire);
      const reader = !optional
        ? "json_required"
        : nullable(member) || inner === "std.json.Value"
          ? "json_present"
          : "json_optional";
      const literal = JSON.stringify(wire).replaceAll("$", () => "$$");
      read = `${reader}<${inner}>(bytes, offsets, 0, ${literal}${optional ? "" : ", 0"})?`;
    }
    values.push(`        ${name}: ${read},`);
  }
  if (!bound) throw new Unsupported("response has no HTTP bindings");
  if (keys.size && payload) throw new Unsupported("mixed response body bindings");
  if (xml && !binary && (keys.size || payload)) {
    const empty =
      payload &&
      Object.values(output.members ?? {}).some(
        (m) =>
          m.traits?.["smithy.api#httpPayload"] !== undefined &&
          m.traits?.["smithy.api#required"] === undefined,
      );
    prepare.push(
      "    let nodes = " +
        (empty
          ? "if payload.is_empty() { [] } else { query_document(payload)? }"
          : "query_document(payload)?"),
    );
    prepare.push(
      '    if !nodes.is_empty() && (query_named(nodes[0], "Error") || query_named(nodes[0], "ErrorResponse")) { fail query_bad() }',
    );
  } else if (keys.size)
    prepare.push(
      "    let bytes = std.bytes.of_str(payload)",
      "    let at: u64 = 0",
      "    let offsets: Map<str, u64> = if payload.is_empty() { Map.new() } else { json_object_offsets(bytes, mut at, 0)? }",
      `    if !(std.json.lex(bytes, mut at) is .End) { ${bad("end of response body")} }`,
    );
  const code = [
    `pub struct ${type} {`,
    ...fields,
    "}",
    "",
    `priv fn ${type}.decode(res: Response, ${binary ? "move data: Vec<u8>" : (keys.size || payload ? "payload" : "_payload") + ": str"}) -> ${type} from {} fails { std.json.Bad } {`,
    ...prepare,
    `    ${type} {`,
    ...values,
    "    }",
    "}",
  ].join("\n");
  // Passing a named local view of res.body into a returned struct triggers
  // Blood 0.0.19's escape check on raw text. Borrow the body directly.
  const source = binary
    ? "move data"
    : model.provider === "cloudflare" || model.provider === "tencentcloud"
      ? "payload"
      : "res.body";
  return { type, code, expression: `${type}.decode(res, ${source})?` };
}
