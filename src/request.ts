import { snake, quote, Unsupported, type Model, type Operation } from "./model.ts";

function primitive(model: Model, target: string) {
  const type = model.shapes[target]?.type ?? target.split("#")[1]?.toLowerCase();
  switch (type) {
    case "string":
    case "enum":
      return "str";
    case "byte":
    case "integer":
    case "short":
    case "long":
    case "intEnum":
      return "i64";
    case "float":
    case "double":
      return "f64";
    case "boolean":
      return "bool";
    default:
      return undefined;
  }
}

export function request(model: Model, op: Operation, prefix: string, fn: string) {
  const method = op.method;
  const uri = model.provider === "google" && !op.uri.startsWith("/") ? "/" + op.uri : op.uri;
  if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(method) || !/^\/(?!\/)/.test(uri) || /[?#\s]/.test(uri))
    throw new Unsupported("nonstandard route");
  const input = model.shapes[op.input];
  if (input?.type !== "structure") throw new Unsupported("unresolved request shape");
  const fields: string[] = [],
    labels: string[] = [],
    params: string[] = [],
    body: string[] = [],
    omitted: string[] = [];
  const fallbacks: string[] = [];
  let rootBody: string | undefined;
  let canFail = false;
  const seen = new Set<string>();
  const pattern = /\{(\+?)([\w-]+)(\+?)\}/g;
  const expected = new Map([...uri.matchAll(pattern)].map((m) => [m[2], m[0]]));
  if (/[{}]/.test(uri.replace(pattern, ""))) throw new Unsupported("unrecognized path template");
  for (const [key, member] of Object.entries(input.members ?? {})) {
    const t = member.traits ?? {};
    const required = "smithy.api#required" in t;
    const label = "smithy.api#httpLabel" in t;
    const query = t["smithy.api#httpQuery"];
    const complex = Object.keys(t).some((k) =>
      /#(?:httpheader|formdata|queryparams|deepquery|multipart|rawbody|sensitive|binary|httpcookie|stringencoded)/i.test(
        k,
      ),
    );
    const payload = "smithy.api#httpPayload" in t || "com.distilled.codegen#spread" in t;
    if (complex || (!label && !query && (method === "GET" || method === "DELETE"))) {
      if (required || label) throw new Unsupported("required custom binding: " + key);
      omitted.push(key);
      continue;
    }
    const item = model.shapes[member.target]?.member;
    const comma =
      query &&
      item &&
      "com.distilled.openapi#commaDelimited" in t &&
      primitive(model, item.target) === "str";
    let type = comma ? "Vec<str>" : primitive(model, member.target);
    if (!type && (label || query)) {
      if (required || label) throw new Unsupported("complex URL parameter: " + key);
      omitted.push(key);
      continue;
    }
    if (!type) {
      type = "std.json.Value";
      fallbacks.push(key + ": raw JSON request member");
    }
    const field = snake(key);
    if (!/^[a-z][a-z0-9_]*$/.test(field) || seen.has(field))
      throw new Unsupported("request field collision");
    seen.add(field);
    const prop = "r#" + field;
    const need = required || label;
    fields.push("    pub " + prop + ": " + (need ? type : "Option<" + type + "> = .None") + ",");
    const v = need ? "input." + prop : "v";
    const text = comma
      ? "std.text.join(" + v + ', ",")'
      : type === "str"
        ? v
        : "std.json.encode(" + v + ")";
    if (label) {
      const placeholder = expected.get(key);
      if (!placeholder) throw new Unsupported("unmatched path label: " + key);
      expected.delete(key);
      if (type === "str") {
        canFail = true;
        labels.push("    if " + v + ".is_empty() { fail .InvalidRequest }");
      }
      const encoded =
        "escape(" + text + ")" + (placeholder.includes("+") ? '.replace("%2F", "/")' : "");
      labels.push("    path = path.replace(" + quote(placeholder) + ", " + encoded + ")");
    } else if (payload) {
      if (rootBody || member.target === "smithy.api#Blob")
        throw new Unsupported("binary or multiple payloads");
      rootBody = need
        ? "std.json.encode(" + v + ")"
        : "if input." + prop + ' is .Some(v) { std.json.encode(v) } else { "" }';
    } else {
      const line = query
        ? "append_query_param(mut path, " + quote(String(query)) + ", " + text + ")"
        : "add_member(mut body, " +
          quote(String(t["smithy.api#jsonName"] ?? key)) +
          ", std.json.encode(" +
          v +
          "))";
      const parts = query ? params : body;
      parts.push("    " + (need ? line : "if input." + prop + " is .Some(v) { " + line + " }"));
    }
  }
  if (expected.size) throw new Unsupported("missing path label");
  if (rootBody && body.length) throw new Unsupported("mixed body bindings");
  const code = [
    "pub struct " + prefix + "Request {",
    ...fields,
    "}",
    "",
    "pub fn prepare_" +
      fn +
      "(input: " +
      prefix +
      "Request) -> Request" +
      (canFail ? " fails { TransportError }" : "") +
      " {",
    "    let path = " + quote(uri),
    ...labels,
    ...params,
    ...(body.length
      ? ['    let body = "{"', ...body, '    body.push("}")']
      : ["    let body = " + (rootBody ?? '""')]),
    "    Request { path: move path, body: move body }",
    "}",
  ].join("\n");
  return { code, omitted, canFail, fallbacks };
}
