import { bracketQuery, formBody } from "./form.ts";
import { fieldName, kindOf, nullable, type Shapes } from "./decode.ts";
import { enumText } from "./enum.ts";
import { quote, Unsupported, type Model, type Operation } from "./model.ts";

function text(model: Model, target: string, type: string, value: string) {
  switch (kindOf(model, target)) {
    case "string":
      return value;
    case "timestamp":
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

export function request(model: Model, op: Operation, prefix: string, fn: string, shapes: Shapes) {
  const method = op.method;
  const uri =
    ["gcp", "google"].includes(model.provider) && !op.uri.startsWith("/") ? "/" + op.uri : op.uri;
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
  const traits = model.shapes[op.id]?.traits ?? {};
  const http = (traits["smithy.api#http"] ?? {}) as Record<string, unknown>;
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
  if ((http.bodyMediaType && !rawBytes) || http.xmlRoot || http.rawDownload || http.storage)
    throw new Unsupported("non-JSON media");
  if (traits["com.linkedin#restliMethod"]) throw new Unsupported("LinkedIn REST.li");
  if (http.tokenExchange || http.authScheme) throw new Unsupported("custom credentials");
  const literalHeader = (key: string, value: unknown) =>
    headers.push(
      "    headers.push(Header { name: " + quote(key) + ", value: " + quote(String(value)) + " })",
    );
  const literalQuery = (key: string, value: unknown) =>
    params.push(
      "    append_query_param(mut path, " + quote(key) + ", " + quote(String(value)) + ")",
    );
  if (model.provider === "azure" && http.apiVersion) {
    if (http.apiVersionHeader) literalHeader(String(http.apiVersionHeader), http.apiVersion);
    else literalQuery("api-version", http.apiVersion);
  }
  for (const [key, value] of Object.entries(http.query ?? {})) literalQuery(key, value);
  for (const [key, value] of Object.entries(http.headers ?? {})) literalHeader(key, value);
  if (http.jsonContentType) literalHeader("Content-Type", http.jsonContentType);
  if (http.accept) literalHeader("Accept", http.accept);
  let nextLink: string | undefined;
  let rootBody: string | undefined;
  let canFail = form || multipart;
  const seen = new Set<string>();
  const pattern = /\{(\+?)([\w-]+)(\+?)\}/g;
  const expected = new Map([...uri.matchAll(pattern)].map((m) => [m[2], m[0]]));
  if (/[{}]/.test(uri.replace(pattern, ""))) throw new Unsupported("unrecognized path template");
  for (const [key, member] of Object.entries(input?.members ?? {})) {
    const t = member.traits ?? {};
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
    if (Object.keys(t).some((k) => k.endsWith("#mergePatch")))
      literalHeader("Content-Type", "application/merge-patch+json");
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
      !deep &&
      !(query && expand && complex.endsWith("#queryParams"))
    )
      throw new Unsupported("unsupported binding " + complex + ": " + key);
    if (!deep && !label && !query && !header && (method === "GET" || method === "HEAD"))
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
    const valueType = files
      ? "Vec<Upload>"
      : file
        ? "Upload"
        : bytes
          ? "Vec<u8>"
          : shapes.resolve(model, member.target);
    const type =
      nullable(member) && !label && !query && !header ? "Option<" + valueType + ">" : valueType;
    const prop = "r#" + fieldName(key, seen);
    fields.push("    pub " + prop + ": " + (need ? type : "Option<" + type + "> = .None") + ",");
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
      const encoded =
        "escape(" +
        text(model, member.target, type, v) +
        ")" +
        (placeholder.includes("+") ? '.replace("%2F", "/")' : "");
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
    } else if (query || header) {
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
      } else line = serialize(text(model, member.target, type, v));
      (query ? params : headers).push(optional(line));
    } else if (payload) {
      if (rootBody) throw new Unsupported("multiple payloads");
      if (bytes) {
        rootBody = need
          ? v + ".clone()"
          : "if input." + prop + " is .Some(v) { v.clone() } else { [] }";
        continue;
      }
      rootBody = need
        ? "std.json.encode(" + v + ")"
        : "if input." + prop + ' is .Some(v) { std.json.encode(v) } else { "" }';
    } else {
      const name = quote(String(t["smithy.api#jsonName"] ?? key));
      body.push(optional("add_member(mut body, " + name + ", std.json.encode(" + v + "))"));
    }
  }
  if (expected.size) throw new Unsupported("missing path label");
  if (rootBody && body.length) throw new Unsupported("mixed body bindings");
  if (form) literalHeader("Content-Type", "application/x-www-form-urlencoded");
  if (rawBytes) {
    if (!rootBody || form || nextLink || http.jsonContentType)
      throw new Unsupported("mixed binary bindings");
    const media = quote(String(http.bodyMediaType ?? "application/octet-stream"));
    headers.push(
      "    let typed = false",
      '    for h in headers { if std.text.eq_ignore_ascii_case(h.name, "content-type") { typed = true } }',
      '    if !typed { headers.push(Header { name: "Content-Type", value: ' + media + " }) }",
    );
  }
  if (multipart && (nextLink || rootBody || body.length || http.jsonContentType))
    throw new Unsupported("mixed multipart body");
  const requestType = rawBytes || multipart ? "BytesRequest" : "Request";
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
    "    let path = " + quote(uri),
    ...labels,
    ...params,
    ...(multipart || headers.length ? ["    let headers: Vec<Header> = []", ...headers] : []),
    ...(multipart
      ? [
          "    let parts: Vec<FormPart> = []",
          ...parts,
          "    let body = multipart_body(parts, mut headers)?",
        ]
      : body.length
        ? ['    let body = "{"', ...body, '    body.push("}")']
        : ["    let body = " + (rootBody ?? (form ? '"{}"' : '""'))]),
    ...(form ? ['    body = form_body(if body.is_empty() { "{}" } else { body.clone() })?'] : []),
    "    " +
      requestType +
      " { path: move path, body: move body" +
      (multipart || headers.length ? ", headers: move headers" : "") +
      " }",
    "}",
  ].join("\n");
  return {
    code,
    rawBytes: rawBytes || multipart,
    canFail,
    nextLink,
    apiVersion: http.apiVersion && !http.apiVersionHeader ? String(http.apiVersion) : "",
  };
}
