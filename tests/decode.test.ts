import { expect, test } from "bun:test";
import { decoder } from "../src/decode.ts";
import type { Shape } from "../src/model.ts";

function decode(shapes: Record<string, Shape>) {
  return decoder({ shapes }, { output: "Root" }, "Fetch");
}

const required = { "smithy.api#required": {} };
const name = { target: "smithy.api#String", traits: required };

test("the Cloudflare envelope is stripped once, preserving wire spelling and nullability", () => {
  const result = decode({
    Root: {
      type: "structure",
      members: {
        result: { target: "Rows", traits: { "com.cloudflare.protocols#envelopePayload": {} } },
      },
    },
    Rows: { type: "list", member: { target: "Row" } },
    Row: {
      type: "structure",
      members: {
        name,
        type: { target: "Kind", traits: required },
        created_on: { target: "smithy.api#String" },
        visible: {
          target: "smithy.api#Boolean",
          traits: { ...required, "com.cloudflare.protocols#nullable": {} },
        },
      },
    },
    Kind: { type: "enum" },
  });
  expect(result.type).toBe("Vec<FetchItem>");
  expect(result.expression).toBe("std.json.decode<Vec<FetchItem>>(payload)?");
  expect(result.code).toContain("r#name: str");
  expect(result.code).toContain("r#type: str");
  expect(result.code).toContain("r#created_on: Option<str>");
  expect(result.code).toContain("r#visible: Option<bool>");
  expect(result.fallbacks).toHaveLength(0);
});

test("an ordinary result field remains part of the output, preserving sparse map values", () => {
  const result = decode({
    Root: { type: "structure", members: { result: { target: "Labels", traits: required } } },
    Labels: { type: "map", value: name, traits: { "smithy.api#sparse": {} } },
  });
  expect(result.type).toBe("FetchOutput");
  expect(result.code).toContain("r#result: Map<str, Option<str>>");
});

test("nested request and error fields cannot shadow the generated operation types", () => {
  const result = decode({
    Root: {
      type: "structure",
      members: { request: { target: "Data" }, error: { target: "Issue" } },
    },
    Data: { type: "structure", members: { a: name } },
    Issue: { type: "structure", members: { b: name } },
  });
  expect(result.code).not.toMatch(/struct Fetch(Request|Error) /);
  expect(result.fallbacks).toHaveLength(0);
});

test("nested unsupported fields preserve the rest of the response and expose fallback reasons", () => {
  const result = decode({
    Root: {
      type: "structure",
      members: {
        name,
        parent: { target: "Root" },
        data: { target: "Data" },
        meta: { target: "Meta" },
      },
    },
    Data: { type: "union" },
    Meta: {
      type: "structure",
      members: { tag: { ...name, traits: { "smithy.api#jsonName": "$tag" } } },
    },
  });
  expect(result.fallbacks).toHaveLength(3);
  expect(result.code).toContain("r#name: str");
  for (const field of ["parent", "data", "meta"]) {
    expect(result.code).toContain("r#" + field + ": Option<std.json.Value>");
  }
});

test("open JSON objects and excessively wide schemas are never truncated", () => {
  const open = decode({
    Root: {
      type: "structure",
      traits: { "com.distilled.openapi#additionalProperties": {} },
      members: { name },
    },
  });
  expect(open.type).toBe("std.json.Value");
  const members = Object.fromEntries(Array.from({ length: 200 }, (_, i) => ["k" + i, name]));
  const wide = decode({ Root: { type: "structure", members } });
  expect(wide.type).toBe("std.json.Value");
  expect(wide.fallbacks).toContain("Root: type budget");
});
