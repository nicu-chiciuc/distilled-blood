import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { structCode, structRuntime, type StructField } from "../generator/struct.ts";
import { cache } from "../generator/upstream.ts";
import { fixtures } from "./blood.ts";

const blood = resolve(process.env.BLOOD_BIN ?? join(cache, "blood/blood"));
const field = (field: string, type: string, optional = false, wire = field): StructField => ({
  field,
  type,
  wire,
  optional,
});

test("wire aliases and field identifiers cannot silently lose a property", () => {
  const first = field("one", "str");
  expect(() => structCode("Row", [first, { ...first, field: "two" }])).toThrow("duplicate field");
  expect(() => structCode("Row", [first, { ...first, wire: "two" }])).toThrow("duplicate field");
});

// The widest structure in the development catalog is Reddit Ads' 1,041-field
// ComponentsSchemaReportMetric. Use that width without requiring a checkout.
const wide = Array.from({ length: 1041 }, (_, i) => field("m" + i, "i64", i % 2 === 0));
const row = JSON.stringify(Object.fromEntries(wide.map(({ wire }, i) => [wire, i])));

test.skipIf(!existsSync(blood))(
  "typed codecs preserve all fields, key spelling, presence and explicit null",
  () => {
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "width-test-"));
    try {
      const source = [
        "namespace sdk",
        structRuntime,
        structCode("Empty", []),
        structCode("Open", [field("extra", "str", true, "typed-key"), field("id", "i64")], true),
        structCode("Free", [], true),
        structCode("Wide", wide),
        structCode("Detail", [
          field("id", "str", false, "$id"),
          field("type", "Option<i64>", true, "type-code"),
          field("enabled", "bool", true),
          field("doc", "std.json.Value", true),
        ]),
        structCode("Patch", [field("details", "Vec<Detail>"), field("limit", "Option<i64>")]),
        String.raw`
test "a 1041-field object round trips" {
    let raw = ${JSON.stringify(row)}
    let v = std.json.decode<Wide>(raw)?
    assert v.m0 is .Some(0)
    assert v.m1039 == 1039
    assert v.m1040 is .Some(1040)
    assert std.json.encode(v) == raw
}

test "nested omitted and null values differ" {
    let raw = "{\"details\":[{\"$$id\":\"a\"},{\"$$id\":\"b\",\"type-code\":null},{\"$$id\":\"c\",\"type-code\":0,\"enabled\":false}],\"limit\":null}"
    let patch = std.json.decode<Patch>(raw)?
    assert patch.details[0].r#type is .None
    assert patch.details[1].r#type is .Some(.None)
    assert patch.details[2].r#type is .Some(.Some(0))
    assert patch.details[2].enabled is .Some(false)
    assert patch.limit is .None
    assert std.json.encode(patch) == raw
}

test "missing required and invalid non-nullable values are rejected" {
    assert (try std.json.decode<Patch>("{\"details\":[]}")) is .Err(_)
    assert (try std.json.decode<Detail>("{\"$$id\":null}")) is .Err(_)
    let .Err(bad) = (try std.json.decode<Patch>("{\"details\":[{\"$$id\":\"a\",\"enabled\":1}],\"limit\":null}")) else { assert false; return }
    assert bad.field is .Some("enabled")
}

test "unexpected optional null means absent, declared nullable and document null are preserved" {
    let v = std.json.decode<Detail>("{ \"$$id\" : \"a\", \"enabled\" : null, \"doc\" : null, \"type-code\" : null }")?
    assert v.enabled is .None
    assert v.r#type is .Some(.None)
    assert v.doc is .Some(.Null)
    assert std.json.encode(v) == "{\"$$id\":\"a\",\"type-code\":null,\"doc\":null}"
}

test "escaped names decode before duplicate detection" {
    let value = std.json.decode<Detail>("{\"\\u0024id\":\"b\",\"new\":{\"x\":[0,1]}}")?
    assert value.id == "b"
    assert (try std.json.decode<Detail>("{\"\\u0024id\":\"b\",\"$$id\":\"a\"}")) is .Err(_)
}

test "empty structs still validate JSON objects" {
    let value = std.json.decode<Empty>("{}")?
    assert std.json.encode(value) == "{}"
    assert (try std.json.decode<Empty>("[]")) is .Err(_)
    assert (try std.json.decode<Empty>("{\"x\":1,}")) is .Err(_)
    assert (try std.json.decode<Empty>("{\"x\":1 \"y\":2}")) is .Err(_)
}

test "additional properties round trip and cannot replace a typed field" {
    let raw = "{\"id\":1,\"nested\":[true,null],\"open\":{\"a\":\"b\"}}"
    let v = std.json.decode<Open>(raw)?
    assert v.extra is .None
    assert v.id == 1
    assert v.extra_2.len() == 2
    v.extra_2.insert("id", std.json.decode<std.json.Value>("false")?)
    v.extra_2.insert("typed-key", std.json.decode<std.json.Value>("null")?)
    assert std.json.encode(v) == raw
    assert std.json.encode(Open { id: 1 }) == "{\"id\":1}"
    let free = std.json.decode<Free>(raw)?
    assert free.extra.len() == 3
    assert std.json.encode(free) == raw
}
`,
      ].join("\n\n");
      writeFileSync(join(dir, "package.blood"), 'Package { name: "sdk" }\n');
      writeFileSync(join(dir, "model.blood"), source);
      fixtures(blood, dir, 7);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
