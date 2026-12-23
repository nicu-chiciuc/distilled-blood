import { fieldName, kindOf } from "./decode.ts";
import { type Model, type Member, type Operation, quote, Unsupported } from "./model.ts";
import { unionVariant } from "./unions.ts";

function nameOf(member: { traits?: Record<string, unknown> } | undefined, fallback: string) {
  const name = member?.traits?.["smithy.api#xmlName"] ?? fallback;
  if (typeof name !== "string" || !/^[A-Za-z_][\w.-]*$/.test(name))
    throw new Unsupported("invalid XML element name");
  return name;
}

export function xmlRoot(model: Model, op: Operation, member?: Member) {
  const shape = model.shapes[member?.target ?? op.input];
  const id = (member?.target ?? op.input).split("#")[1];
  const name = nameOf(member, nameOf(shape, id));
  const service = Object.values(model.shapes).find((s) => s.type === "service");
  const ns = (shape?.traits?.["smithy.api#xmlNamespace"] ??
    model.shapes[op.input]?.traits?.["smithy.api#xmlNamespace"] ??
    service?.traits?.["smithy.api#xmlNamespace"]) as { uri?: string; prefix?: string } | undefined;
  if (ns && (ns.prefix || !ns.uri || !/^https?:\/\/[\w./:-]+$/.test(ns.uri)))
    throw new Unsupported("unsupported XML namespace");
  return {
    open: JSON.stringify(`<${name}${ns ? ' xmlns="' + ns.uri + '"' : ""}>`),
    close: quote("</" + name + ">"),
  };
}

export function xmlElement(model: Model, m: Member, key: string, call: string) {
  if (
    m.traits?.["smithy.api#xmlAttribute"] ||
    m.traits?.["smithy.api#xmlFlattened"] ||
    m.traits?.["smithy.api#xmlNamespace"] ||
    model.shapes[m.target]?.traits?.["smithy.api#xmlNamespace"]
  )
    throw new Unsupported("unsupported XML element trait");
  const name = nameOf(m, key);
  return `body.push("<${name}>"); ${call}; body.push("</${name}>")`;
}

export function xmlWriter(
  model: Model,
  id: string,
  fn: string,
  type: string,
  kind: string,
  write: (m: Member, v: string) => string,
) {
  const shape = model.shapes[id];
  const lines: string[] = [];
  if (kind === "list") {
    const item = shape.member!;
    lines.push(`for item in v { ${xmlElement(model, item, "member", write(item, "item"))} }`);
  } else if (kind === "structure" || kind === "union") {
    const used = new Set<string>();
    const union = kind === "union";
    if (union) lines.push("match v {");
    for (const [key, m] of Object.entries(shape.members ?? {})) {
      const required =
        m.traits?.["smithy.api#required"] !== undefined ||
        m.traits?.["smithy.api#idempotencyToken"] !== undefined;
      const field = union ? unionVariant(key, used) : "r#" + fieldName(key, used);
      const call = xmlElement(model, m, key, write(m, required && !union ? "v." + field : "item"));
      lines.push(
        union
          ? `    .${field}(item) => { ${call} },`
          : required
            ? call
            : `if v.${field} is .Some(item) { ${call} }`,
      );
    }
    if (union) lines.push("}");
  } else {
    const text =
      kind === "string"
        ? "v"
        : kind === "enum"
          ? type + ".wire(v)"
          : kind === "timestamp" && type === "JsonDateTime"
            ? "query_timestamp(v)"
            : kind === "blob"
              ? "std.enc.base64_str(v.bytes, .Standard)"
              : ["boolean", "integer", "long", "intEnum", "byte", "short"].includes(kind)
                ? "std.json.encode(v)"
                : ["float", "double"].includes(kind)
                  ? "form_number(std.json.encode(v))"
                  : undefined;
    if (!text) throw new Unsupported("unsupported REST XML value: " + kind);
    lines.push(`aws_xml_text(mut body, ${text})?`);
  }
  return [
    `priv fn ${fn}(v: ${type}, mut body: str) fails { TransportError } {`,
    ...lines.map((l) => "    " + l),
    "}",
  ].join("\n");
}
