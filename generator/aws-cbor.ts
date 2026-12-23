import { ShapeCodecs } from "./aws-codecs.ts";
import { fieldName } from "./decode.ts";
import { type Operation, quote, Unsupported } from "./model.ts";
import { unionVariant } from "./unions.ts";

export class CborCodecs extends ShapeCodecs {
  protected readonly prefix = "rpc";
  // Each recursive step moves down one node in Blood’s depth-bounded document.
  protected readonly recursiveReader = true;
  operation(op: Operation, empty: boolean) {
    const read = this.codec(op.output, false);
    return {
      prepare: [
        "    let encoder = cbor.Encoder.new()",
        ...(op.input === "smithy.api#Unit"
          ? []
          : [`    ${this.codec(op.input, true)}(input, mut encoder)`]),
        "    let data = encoder.finish()",
      ],
      decode: [
        ...(empty ? [`    if res.body.is_empty() { return .{} }`] : []),
        "    let doc = cbor_document(res.body)?",
        `    ${read}(doc, doc.root(), res.body)?`,
      ],
    };
  }
  protected definition(id: string, fn: string, type: string, kind: string, writing: boolean) {
    const header = writing
      ? `priv fn ${fn}(v: ${type}, mut out: cbor.Encoder) {`
      : `priv fn ${fn}(doc: cbor.Doc, at: cbor.NodeId, data: [u8]) -> ${type} from {} fails { std.json.Bad } {`;
    const body = this.body(id, type, kind, writing);
    return [header, ...body.map((line) => "    " + line), "}"].join("\n");
  }

  private body(id: string, type: string, kind: string, writing: boolean): string[] {
    const shape = this.model.shapes[id];
    if (shape?.traits?.["smithy.api#sparse"]) throw new Unsupported("sparse CBOR collection");
    if (kind === "list" || kind === "map") {
      const list = kind === "list";
      const member = (list ? shape.member : shape.value)!;
      const child = this.codec(member.target, writing);
      const boxed =
        list && type === "Vec<Nested<" + this.shapes.resolve(this.model, member.target) + ">>";
      if (writing)
        return [
          `out.${list ? "array" : "map"}(v.len())`,
          "for i in 0..v.len() {",
          ...(!list ? ["    out.text(v.keys_view()[i])"] : []),
          `    ${child}(${list ? "v" : "v.values_view()"}[i], mut out)`,
          "}",
        ];
      return [
        `if !(doc.kind(at) is .${list ? "Array" : "Map"}) { fail cbor_bad() }`,
        `let result: ${type} = ${list ? "[]" : "Map.new()"}`,
        `let entries = doc.${list ? "array" : "map"}_iter(at)`,
        "loop {",
        `    let .Some(${list ? "value" : "(key, value)"}) = entries.next(doc) else { break }`,
        ...(boxed
          ? [
              `    let item = ${child}(doc, value, data)?`,
              "    result.push(Nested { value: std.Box.new(move item) })",
            ]
          : list
            ? [`    result.push(${child}(doc, value, data)?)`]
            : [
                "    let name = doc.as_str(key, data) ?? fail cbor_bad()",
                `    result.insert(move name, ${child}(doc, value, data)?)`,
              ]),
        "}",
        "result",
      ];
    }
    if (["structure", "union", "unit"].includes(kind)) {
      const union = kind === "union",
        used = new Set<string>();
      const fields = Object.entries(shape?.members ?? {}).map(([key, m]) => ({
        key: quote(key),
        field: union ? unionVariant(key, used) : "r#" + fieldName(key, used),
        optional:
          m.traits?.["smithy.api#required"] === undefined &&
          m.traits?.["smithy.api#idempotencyToken"] === undefined,
        codec: this.codec(m.target, writing, this.shapes.memberType(m)),
      }));
      if (writing && union)
        return [
          "out.map(1)",
          "match v {",
          ...fields.map(
            (f) => `    .${f.field}(x) => { out.text(${f.key}); ${f.codec}(x, mut out) },`,
          ),
          "}",
        ];
      if (writing)
        return [
          `let count: u64 = ${fields.filter((f) => !f.optional).length}`,
          ...fields
            .filter((f) => f.optional)
            .map((f) => `if v.${f.field} is .Some(_) { count += 1 }`),
          "out.map(count)",
          ...fields.map((f) =>
            f.optional
              ? `if v.${f.field} is .Some(x) { out.text(${f.key}); ${f.codec}(x, mut out) }`
              : `out.text(${f.key}); ${f.codec}(v.${f.field}, mut out)`,
          ),
        ];
      const map = "if !(doc.kind(at) is .Map) { fail cbor_bad() }";
      if (union)
        return [
          map,
          "let entries = doc.map_iter(at)",
          "let (key, value) = entries.next(doc) ?? fail cbor_bad()",
          "if entries.next(doc) is .Some(_) { fail cbor_bad() }",
          "let name = doc.as_str(key, data) ?? fail cbor_bad()",
          ...fields.map(
            (f) => `if name == ${f.key} { return .${f.field}(${f.codec}(doc, value, data)?) }`,
          ),
          "fail cbor_bad()",
        ];
      return [
        map,
        type + " {",
        ...fields.map((f) => {
          const member = `cbor_member(doc, at, data, ${f.key})`;
          const value = f.optional
            ? `if ${member} is .Some(pos) { .Some(${f.codec}(doc, pos, data)?) } else { .None }`
            : `${f.codec}(doc, ${member} ?? fail cbor_bad(), data)?`;
          return `    ${f.field}: ${value},`;
        }),
        "}",
      ];
    }
    const text = "doc.as_str(at, data) ?? fail cbor_bad()";
    const scalar: Record<string, [string, string]> = {
      string: ["out.text(v)", text],
      enum: [`out.text(${type}.wire(v))`, `std.json.decode<${type}>(std.json.encode(${text}))?`],
      double: ["cbor_number(mut out, v)", "cbor_float(doc, at)?"],
      integer: ["out.i64(v.to_i64())", "cbor_integer(doc, at)?"],
      long: ["out.i64(v)", "doc.as_i64(at) ?? fail cbor_bad()"],
      boolean: ["out.bool(v)", "doc.as_bool(at) ?? fail cbor_bad()"],
      blob: ["out.bytes(v.bytes)", "cbor_blob(doc, at, data)?"],
      timestamp: ["cbor_write_time(mut out, v)", "cbor_time(doc, at)?"],
    };
    if (!scalar[kind] || (kind === "timestamp" && type !== "AwsTimestamp"))
      throw new Unsupported("unsupported CBOR scalar: " + kind);
    return [scalar[kind][writing ? 0 : 1]];
  }
}
