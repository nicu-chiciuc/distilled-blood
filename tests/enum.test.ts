import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { enumCode, enumText } from "../generator/enum.ts";
import type { Model, Shape } from "../generator/model.ts";
import { fixtures } from "./blood.ts";

function schema(shape: Shape): Model {
  return {
    provider: "demo",
    resource: "example",
    tier: "stable",
    shapes: { E: shape },
    operations: [],
  };
}
function variants(type: string, values: Record<string, number | string>): Model {
  return schema({
    type,
    members: Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        { target: "smithy.api#Unit", traits: { "smithy.api#enumValue": value } },
      ]),
    ),
  });
}
const strings = variants("enum", {
  WEUR: "weur",
  EMPTY: "",
  UNKNOWN: "unknown",
  SELF: "self",
  VALUE: "a",
  Value: "b",
  ALIAS: "a",
  _100: "100",
  ESCAPED: '$ref "test"\\path',
  EMOJI: "🚀",
});
const numbers = variants("intEnum", { ZERO: 0, MINUS: -1, _42: 42 });

test("Wire names survive aliases, falsey values and variant collisions", () => {
  const code = enumCode(strings, "E", "Name");
  expect(code).toContain('.Empty => ""');
  expect(code).toContain('.UnknownValue => "unknown"');
  expect(code).toContain('.SelfValue => "self"');
  expect(code).toContain('.Value_2 => "b"');
  expect(code).toContain('.Value100 => "100"');
  expect(code).not.toContain(".Alias =>");
  expect(enumText("Name", "v")).toBe("Name.wire(v)");
  expect(enumCode(numbers, "E", "Num")).toContain(".Zero => 0");
});

test("Smithy default values and string enum traits use the same codec", () => {
  const m = schema({ type: "enum", members: { NEW_ITEM: { target: "smithy.api#Unit" } } });
  const legacy = schema({ type: "string", traits: { "smithy.api#enum": [{ value: "NEW_ITEM" }] } });
  expect(enumCode(m, "E", "Legacy")).toContain('.NewItem => "NEW_ITEM"');
  expect(enumCode(m, "E", "Legacy")).toBe(enumCode(legacy, "E", "Legacy"));
  expect(() => enumCode(variants("intEnum", { A: "0" }), "E", "Wrong")).toThrow("wrong enum value");
  expect(() => enumCode(schema({ type: "enum" }), "E", "Wrong")).toThrow("empty or missing enum");
});

const root = resolve(import.meta.dir, "../.cache");
const blood = resolve(process.env.BLOOD_BIN ?? join(root, "blood/blood"));
test.skipIf(!existsSync(blood))(
  "Blood enum codecs preserve strings, integers and future values even inside structures",
  () => {
    mkdirSync(root, { recursive: true });
    const dir = mkdtempSync(join(root, "enum-test-"));
    try {
      writeFileSync(join(dir, "package.blood"), 'Package { name: "sdk" }\n');
      writeFileSync(
        join(dir, "types.blood"),
        `namespace sdk
${enumCode(strings, "E", "Location")}
${enumCode(numbers, "E", "Code")}
${enumCode(variants("intEnum", { FRACTION: 23.976, WHOLE: 24 }), "E", "Frames")}

${enumCode(variants("enum", { BUCKET: "bucket" }), "E", "ResourceKind", true)}
@derive(std.Json)
pub struct Request {
    pub location: Location,
    pub codes: Vec<Code>,
}

test "known variants and query values" {
    let req = std.json.decode<Request>(r#"{"location": "weur","codes":[0, -1, 42]}"#)?
    assert req.location is .Weur
    assert req.codes[0] is .Zero
    assert req.codes[1] is .Minus
    assert req.codes[2] is .Value42
    assert ${enumText("Location", "req.location")} == "weur"
    assert ${enumText("Code", "req.codes[1]")} == "-1"
    assert std.json.encode(req) == r#"{"location":"weur","codes":[0,-1,42]}"#
}

test "fractional intEnum values" {
    let rate = std.json.decode<Frames>("23.976")?
    assert rate is .Fraction
    assert std.json.decode<Frames>(std.json.encode(rate))? is .Fraction
    assert std.json.decode<Frames>("24")? is .Whole
    assert std.json.decode<Frames>("24.5")? is .Unknown(_)
}

test "unknown values and literal escaping" {
    for s in ["", "new", "self", "🚀", r#"$ref "test"\\path"#] {
        let v = std.json.decode<Location>(std.json.encode(s))?
        assert v.wire() == s
        if s == "new" { assert v is .Unknown(_) } else { assert !(v is .Unknown(_)) }
        assert std.json.encode(v) == std.json.encode(s)
    }
    let code = std.json.decode<Code>("51")?
    assert code is .Unknown(_)
    assert std.json.encode(code) == "51"
}

test "a union discriminator cannot be a different variant" {
    assert std.json.decode<ResourceKind>(r#""bucket""#)? is .Bucket
    assert (try std.json.decode<ResourceKind>(r#""table""#)) is .Err(_)
}

test "wrong JSON types and absent required properties fail" {
    assert (try std.json.decode<Code>(r#""0""#)) is .Err(_)
    assert (try std.json.decode<Location>("0")) is .Err(_)
    assert (try std.json.decode<Request>(r#"{"codes":[]}"#)) is .Err(_)
}
`,
      );
      fixtures(blood, dir, 5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60_000,
);
