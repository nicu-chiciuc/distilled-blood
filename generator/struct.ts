import { Unsupported } from "./model.ts";

export interface StructField {
  /** Blood identifier without the raw identifier prefix. */
  field: string;
  wire: string;
  /** May include Option for a nullable value. Presence is handled separately. */
  type: string;
  optional: boolean;
}

// Read the object once, indexing the original bytes. This keeps field lookups
// independent of schema width, skips unknown properties and retains the depth
// limit across nested codecs. For nullable values and documents, a present null
// must reach T's decoder because PATCH uses null to clear a value. Some APIs,
// including Cloudflare, return null for an absent optional scalar. Decode that
// as None without allowing a caller to send null for the same field.
export const structRuntime = structHelpers("priv");
export function structHelpers(visibility: "priv" | "pub") {
  return `
${visibility} fn json_object_offsets(bytes: [u8], mut at: u64, depth: u64) -> Map<str, u64> fails { std.json.Bad } {
    let start = at
    let token = std.json.lex(bytes, mut at)
    if !(token is .Open) {
        fail std.json.Bad { at: start, expected: "object", found: token }
    }
    if depth >= std.json.MAX_DEPTH {
        fail std.json.Bad { at: start, expected: "shallower object", found: token }
    }
    let offsets: Map<str, u64> = Map.new()
    let peek = at
    if std.json.lex(bytes, mut peek) is .Close {
        at = peek
        return offsets
    }
    loop {
        let key = std.json.get_str(bytes, mut at)?
        if offsets.contains_str(key) {
            fail std.json.Bad { at, field: .Some(move key), expected: "unique field", found: .Str }
        }
        let colon = std.json.lex(bytes, mut at)
        if !(colon is .Colon) {
            fail std.json.Bad { at, field: .Some(move key), expected: "colon", found: colon }
        }
        offsets.insert(move key, at)
        std.json.skip_value_at(bytes, mut at, depth + 1)?
        let sep = std.json.lex(bytes, mut at)
        if sep is .Close { return offsets }
        if !(sep is .Comma) {
            fail std.json.Bad { at, expected: "comma or closing brace", found: sep }
        }
    }
}

${visibility} fn json_property<T: std.Json>(bytes: [u8], offset: u64, depth: u64, key: str) -> T from {} fails { std.json.Bad } {
    let at = offset
    try {
        std.Json.from_json_at(bytes, mut at, depth + 1)?
    } catch {
        e => {
            if e.field is .Some(_) { fail e }
            fail std.json.Bad { at: e.at, field: .Some(key.clone()), expected: move e.expected, found: e.found }
        }
    }
}

${visibility} fn json_required<T: std.Json>(bytes: [u8], offsets: Map<str, u64>, depth: u64, key: str, start: u64) -> T from {} fails { std.json.Bad } {
    let .Some(pos) = offsets.get_cloned_str(key) else {
        fail std.json.Bad { at: start, field: .Some(key.clone()), expected: "required field", found: .Missing }
    }
    json_property<T>(bytes, pos, depth, key)?
}

${visibility} fn json_optional<T: std.Json>(bytes: [u8], offsets: Map<str, u64>, depth: u64, key: str) -> Option<T> from {} fails { std.json.Bad } {
    let .Some(pos) = offsets.get_cloned_str(key) else { return .None }
    json_property<Option<T>>(bytes, pos, depth, key)?
}

${visibility} fn json_present<T: std.Json>(bytes: [u8], offsets: Map<str, u64>, depth: u64, key: str) -> Option<T> from {} fails { std.json.Bad } {
    let .Some(pos) = offsets.get_cloned_str(key) else { return .None }
    .Some(json_property<T>(bytes, pos, depth, key)?)
}

${visibility} fn json_write<T: std.Json>(v: T, key: str, mut out: [u8], mut at: u64, mut comma: bool) {
    if comma { std.json.put(mut out, mut at, ",") }
    std.Json.to_json(key, mut out, mut at)
    std.json.put(mut out, mut at, ":")
    std.Json.to_json(v, mut out, mut at)
    comma = true
}

${visibility} fn json_write_some<T: std.Json>(v: Option<T>, key: str, mut out: [u8], mut at: u64, mut comma: bool) {
    if v is .Some(x) { json_write(x, key, mut out, mut at, mut comma) }
}

`.trim();
}

function wireKey(key: string) {
  // Blood uses $$ for literal dollars, including in wire keys such as $ref.
  return JSON.stringify(key).replaceAll("$", () => "$$");
}

// Emit the implementation directly. std.Json derive expansion in Blood
// 0.0.19 runs out of compile-time steps on wide structs, and Option<Option<T>>
// by itself cannot distinguish an omitted key from a key set to null.
export function structCode(
  name: string,
  fields: StructField[],
  open = false,
  runtime = "",
): string {
  const names = new Set<string>();
  const keys = new Set<string>();
  const members: string[] = [];
  const decode: string[] = [];
  const encode: string[] = [];
  const helpers: string[] = [];
  const prepare: string[] = [];
  const required = fields.some((f) => !f.optional);
  for (const { field, wire, type, optional } of fields) {
    if (names.has(field) || keys.has(wire))
      throw new Unsupported("duplicate field in " + name + ": " + wire);
    names.add(field);
    keys.add(wire);
    const key = wireKey(wire);
    members.push(`    pub r#${field}: ${optional ? `Option<${type}> = .None` : type},`);
    const preserveNull = type.startsWith("Option<") || type === "std.json.Value";
    const reader = !optional ? "json_required" : preserveNull ? "json_present" : "json_optional";
    decode.push(
      `            r#${field}: ${runtime}${reader}<${type}>(bytes, offsets, depth, ${key}${optional ? "" : ", start"})?,`,
    );
    const writer = optional ? "json_write_some" : "json_write";
    encode.push(`        ${runtime}${writer}(v.r#${field}, ${key}, mut out, mut at, mut comma)`);
  }
  if (open) {
    let extra = "extra";
    for (let i = 2; names.has(extra); i++) extra = "extra_" + i;
    members.push(`    pub r#${extra}: Map<str, std.json.Value> = Map.new(),`);
    // Always reserve the declared wire keys, even when an optional value
    // is omitted. Extra properties cannot replace a typed member.
    const declared = `${name}.json_declared`;
    helpers.push(
      `priv fn ${declared}(${keys.size ? "key" : "_key"}: str) -> bool {`,
      ...(keys.size
        ? [
            "    match key {",
            ...[...keys].map((key) => `        ${wireKey(key)} => true,`),
            "        _ => false,",
            "    }",
          ]
        : ["    false"]),
      "}",
      "",
    );
    prepare.push(
      "        let extra: Map<str, std.json.Value> = Map.new()",
      "        for i in 0..offsets.len() {",
      `            if ${declared}(offsets.keys_view()[i]) { continue }`,
      "            let key = offsets.keys_view()[i].clone()",
      `            let value = ${runtime}json_property<std.json.Value>(bytes, offsets.values_view()[i], depth, key)?`,
      "            extra.insert(move key, move value)",
      "        }",
    );
    decode.push(`            r#${extra}: move extra,`);
    encode.push(
      `        for i in 0..v.r#${extra}.len() {`,
      `            if ${declared}(v.r#${extra}.keys_view()[i]) { continue }`,
      `            ${runtime}json_write(v.r#${extra}.values_view()[i], v.r#${extra}.keys_view()[i], mut out, mut at, mut comma)`,
      "        }",
    );
  }
  return [
    `pub struct ${name} {`,
    ...members,
    "}",
    "",
    ...helpers,
    `impl std.Json for ${name} {`,
    `    fn absent() -> ${name} fails { std.json.Bad } {`,
    `        fail std.json.Bad { at: 0, expected: "${name}", found: .Missing }`,
    "    }",
    `    fn from_json(bytes: [u8], mut at: u64) -> ${name} fails { std.json.Bad } {`,
    "        std.Json.from_json_at(bytes, mut at, 0)?",
    "    }",
    `    fn from_json_at(bytes: [u8], mut at: u64, depth: u64) -> ${name} fails { std.json.Bad } {`,
    ...(required ? ["        let start = at"] : []),
    `        let ${members.length ? "offsets" : "_"} = ${runtime}json_object_offsets(bytes, mut at, depth)?`,
    ...prepare,
    `        ${name} {`,
    ...decode,
    "        }",
    "    }",
    `    fn to_json(v: ${name}, mut out: [u8], mut at: u64) {`,
    '        std.json.put(mut out, mut at, "{")',
    ...(members.length ? ["        let comma = false"] : []),
    ...encode,
    '        std.json.put(mut out, mut at, "}")',
    "    }",
    "}",
  ].join("\n");
}
