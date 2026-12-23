// One type graph per generated package. A transaction may add many shared
// shapes. Roll all of them back if a wire binding cannot be represented.
import { usesXml, usesAwsJson } from "./aws.ts";
import { linksFor, referenceCode } from "./recursive.ts";
import { enumCode } from "./enum.ts";
import { structCode } from "./struct.ts";
import { isDiscriminator, unionCode } from "./unions.ts";
import { pascal, snake, Unsupported, type Model, type Member, type Operation } from "./model.ts";

export const nullable = (m: Member) =>
  Object.keys(m.traits ?? {}).some((t) => t.endsWith("#nullable"));
export function kindOf(model: Model, id: string) {
  const shape = model.shapes[id];
  if (shape?.traits?.["smithy.api#enum"]) return "enum";
  return (
    shape?.type ??
    (id.startsWith("smithy.api#")
      ? id
          .slice(11)
          .replace(/^Primitive/, "")
          .toLowerCase()
      : "")
  );
}
const scalars = new Map([
  ["string", "str"],
  ["byte", "i8"],
  ["short", "i16"],
  ["integer", "i32"],
  ["long", "i64"],
  ["boolean", "bool"],
  ["float", "f32"],
  ["double", "f64"],
]);
export function fieldName(key: string, used: Set<string>) {
  const base = (snake(key) || "field").replace(/^([0-9])/, "field_$1").slice(0, 108);
  let name = base;
  for (let i = 2; used.has(name); i++) name = base + "_" + i;
  used.add(name);
  return name;
}

// Some converters spell arbitrary user JSON as the recursive union of
// scalar values, a string-keyed Document map and a list of that same union.
// Use Blood's JSON sum type, preserving null and user keys at every depth.
function jsonUnion(model: Model, id: string) {
  const shape = model.shapes[id];
  if (model.provider !== "cloudflare" || shape?.type !== "union") return false;
  const kinds = Object.values(shape.members ?? {}).map(({ target }) => {
    const t = model.shapes[target];
    if (
      t?.type === "map" &&
      t.key?.target === "smithy.api#String" &&
      t.value?.target === "smithy.api#Document"
    )
      return "object";
    if (t?.type === "list" && t.member?.target === id) return "array";
    return target;
  });
  return (
    kinds.sort().join(",") ===
    "array,object,smithy.api#Boolean,smithy.api#Double,smithy.api#Integer,smithy.api#String"
  );
}

export class Shapes {
  // A recursive member can have a different representation from its target
  // (for example Vec<Nested<T>> instead of Vec<T>). Wire readers need the
  // actual declared type to construct these fields.
  private fields = new WeakMap<Member, string>();
  memberType(member: Member) {
    return this.fields.get(member);
  }
  private types = new Map<string, string>();
  private blocks = new Map<string, string>();
  private refs = new Map<string, string>();
  private visiting = new Set<string>();
  private inserted: string[] = [];
  private dynamic = new Map<string, Set<string>>();
  documents = new Set<string>();
  constructor(
    private readonly names: Set<string>,
    private readonly runtime = "",
  ) {}
  begin() {
    this.inserted = [];
    this.documents = new Set();
  }
  rollback() {
    for (const key of this.inserted) {
      if (this.blocks.has(key)) this.names.delete(this.types.get(key)!);
      const ref = this.refs.get(key);
      if (ref) {
        this.names.delete(ref);
        this.refs.delete(key);
      }
      this.types.delete(key);
      this.blocks.delete(key);
      this.dynamic.delete(key);
    }
    this.inserted = [];
  }
  code() {
    return [...this.blocks.values()].join("\n\n");
  }
  private name(id: string) {
    const base = ("Model" + pascal(id.split("#").at(-1)!)).slice(0, 108);
    let name = base;
    for (let i = 2; this.names.has(name); i++) name = base + "_" + i;
    this.names.add(name);
    return name;
  }
  resolve(model: Model, id: string): string {
    const kind = kindOf(model, id);
    // Distilled's OpenAPI converter collapses integer formats into Integer,
    // including IDs and byte counts beyond 2^31. AWS Smithy Integer is signed 32-bit.
    if (kind === "integer" && model.provider !== "aws") return "i64";
    const scalar = scalars.get(kind);
    if (scalar) return scalar;
    if (kind === "document" || (kind === "union" && jsonUnion(model, id))) {
      this.documents.add(id);
      return "std.json.Value";
    }
    if (kind === "timestamp") {
      const fmt =
        model.shapes[id]?.traits?.["smithy.api#timestampFormat"] ??
        (model.provider === "aws" && !usesXml(model) ? "epoch-seconds" : "date-time");
      if (model.provider === "aws" && fmt === "http-date") return this.runtime + "JsonHttpDate";
      if (fmt === "date-time") return this.runtime + "JsonDateTime";
      if (model.provider === "aws" && fmt === "epoch-seconds") return this.runtime + "AwsTimestamp";
      throw new Unsupported("timestamp format: " + fmt);
    }
    if (kind === "blob" && model.provider === "tencentcloud") return "str";
    if (kind === "blob" && model.provider !== "aws") throw new Unsupported("binary data: " + id);
    if (model.provider === "aws" && kind === "blob") return this.runtime + "AwsBlob";
    if (kind === "unit") return "UnitObject";
    const key = model.provider + "/" + model.resource + "." + model.tier + ":" + id;
    const prev = this.types.get(key);
    if (prev) {
      if (this.visiting.has(key))
        return this.refs.get(key) ?? this.runtime + "Nested<" + prev + ">";
      for (const doc of this.dynamic.get(key) ?? []) this.documents.add(doc);
      return (this.visiting.size ? this.refs.get(key) : undefined) ?? prev;
    }
    const shape = model.shapes[id];
    if (!shape) throw new Unsupported("unresolved shape: " + id);
    if (this.visiting.has(key)) {
      // A collection can reappear through a struct or a union before its
      // element has finished rendering. Reuse the already named back edge.
      const build = (target: string, seen: Set<string>): string => {
        const tkey = model.provider + "/" + model.resource + "." + model.tier + ":" + target;
        const t = model.shapes[target];
        if (this.types.has(tkey)) return this.resolve(model, target);
        if (seen.has(target) || !t || !["list", "map"].includes(t.type))
          throw new Unsupported("recursive collection alias: " + id);
        seen.add(target);
        const child = t.type === "list" ? t.member : t.value;
        if (!child) throw new Unsupported("missing collection member: " + id);
        let inner = build(child.target, seen);
        if (nullable(child) || t.traits?.["smithy.api#sparse"] !== undefined)
          inner = "Option<" + inner + ">";
        return t.type === "list" ? "Vec<" + inner + ">" : "Map<str, " + inner + ">";
      };
      return build(id, new Set());
    }
    this.visiting.add(key);
    this.inserted.push(key);
    const parent = this.documents;
    this.documents = new Set();
    try {
      if (kind === "list" || kind === "map") {
        const inner = kind === "list" ? shape.member : shape.value;
        if (!inner) throw new Unsupported("missing collection member: " + id);
        let item = this.resolve(model, inner.target);
        if (nullable(inner) || shape.traits?.["smithy.api#sparse"] !== undefined)
          item = "Option<" + item + ">";
        const result = kind === "list" ? "Vec<" + item + ">" : "Map<str, " + item + ">";
        this.types.set(key, result);
        return result;
      }
      const name = this.name(id);
      this.blocks.set(key, "");
      this.types.set(key, name);
      let ref: string | undefined;
      if (linksFor(model).has(id)) {
        ref = this.name(id + "Ref");
        this.refs.set(key, ref);
      }
      let code: string;
      if (kind === "enum" || kind === "intEnum")
        code = enumCode(model, id, name, isDiscriminator(model, id));
      else if (kind === "union")
        code = unionCode(model, id, name, (target) => this.resolve(model, target));
      else if (kind === "structure") {
        const used = new Set<string>();
        const fields = Object.entries(shape.members ?? {}).map(([key, m]) => {
          const wire = usesAwsJson(model) ? key : (m.traits?.["smithy.api#jsonName"] ?? key);
          if (typeof wire !== "string") throw new Unsupported("invalid wire key: " + id);
          if (
            model.provider !== "aws" &&
            Object.keys(m.traits ?? {}).some((k) =>
              /^smithy\.api#http(?:Header|PrefixHeaders|ResponseCode|Payload)$/.test(k),
            )
          )
            throw new Unsupported("non-body member: " + id + "." + key);
          const format = m.traits?.["smithy.api#timestampFormat"];
          let type =
            kindOf(model, m.target) === "timestamp" &&
            (format === "date-time" || format === "http-date")
              ? this.runtime + (format === "date-time" ? "JsonDateTime" : "JsonHttpDate")
              : this.resolve(model, m.target);
          if (this.runtime && m.traits?.["smithy.api#sensitive"] !== undefined) {
            if (type !== "str") throw new Unsupported("non-string sensitive field " + key);
            type = this.runtime + "Redacted";
          }
          if (nullable(m)) type = "Option<" + type + ">";
          if (model.provider === "aws") this.fields.set(m, type);
          return {
            field: fieldName(key, used),
            wire,
            type,
            optional:
              m.traits?.["smithy.api#required"] === undefined &&
              m.traits?.["smithy.api#idempotencyToken"] === undefined,
          };
        });
        if (new Set(fields.map((f) => f.wire)).size !== fields.length)
          throw new Unsupported("duplicate JSON key: " + id);
        const open = shape.traits?.["com.distilled.openapi#additionalProperties"] !== undefined;
        if (open) this.documents.add(id + ".*");
        code = structCode(name, fields, open, this.runtime);
      } else throw new Unsupported("unsupported shape " + kind + ": " + id);
      this.blocks.set(key, ref ? code + "\n\n" + referenceCode(name, ref) : code);
      return this.visiting.size > 1 && ref ? ref : name;
    } finally {
      this.visiting.delete(key);
      this.dynamic.set(key, this.documents);
      for (const doc of this.documents) parent.add(doc);
      this.documents = parent;
    }
  }
}

export function responseType(model: Model, op: Operation, shapes: Shapes) {
  const members = Object.values(model.shapes[op.output]?.members ?? {});
  const sole = members.length === 1 ? members[0] : undefined;
  const wrapper =
    sole &&
    [
      "com.cloudflare.protocols#envelopePayload",
      "com.distilled.openapi#rawResponse",
      "smithy.api#httpPayload",
    ].some((t) => sole.traits?.[t] !== undefined)
      ? sole
      : undefined;
  const body = shapes.resolve(model, wrapper?.target ?? op.output);
  return wrapper && nullable(wrapper) ? "Option<" + body + ">" : body;
}
