import { usesAwsJson } from "./aws.ts";
// Smithy describes a union but providers do not all put a tag on the wire.
// Keep its Blood representation the same in either case, with one payload per
// variant. Do not use std.Json's default {"Variant":{"0":...}} layout.
import { type Model, type Shape, pascal, Unsupported } from "./model.ts";

type Kind = "Str" | "Number" | "Bool" | "Array" | "Object";
type Arm = { key: string; name: string; type: string; shape: Shape; kind?: Kind };
type Tag = { key: string; values: string[][] };

function quote(s: string) {
  return JSON.stringify(s).replaceAll("$", () => "$$");
}

function shapeOf(model: Model, target: string): Shape {
  return (
    model.shapes[target] ?? {
      type: target.replace(/^smithy\.api#(?:Primitive)?/, "").toLowerCase(),
    }
  );
}

function stringValues(shape: Shape) {
  const legacy = shape.traits?.["smithy.api#enum"];
  const values =
    shape.type === "enum"
      ? Object.entries(shape.members ?? {}).map(([k, m]) => m.traits?.["smithy.api#enumValue"] ?? k)
      : shape.type === "string" && Array.isArray(legacy)
        ? legacy.map((v) => v.value)
        : [];
  if (!values.length || !values.every((v) => typeof v === "string")) return;
  return [...new Set<string>(values)];
}

function kind(type: string): Kind | undefined {
  switch (type) {
    case "string":
    case "enum":
      return "Str";
    case "integer":
    case "short":
    case "long":
    case "byte":
    case "float":
    case "double":
    case "intEnum":
      return "Number";
    case "boolean":
      return "Bool";
    case "structure":
    case "map":
      return "Object";
    case "list":
      return "Array";
    default:
      return undefined;
  }
}

// A discriminator must be present on every known object, with disjoint
// literals. Dropbox also emits a catch-all struct with a single string tag.
// Keep the tag in the payload struct so encoding preserves it too.
function discriminator(model: Model, arms: Pick<Arm, "shape">[]): Tag | undefined {
  if (arms.length < 2 || !arms.every((a) => a.shape.type === "structure")) return;
  const candidates = arms.map(({ shape }) => {
    const tags = new Map<string, string[]>();
    for (const [name, member] of Object.entries(shape.members ?? {})) {
      const t = member.traits ?? {};
      if (Object.keys(t).some((k) => k.endsWith("#nullable"))) continue;
      const field = shapeOf(model, member.target);
      const values = stringValues(field);
      const key = String(t["smithy.api#jsonName"] ?? name);
      if (values && "smithy.api#required" in t) tags.set(key, values);
      else if (!values && field.type === "string" && Object.keys(shape.members ?? {}).length === 1)
        tags.set(key, []);
    }
    return tags;
  });
  for (const key of candidates[0].keys()) {
    if (!candidates.every((m) => m.has(key))) continue;
    const values = candidates.map((m) => m.get(key)!);
    if (values.filter((v) => !v.length).length > 1) continue;
    const all = values.flat();
    if (new Set(all).size === all.length) return { key, values };
  }
}

// An outer tag can be repeated in a nested union. For instance, all durable
// object variants have type="durable-object", and an optional state selects
// one of them. A missing state must still be handled by the payload codec.
function leaves(model: Model, union: Shape, seen = new Set<string>()) {
  const result: { shape: Shape; target: string; kind?: Kind }[] = [];
  for (const { target } of Object.values(union.members ?? {})) {
    if (seen.has(target)) continue;
    seen.add(target);
    const shape = shapeOf(model, target);
    if (shape.type === "union") result.push(...leaves(model, shape, seen));
    else result.push({ shape, target, kind: kind(shape.type) });
  }
  return result;
}

// A discriminator must not have an Unknown variant. Discover it before the
// first enum is emitted, even if another operation uses that enum first.
const discriminators = new WeakMap<Model, Set<string>>();
export function isDiscriminator(model: Model, id: string) {
  if (model.provider === "aws") return false;
  let ids = discriminators.get(model);
  if (!ids) {
    ids = new Set();
    for (const union of Object.values(model.shapes)) {
      if (union.type !== "union") continue;
      const arms = leaves(model, union);
      const objects = arms.filter((a) => a.kind === "Object");
      const tag = discriminator(model, objects);
      const columns = new Map<string, Map<string, string>>();
      for (const { shape } of objects) {
        for (const [key, member] of Object.entries(shape.members ?? {})) {
          const wire = String(member.traits?.["smithy.api#jsonName"] ?? key);
          const field = shapeOf(model, member.target);
          const values =
            field.type === "intEnum"
              ? Object.values(field.members ?? {}).map((m) => m.traits?.["smithy.api#enumValue"])
              : stringValues(field);
          if (!values) continue;
          if (wire === tag?.key) ids.add(member.target);
          if (!columns.has(wire)) columns.set(wire, new Map());
          columns.get(wire)!.set(member.target, JSON.stringify(values.sort()));
        }
      }
      for (const fields of columns.values()) {
        if (new Set(fields.values()).size > 1) for (const target of fields.keys()) ids.add(target);
      }
      for (const k of ["Str", "Number"]) {
        const group = arms.filter((a) => a.kind === k);
        if (group.length > 1 || arms.some((a) => a.shape.type === "document"))
          for (const { shape, target } of group) {
            if (shape.type === "intEnum" || stringValues(shape)) ids.add(target);
          }
      }
    }
    discriminators.set(model, ids);
  }
  return ids.has(id);
}

// A literal is more specific than its scalar, an integer than a float, and
// a typed variant than a Document explicitly declared in the upstream union.
// Two successful decoders at the same specificity are ambiguous.
function specificity(model: Model, arm: Arm) {
  if (arm.shape.type === "document") return 4;
  const item =
    arm.shape.type === "list"
      ? arm.shape.member
      : arm.shape.type === "map"
        ? arm.shape.value
        : undefined;
  if (item && shapeOf(model, item.target).type === "document") return 3;
  if (arm.shape.type === "double" || arm.shape.type === "float") return 2;
  if (
    (arm.kind === "Number" && arm.shape.type !== "intEnum") ||
    (arm.kind === "Str" && !stringValues(arm.shape))
  )
    return 1;
  return 0;
}

function untagged(model: Model, arms: Arm[], name: string, bad: string): string[] {
  const unclassified = arms.some((a) => a.kind === undefined);
  const lines = unclassified ? [] : ["let kind = c.kind()?"];
  const groups = Map.groupBy(arms, (a) => (unclassified ? undefined : a.kind));
  for (const [type, group] of groups) {
    const body: string[] = [];
    const read = (a: Arm) => `.${a.name}(std.Json.from_json_at<${a.type}>(bytes, mut at, depth)?)`;
    const tag = discriminator(model, group);
    if (group.length === 1) {
      body.push(`return ${read(group[0])}`);
    } else if (tag) {
      body.push(`let tag = c.field(${quote(tag.key)})?.as_str()?`);
      group.forEach((a, i) => {
        if (!tag.values[i].length) return;
        const matches = tag.values[i].map((v) => "tag == " + quote(v)).join(" || ");
        body.push(`if ${matches} { return ${read(a)} }`);
      });
      const other = tag.values.findIndex((v) => !v.length);
      if (other >= 0) body.push(`return ${read(group[other])}`);
    } else {
      if (new Set(group.map((a) => a.type)).size !== group.length)
        throw new Unsupported("indistinguishable union payloads: " + name);
      const levels = Map.groupBy(group, (a) => specificity(model, a));
      for (const level of [...levels.keys()].sort()) {
        const chosen = "chosen_" + level;
        body.push(`let ${chosen}: Option<${name}> = .None`);
        for (const a of levels.get(level)!) {
          body.push(
            `if (try c.decode<${a.type}>()) is .Ok(v) {`,
            `    if ${chosen} is .Some(_) { ${bad} }`,
            `    ${chosen} = .Some(.${a.name}(move v))`,
            "}",
          );
        }
        body.push(`if move ${chosen} is .Some(v) { at = end; return move v }`);
      }
    }
    if (type) lines.push(`if kind is .${type} {`, ...body.map((s) => "    " + s), "}");
    else lines.push(...body);
  }
  return lines;
}

// A cycle through untagged unions consumes no input. Recursive structures
// and collections still work because each container advances the reader.
function checkCycle(model: Model, id: string, active = new Set<string>()) {
  if (active.has(id)) throw new Unsupported("unbounded recursive union: " + id);
  active.add(id);
  for (const { target } of Object.values(model.shapes[id].members ?? {})) {
    if (model.shapes[target]?.type === "union") checkCycle(model, target, active);
  }
  active.delete(id);
}

const scalarVariants = new Map([
  ["string", "Text"],
  ["boolean", "Boolean"],
  ["double", "Number"],
  ["integer", "Integer"],
  ["map", "Object"],
  ["list", "List"],
]);

export function unionCode(
  model: Model,
  id: string,
  name: string,
  resolve: (id: string) => string,
): string {
  const union = model.shapes[id];
  if (union?.type !== "union" || !Object.keys(union.members ?? {}).length)
    throw new Unsupported("missing union: " + id);
  if ("smithy.api#streaming" in (union.traits ?? {}))
    throw new Unsupported("streaming union: " + id);
  const external = model.provider === "aws";
  if (!external) checkCycle(model, id);
  const names = new Set<string>();
  const arms: Arm[] = Object.entries(union.members!).map(([key, member]) => {
    const shape = shapeOf(model, member.target);
    const type = resolve(member.target);
    const variant = unionVariant(
      model.provider === "cloudflare" && /^Case\d+$/.test(key)
        ? (scalarVariants.get(shape.type) ?? key)
        : key,
      names,
    );
    return {
      key: usesAwsJson(model) ? key : String(member.traits?.["smithy.api#jsonName"] ?? key),
      name: variant,
      shape,
      kind: kind(shape.type),
      type,
    };
  });
  if (external && new Set(arms.map((a) => a.key)).size !== arms.length)
    throw new Unsupported("duplicate union tag: " + id);
  const bad = `fail std.json.Bad { at, expected: "${name}", found: .Other }`;
  const encode = arms.map((a) => {
    const emit = "std.Json.to_json(v, mut out, mut at)";
    if (!external) return `.${a.name}(v) => ${emit},`;
    return `.${a.name}(v) => {
                std.json.put(mut out, mut at, "{")
                std.json.put_str(mut out, mut at, ${quote(a.key)})
                std.json.put(mut out, mut at, ":")
                ${emit}
                std.json.put(mut out, mut at, "}")
            },`;
  });
  const decode = external
    ? [
        `let result: Option<${name}> = .None`,
        "loop {",
        "    let .Some(field) = c.next_field()? else { break }",
        ...(arms.some((a) => a.key === "__type")
          ? []
          : ['    if field.key_eq("__type") { continue }']),
        "    if field.value.kind()? is .Null { continue }",
        `    if result is .Some(_) { ${bad} }`,
        `    let selected: ${name} = ` +
          arms
            .map(
              (a) =>
                `if field.key_eq(${quote(a.key)}) { .${a.name}(field.value.decode<${a.type}>()?) }`,
            )
            .join(" else ") +
          ` else { ${bad} }`,
        "    result = .Some(move selected)",
        "}",
        "at = end",
        `move result ?? ${bad}`,
      ]
    : untagged(model, arms, name, bad);
  return `pub enum ${name} {
    ${arms.map((a) => a.name + "(" + a.type + "),").join("\n    ")}
}

impl std.Json for ${name} {
    fn absent() -> Self fails { std.json.Bad } {
        fail std.json.Bad { at: 0, expected: "${name}", found: .Missing }
    }
    fn to_json(x: Self, mut out: [u8], mut at: u64) {
        match x {
            ${encode.join("\n            ")}
        }
    }
    fn from_json(bytes: [u8], mut at: u64) -> Self fails { std.json.Bad } {
        std.Json.from_json_at<${name}>(bytes, mut at, 0)?
    }
    fn from_json_at(bytes: [u8], mut at: u64, depth: u64) -> Self fails { std.json.Bad } {
        let end = at
        std.json.skip_value_at(bytes, mut end, depth)?
        let c = std.json.Cursor.new(bytes[at..end])
        ${(external ? decode : [...decode, bad]).join("\n        ")}
    }
}`;
}

export function unionVariant(key: string, names: Set<string>) {
  const raw = /^[A-Z][A-Za-z0-9_]*$/.test(key) ? key : pascal(key);
  const base = (/^[A-Z]/.test(raw) ? raw : "Case" + raw).slice(0, 108);
  let variant = base;
  for (let n = 2; names.has(variant); n++) variant = base + "_" + n;
  names.add(variant);
  return variant;
}
