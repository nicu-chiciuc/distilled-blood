// Decode the JSON body after transport-level unwrapping. Each operation owns its
// output types so a consumer can generate just one operation without a registry.
import type { Member, Shape } from "./model.ts";

export interface Decoder {
  code: string;
  type: string;
  expression: string;
  fallbacks: string[];
}

const primitive = new Map<string, string>([
  ["string", "str"],
  ["enum", "str"],
  ["boolean", "bool"],
  ["intEnum", "i64"],
  ["byte", "i64"],
  ["short", "i64"],
  ["integer", "i64"],
  ["long", "i64"],
  ["double", "f64"],
  ["float", "f64"],
]);

const rawBindings = [
  "com.cloudflare.protocols#envelopePayload",
  "com.distilled.openapi#rawResponse",
  "smithy.api#httpPayload",
];

const nullable = (m: Member) => Object.keys(m.traits ?? {}).some((t) => t.endsWith("#nullable"));

const valueType = "std.json.Value";

export function decoder(
  model: { shapes: Record<string, Shape> },
  op: { output: string },
  prefix: string,
): Decoder {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(prefix)) throw new Error("Invalid type prefix " + prefix);
  const { shapes } = model;
  const definitions: string[] = [];
  const fallbacks = new Set<string>();
  const resolved = new Map<string, string>();
  const visiting = new Set<string>();
  const names = new Set<string>();
  // Bound implicit copies to sixteen words, counting an extra word per optional tag.
  const copyWords = new Map([
    ["i64", 1],
    ["bool", 1],
    ["f64", 1],
  ]);
  let fields = 0;

  function raw(id: string, reason: string) {
    fallbacks.add(id + ": " + reason);
    return valueType;
  }

  function visit(id: string, suffix: string, depth: number): string {
    const shape = shapes[id];
    const kind = shape?.type ?? (id.startsWith("smithy.api#") ? id.slice(11).toLowerCase() : "");
    const scalar = primitive.get(kind);
    if (scalar) return scalar;
    if (!shape) return raw(id, kind || "unknown shape");
    if (visiting.has(id)) return raw(id, "recursive reference");
    const existing = resolved.get(id);
    if (existing) return existing;
    if (depth > 7) return raw(id, "depth limit");

    visiting.add(id);
    const result = resolve(id, shape, suffix, depth);
    visiting.delete(id);
    resolved.set(id, result);
    return result;
  }

  function resolve(id: string, shape: Shape, suffix: string, depth: number): string {
    if (shape.type === "list" || shape.type === "map") {
      const list = shape.type === "list";
      const inner = list ? shape.member : shape.value;
      if (!inner) return raw(id, "missing collection type");
      const item = visit(inner.target, suffix + (list ? "Item" : "Value"), depth + 1);
      const optional = nullable(inner) || shape.traits?.["smithy.api#sparse"] !== undefined;
      const child = optional ? `Option<${item}>` : item;
      return list ? `Vec<${child}>` : `Map<str, ${child}>`;
    }
    if (shape.type !== "structure") return raw(id, shape.type);
    const members = Object.entries(shape.members ?? {});
    if (
      !members.length ||
      shape.traits?.["com.distilled.openapi#additionalProperties"] !== undefined
    )
      return raw(id, "open object");
    // Fallbacks retain every JSON field. Renaming an unsupported key would
    // silently decode a different object, especially when the key is optional.
    if (
      members.some(
        ([key, m]) =>
          !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ||
          key === "_" ||
          (m.traits?.["smithy.api#jsonName"] ?? key) !== key ||
          m.traits?.["smithy.api#httpHeader"] !== undefined ||
          m.traits?.["smithy.api#httpResponseCode"] !== undefined,
      )
    )
      return raw(id, "wire key or non-body binding");
    if (names.size >= 12 || fields + members.length > 120) return raw(id, "type budget");
    fields += members.length;
    const base =
      prefix + (depth === 0 ? "Output" : depth === 1 && suffix === "Item" ? "Item" : "_" + suffix);
    let name = base;
    for (let i = 2; names.has(name); i++) name = base + i;
    names.add(name);
    let words = 0;
    const lines = members.map(([key, m]) => {
      const label = key.replace(/(?:^|_)([a-z])/g, (_, c) => c.toUpperCase());
      const child = visit(m.target, suffix + label, depth + 1);
      const required = m.traits?.["smithy.api#required"] !== undefined && !nullable(m);
      words += (copyWords.get(child) ?? Infinity) + (required ? 0 : 1);
      // Raw identifiers preserve JSON spelling for Blood keywords, e.g. type.
      return `    pub r#${key}: ${required ? child : `Option<${child}>`}`;
    });
    const copyable = words <= 16;
    if (copyable) copyWords.set(name, words);
    definitions.push(
      `@derive(${copyable ? "Copy, " : ""}std.Json)\npub struct ${name} {\n${lines.join("\n")}\n}`,
    );
    return name;
  }

  const members = Object.values(shapes[op.output]?.members ?? {});
  const sole = members.length === 1 ? members[0] : undefined;
  const wrapper =
    sole && rawBindings.some((t) => sole.traits?.[t] !== undefined) ? sole : undefined;
  const body = visit(wrapper?.target ?? op.output, "", 0);
  const type = wrapper && nullable(wrapper) ? `Option<${body}>` : body;
  return {
    code: definitions.join("\n\n"),
    type,
    expression: `std.json.decode<${type}>(payload)?`,
    fallbacks: [...fallbacks],
  };
}
