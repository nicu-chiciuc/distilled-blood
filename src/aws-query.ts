import { xmlWriter } from "./aws-xml.ts";
import { ShapeCodecs } from "./aws-codecs.ts";
import { type Member, type Operation, quote, Unsupported } from "./model.ts";
import { fieldName, kindOf } from "./decode.ts";
import { unionVariant } from "./unions.ts";

function xmlName(member: Member | undefined, fallback: string) {
  const name = member?.traits?.["smithy.api#xmlName"] ?? fallback;
  if (typeof name !== "string") throw new Unsupported("invalid XML name");
  return name;
}

function wireName(member: Member, fallback: string, ec2: boolean) {
  const name = xmlName(member, fallback);
  if (!ec2) return name;
  const override = member.traits?.["aws.protocols#ec2QueryName"];
  if (typeof override === "string") return override;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export class QueryCodecs extends ShapeCodecs {
  protected readonly prefix = "query";
  private ec2 = false;
  private xml = false;
  writeXml(member: Member, value: string): string {
    this.xml = true;
    return this.codec(member.target, true) + "(" + value + ", mut body)?";
  }
  readXml(member: Member, index: string) {
    return this.read(member, index);
  }
  operation(op: Operation, ec2: boolean, version: string, empty: boolean) {
    this.ec2 = ec2;
    const action = op.id.split("#")[1];
    const write = this.codec(op.input, true);
    const read = this.codec(op.output, false);
    return {
      prepare: [
        `    let form = "Action=${action}&Version=${version}"`,
        `    ${write}(input, "", mut form)`,
      ],
      decode: [
        ...(empty ? ["    if res.body.is_empty() { return .{} }"] : []),
        "    let nodes = query_document(res.body)?",
        `    let index = query_root(nodes, ${quote(action)}, ${ec2}, ${empty})?`,
        `    ${read}(nodes, index)?`,
      ],
    };
  }

  protected definition(id: string, fn: string, type: string, kind: string, writing: boolean) {
    if (writing && this.xml)
      return xmlWriter(this.model, id, fn, type, kind, (m, v) => this.writeXml(m, v));
    const collection = kind === "list" || kind === "map";
    const header = writing
      ? `priv fn ${fn}(v: ${type}, key: str, mut form: str${collection ? ", flat: bool" : ""}) {`
      : `priv fn ${fn}(nodes: Vec<QueryElement>, at: u64${collection ? ", flat: str" : ""}) -> ${type} from {} fails { std.json.Bad } {`;
    const body = collection
      ? this.collection(id, type, kind, writing)
      : ["structure", "union", "unit"].includes(kind)
        ? this.object(id, type, kind === "union", writing)
        : this.scalar(type, kind, writing);
    return [header, ...body.map((line) => "    " + line), "}"].join("\n");
  }
  private collectionMember(m: Member) {
    return ["list", "map"].includes(kindOf(this.model, m.target));
  }
  private write(m: Member, v: string, key: string) {
    const flat = m.traits?.["smithy.api#xmlFlattened"] !== undefined;
    return `${this.codec(m.target, true)}(${v}, ${key}, mut form${this.collectionMember(m) ? ", " + flat : ""})`;
  }
  private read(m: Member, index: string, flat = '""') {
    return `${this.codec(m.target, false)}(nodes, ${index}${this.collectionMember(m) ? ", " + flat : ""})?`;
  }

  private object(id: string, type: string, union: boolean, writing: boolean) {
    const used = new Set<string>();
    const lines: string[] = [];
    if (union) lines.push(writing ? "match v {" : `let result: Option<${type}> = .None`);
    else if (!writing) lines.push(type + " {");
    for (const [key, m] of Object.entries(this.model.shapes[id]?.members ?? {})) {
      const name = quote(wireName(m, key, writing && this.ec2));
      const field = union ? unionVariant(key, used) : "r#" + fieldName(key, used);
      const optional =
        m.traits?.["smithy.api#required"] === undefined &&
        m.traits?.["smithy.api#idempotencyToken"] === undefined;
      if (writing) {
        const value = optional || union ? "value" : "v." + field;
        const call = this.write(m, value, `query_key(key, ${name})`);
        lines.push(
          union
            ? `    .${field}(value) => { ${call} },`
            : optional
              ? `if v.${field} is .Some(value) { ${call} }`
              : call,
        );
      } else {
        const flat = m.traits?.["smithy.api#xmlFlattened"] !== undefined;
        if (flat && !this.collectionMember(m)) throw new Unsupported("flattened XML scalar");
        const found = flat
          ? `!query_many(nodes, at, ${name}).is_empty()`
          : `query_one(nodes, at, ${name})? is .Some(pos)`;
        const read = flat ? this.read(m, "at", name) : this.read(m, "pos");
        if (union)
          lines.push(
            `if ${found} {\n        if result is .Some(_) { fail query_bad() }\n        result = .Some(.${field}(${read}))\n    }`,
          );
        else if (optional)
          lines.push(`    ${field}: if ${found} { .Some(${read}) } else { .None },`);
        else
          lines.push(
            `    ${field}: ${flat ? read : this.read(m, `query_one(nodes, at, ${name})? ?? fail query_bad()`)},`,
          );
      }
    }
    if (union || !writing) lines.push(union && !writing ? "result ?? fail query_bad()" : "}");
    return lines;
  }

  private collection(id: string, type: string, kind: string, writing: boolean) {
    const shape = this.model.shapes[id];
    const list = kind === "list";
    const m = (list ? shape.member : shape.value)!;
    const label = quote(list ? xmlName(m, this.ec2 ? "item" : "member") : "entry");
    const k = quote(xmlName(shape.key, "key")),
      value = quote(xmlName(m, "value"));
    if (writing) {
      const path = this.ec2
        ? "key.clone()"
        : `if flat { key.clone() } else { query_key(key, ${label}) }`;
      return [
        ...(list && !this.ec2 ? ['if v.is_empty() { query_pair(mut form, key, "") }'] : []),
        `let path = ${path}`,
        "for i in 0..v.len() {",
        '    let pos = "$path.${i + 1}"',
        ...(list
          ? ["    " + this.write(m, "v[i]", "pos")]
          : [
              `    query_pair(mut form, query_key(pos, ${k}), v.keys_view()[i])`,
              "    " + this.write(m, "v.values_view()[i]", `query_key(pos, ${value})`),
            ]),
        "}",
      ];
    }
    return [
      `let result: ${type} = ${list ? "[]" : "Map.new()"}`,
      `let label = if flat.is_empty() { ${label} } else { flat.clone() }`,
      ...(list && this.ec2
        ? [
            "let positions = query_many(nodes, at, label)",
            // EC2 uses both spellings. Keep explicit XML names first and never
            // read unrelated siblings for a flattened member.
            'if flat.is_empty() && positions.is_empty() && label != "item" { positions = query_many(nodes, at, "item") }',
            'if flat.is_empty() && positions.is_empty() && label != "member" { positions = query_many(nodes, at, "member") }',
            "for pos in positions {",
          ]
        : ["for pos in query_many(nodes, at, label) {"]),
      ...(list
        ? [`    result.push(${this.read(m, "pos")})`]
        : [
            `    let key = query_text(nodes, query_one(nodes, pos, ${k})? ?? fail query_bad())?`,
            "    if result.contains_str(key) { fail query_bad() }",
            `    let value = ${this.read(m, `query_one(nodes, pos, ${value})? ?? fail query_bad()`)}`,
            "    result.insert(move key, move value)",
          ]),
      "}",
      "result",
    ];
  }

  private scalar(type: string, kind: string, writing: boolean) {
    if (kind === "timestamp" && type !== "JsonDateTime")
      throw new Unsupported("AWS Query timestamp format");
    const text = "query_text(nodes, at)?";
    if (!writing) {
      if (kind === "string") return [text];
      const quoted = ["enum", "timestamp", "blob"].includes(kind);
      return [
        `std.json.decode<${type}>(${quoted ? `std.json.encode(${text})` : text + ".trim()"})?`,
      ];
    }
    const value =
      kind === "string"
        ? "v"
        : kind === "enum"
          ? type + ".wire(v)"
          : kind === "timestamp"
            ? "query_timestamp(v)"
            : kind === "blob"
              ? "std.enc.base64_str(v.bytes, .Standard)"
              : ["float", "double"].includes(kind)
                ? "form_number(std.json.encode(v))"
                : "std.json.encode(v)";
    return [`query_pair(mut form, key, ${value})`];
  }
}
