import { pascal, Unsupported, type Model } from "./model.ts";

type Wire = string | number;

function members(model: Model, id: string) {
  const shape = model.shapes[id];
  const legacy = shape?.traits?.["smithy.api#enum"];
  const variants = new Map<Wire, string>();
  const names = new Set(["Unknown"]);
  const numeric = shape?.type === "intEnum";
  function add(key: string, wire: unknown) {
    if (typeof wire !== "string" && typeof wire !== "number")
      throw new Unsupported("missing enum value: " + id + "." + key);
    if (
      numeric
        ? !Number.isFinite(wire) || (Number.isInteger(wire) && !Number.isSafeInteger(wire))
        : typeof wire !== "string"
    )
      throw new Unsupported("wrong enum value type: " + id + "." + key);
    // Smithy aliases with identical wire values cannot be distinguished on read.
    if (variants.has(wire)) return;
    let base = pascal(key).slice(0, 112);
    if (!/^[A-Z]/.test(base)) base = "Value" + base;
    if (base === "Unknown" || base === "Self") base += "Value";
    let name = base;
    for (let i = 2; names.has(name); i++) name = base + "_" + i;
    names.add(name);
    variants.set(wire, name);
  }
  if (shape?.type === "enum" || numeric) {
    for (const [key, member] of Object.entries(shape.members ?? {})) {
      const value = member.traits?.["smithy.api#enumValue"];
      add(key, !numeric && value === undefined ? key : value);
    }
  } else if (shape?.type === "string" && Array.isArray(legacy)) {
    for (const item of legacy) {
      if (typeof item?.value !== "string" || typeof (item.name ?? item.value) !== "string")
        throw new Unsupported("invalid enum trait: " + id);
      add(item.name ?? item.value, item.value);
    }
  }
  if (!variants.size) throw new Unsupported("empty or missing enum: " + id);
  return { variants, numeric };
}

function literal(value: Wire) {
  return JSON.stringify(value).replaceAll("$", "$$$$");
}

/** Both kinds of enum expose text for URL labels, query values and headers. */
export function enumText(name: string, expr: string) {
  return name + ".wire(" + expr + ")";
}

/** Unknown values survive decode → encode when a service grows a new variant. */
export function enumCode(model: Model, id: string, name: string, closed = false): string {
  const { variants, numeric } = members(model, id);
  // Some OpenAPI converters use intEnum for non-integer frame rates,
  // frequencies and quotas. Only those shapes need a floating-point codec.
  const fractional = numeric && [...variants.keys()].some((v) => !Number.isInteger(v));
  const type = fractional ? "f64" : numeric ? "i64" : "str";
  const method = numeric ? "number" : "wire";
  const entries = [...variants].map(([key, tag]) => [
    fractional && Number.isInteger(key) ? key + ".0" : literal(key),
    tag,
  ]);
  // A discriminator identifies a specific union case. An open value here
  // could let callers encode a payload with the wrong tag.
  const other = closed
    ? `fail std.json.Bad { at: start, expected: "${name}", found: .${numeric ? "Number" : "Str"} }`
    : `.Unknown(${numeric ? "value" : "move value"})`;
  const decode = fractional
    ? entries.map(([wire, tag]) => `        if value == ${wire} { return .${tag} }`).join("\n") +
      `\n        ${other}`
    : `        match value {
${entries.map(([wire, tag]) => `            ${wire} => .${tag},`).join("\n")}
            _ => ${other},
        }`;
  const numberText = numeric
    ? `pub fn ${name}.wire(value: ${name}) -> str { std.json.encode(value.number()) }\n`
    : "";
  return `pub enum ${name} {
    ${[...variants.values()].join(",\n    ")},
${closed ? "" : `    Unknown(${type}),\n`}}

${numberText}pub fn ${name}.${method}(value: ${name}) -> ${type} {
    match value {
${entries.map(([wire, tag]) => `        .${tag} => ${wire},`).join("\n")}
${closed ? "" : `        .Unknown(v) => ${numeric ? "v" : "v.clone()"},\n`}    }
}

impl std.Json for ${name} {
    fn to_json(value: ${name}, mut out: [u8], mut at: u64) {
        std.Json.to_json(value.${method}(), mut out, mut at)
    }
    fn from_json(bytes: [u8], mut at: u64) -> ${name} fails { std.json.Bad } {
        std.Json.from_json_at(bytes, mut at, 0)?
    }
    fn absent() -> ${name} fails { std.json.Bad } {
        fail std.json.Bad { at: 0, expected: "${name}", found: .Missing }
    }
    fn from_json_at(bytes: [u8], mut at: u64, depth: u64) -> ${name} fails { std.json.Bad } {
${closed ? "        let start = at\n" : ""}        let value: ${type} = std.Json.from_json_at(bytes, mut at, depth)?
${decode}
    }
}`;
}
