import type { Shapes } from "./decode.ts";
import { quote, type Model } from "./model.ts";
import type { Plan } from "./contract.ts";

export function requestCode(model: Model, p: Exclude<Plan, { kind: "aws-json" }>, shapes: Shapes) {
  const fields: string[] = [],
    body: string[] = [],
    path: string[] = [],
    headers: string[] = [];
  const multipart = p.kind === "cloudflare" && p.multipart;
  const payload = p.bindings.some((b) => b.location === "payload");
  const cf = p.kind === "cloudflare";
  const members = Object.values(model.shapes[p.op.input].members ?? {});
  for (const [index, binding] of p.bindings.entries()) {
    const { field, required, target, page, token, kind } = binding;
    const prop = "r#" + field;
    const value = required ? "input." + prop : "v";
    const type =
      page || ("unsigned" in binding && binding.unsigned)
        ? "u64"
        : kind === "blob"
          ? "Vec<u8>"
          : shapes.resolve(model, target);
    const optional = (line: string) =>
      required ? line : `if input.${prop} is .Some(v) { ${line} }`;
    if (cf) {
      const member = members[index];
      const doc = member?.traits?.["smithy.api#documentation"];
      if (typeof doc === "string" && doc.trim())
        fields.push("    /// " + doc.replace(/\s+/g, " ").trim());
      if (binding.range)
        fields.push(`    /// Accepted range ${binding.range.min} through ${binding.range.max}.`);
    }
    fields.push(`    pub ${prop}: ${required ? type : "Option<" + type + "> = .None"},`);
    if (token) path.push(`if ${value}.trim().is_empty() { fail .InvalidRequest }`);
    if (binding.range) {
      const { min, max } = binding.range;
      path.push(
        optional(
          `if v < ${min} || v > ${max} { fail .OutOfRange { field: ${quote(field)}, min: ${min}, max: ${max} } }`,
        ),
      );
    } else if (page) path.push(optional("if v == 0 { fail .InvalidRequest }"));
    switch (binding.location) {
      case "path":
        path.push(
          `if ${value}.is_empty() { fail .InvalidField(${quote(field)}) }`,
          `path = path.replace(${quote("{" + binding.key + "}")}, sdk.escape(${value}))`,
        );
        break;
      case "deep":
        for (const child of binding.children)
          path.push(
            optional(
              `if ${value}.r#${child.field} is .Some(item) { sdk.query(mut path, ${quote(child.key)}, item) }`,
            ),
          );
        break;
      case "comma": {
        const item = binding.enum ? shapes.resolve(model, binding.element) + ".wire(item)" : "item";
        path.push(
          optional(
            `let values: Vec<str> = []; for item in ${value} { values.push(${item}.clone()) }; sdk.query(mut path, ${quote(binding.key)}, std.text.join(values, ","))`,
          ),
        );
        break;
      }
      case "query":
      case "header": {
        const raw =
          kind === "string"
            ? value
            : kind === "enum"
              ? type + ".wire(" + value + ")"
              : "std.json.encode(" + value + ")";
        if (binding.location === "query")
          path.push(optional(`sdk.query(mut path, ${quote(binding.key)}, ${raw})`));
        else
          headers.push(
            optional(
              `headers.push(sdk.Header { name: ${quote(binding.key)}, value: ${raw}.clone() })`,
            ),
          );
        break;
      }
      case "payload":
        body.push(`let body = std.json.encode(${value})`);
        break;
      case "part":
        body.push(
          optional(
            `sdk.Multipart.${kind === "blob" ? "file" : "json"}(mut form, ${quote(binding.key)}, ${value})?`,
          ),
        );
        break;
      case "body":
        body.push(
          optional(`sdk.field(mut body, ${quote(binding.key)}, std.json.encode(${value}))`),
        );
        break;
      default:
        binding satisfies never;
    }
  }
  const encoding = multipart
    ? [
        "let form = sdk.Multipart.new()",
        ...body,
        "let body = sdk.Multipart.finish(move form, mut headers)?",
      ]
    : payload
      ? body
      : body.length
        ? ['let body = "{"', ...body, 'body.push("}")']
        : ['let body = ""'];
  const request = cf ? "sdk.BytesRequest" : "sdk.Request";
  const data = cf && !multipart ? "std.bytes.of_str(body)" : "move body";
  if (cf && p.validation)
    fields.push(
      "    /// Use .Strict to reject undeclared response fields.",
      "    pub validation: cloudflare.Validation = .AllowAdditional,",
    );
  return `pub struct ${p.prefix}Request {
${fields.join("\n")}
}

pub fn prepare_${p.fn}(input: ${p.prefix}Request) -> ${request} fails { sdk.TransportError } {
    let path = ${quote(p.op.uri)}
    ${[...path, "let headers: Vec<sdk.Header> = []", ...headers, ...encoding].join("\n    ")}
    ${request} { path: move path, body: ${data}, headers: move headers }
}`;
}
