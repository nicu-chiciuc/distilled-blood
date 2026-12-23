import type { Shapes } from "../decode.ts";
import { quote, type Model } from "../model.ts";
import type { Plan } from "./contract.ts";

export function requestCode(model: Model, p: Exclude<Plan, { kind: "aws-json" }>, shapes: Shapes) {
  const fields: string[] = [],
    body: string[] = [],
    path: string[] = [],
    headers: string[] = [];
  for (const binding of p.bindings) {
    const { field, required, target, page, token, kind } = binding;
    const prop = "r#" + field;
    const value = required ? "input." + prop : "v";
    const type = page ? "u64" : shapes.resolve(model, target);
    const optional = (line: string) =>
      required ? line : `if input.${prop} is .Some(v) { ${line} }`;
    fields.push(`    pub ${prop}: ${required ? type : "Option<" + type + "> = .None"},`);
    if (token) path.push(`if ${value}.trim().is_empty() { fail .InvalidRequest }`);
    if (page) path.push(optional("if v == 0 { fail .InvalidRequest }"));
    switch (binding.location) {
      case "path":
        path.push(
          `if ${value}.is_empty() { fail .InvalidRequest }`,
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
      case "body":
        body.push(
          optional(`sdk.field(mut body, ${quote(binding.key)}, std.json.encode(${value}))`),
        );
        break;
      default:
        binding satisfies never;
    }
  }
  return `pub struct ${p.prefix}Request {
${fields.join("\n")}
}

pub fn prepare_${p.fn}(input: ${p.prefix}Request) -> sdk.Request fails { sdk.TransportError } {
    let path = ${quote(p.op.uri)}
    ${[...path, "let headers: Vec<sdk.Header> = []", ...headers, body.length ? 'let body = "{"' : 'let body = ""', ...body, ...(body.length ? ['body.push("}")'] : [])].join("\n    ")}
    sdk.Request { path: move path, body: move body, headers: move headers }
}`;
}
