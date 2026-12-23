import { decoder } from "./decode.ts";
import { request } from "./request.ts";
import { type Model, type Operation, snake, pascal, Unsupported, quote } from "./model.ts";

function checks(model: Model, op: Operation, prefix: string) {
  const cloudflare = model.provider === "cloudflare";
  const variants = new Map<number, string>();
  if (cloudflare)
    for (const id of op.errors) {
      const matchers = model.shapes[id]?.traits?.["com.cloudflare.protocols#errorMatchers"];
      if (!Array.isArray(matchers)) continue;
      for (const m of matchers) {
        if (Object.keys(m).length === 1 && Number.isSafeInteger(m.code) && m.code > 0) {
          const variant = pascal(id.split("#")[1]);
          if (/^[A-Z]/.test(variant) && !["Http", "Decode", "Transport"].includes(variant))
            variants.set(m.code, variant);
        }
      }
    }
  const tags = [...new Set(variants.values())];
  const branches = Array.from(
    variants,
    ([code, name]) => "        if code == " + code + " { fail ." + name + " }",
  );
  const test = "res.status < 200 || res.status >= 300";
  return {
    error:
      "@derive(Copy)\npub enum " +
      prefix +
      "Error { " +
      [...tags, "Http(u64, i64)", "Transport(TransportError)", "Decode"].join(", ") +
      " }",
    lines: cloudflare
      ? [
          "    if " + test + " || !succeeded(res.body)? {",
          "        let code = error_code(res.body)",
          ...branches,
          "        fail .Http(res.status, code)",
          "    }",
          "    let result = envelope(res.body)?",
          "    let payload = move result.value",
        ]
      : ["    if " + test + " { fail .Http(res.status, 0) }", "    let payload = move res.body"],
  };
}
export function emit(model: Model, op: Operation, qualified = false) {
  if (["aws", "tencentcloud"].includes(model.provider))
    throw new Unsupported("provider signing and protocol required");
  if (!["OperationMethod", "PaginatedOperationMethod"].includes(op.kind))
    throw new Unsupported("streaming");
  if (
    Object.values(model.shapes[op.output]?.members ?? {}).some((v) =>
      Object.keys(v.traits ?? {}).some((k) => /binaryResponseBody|httpHeader|httpPayload/.test(k)),
    )
  )
    throw new Unsupported("non-JSON response binding");
  const base = (qualified ? model.resource + "_" : "") + op.name;
  const prefix = pascal(base),
    fn = snake(base);
  if (!/^[A-Z][A-Za-z0-9]*$/.test(prefix)) throw new Unsupported("invalid operation name");
  const req = request(model, op, prefix, fn);
  const decoded = decoder(model, op, prefix);
  const paged = model.provider === "cloudflare" && !!op.pagination;
  const ret = paged ? "Page<" + decoded.type + ">" : decoded.type;
  const errors = checks(model, op, prefix);
  const decode = paged
    ? [
        "    let value = " + decoded.expression,
        "    Page { value: move value, info: move result.info }",
      ]
    : ["    " + decoded.expression];
  const code = [
    "/// " + op.method + " " + op.uri,
    req.code,
    "",
    decoded.code,
    errors.error,
    "",
    "pub fn r#" + fn + "(client: Client, input: " + prefix + "Request) -> " + ret,
    "    needs { Transport } fails { " + prefix + "Error } {",
    !req.canFail
      ? "    let req = prepare_" + fn + "(input)"
      : "    let req = match (try prepare_" +
        fn +
        "(input)) { .Ok(v) => v, .Err(e) => fail .Transport(e) }",
    "    let res = match (try send(client, " +
      quote(op.method) +
      ", req.path, req.body)) { .Ok(v) => v, .Err(e) => fail .Transport(e) }",
    "    try {",
    ...[...errors.lines, ...decode].map((line) => "    " + line),
    "    } catch { std.json.Bad { .. } => fail .Decode, _ => ? }",
    "}",
  ].join("\n");
  return { fn, code, omitted: req.omitted, fallbacks: [...req.fallbacks, ...decoded.fallbacks] };
}
