import { expect, test } from "bun:test";
import { Shapes, responseType } from "../generator/decode.ts";
import type { Shape, Model, Operation } from "../generator/model.ts";

function decode(shapes: Record<string, Shape>) {
  const graph = new Shapes(new Set());
  const type = responseType({ shapes } as Model, { output: "Root" } as Operation, graph);
  return { type, code: graph.code(), documents: [...graph.documents] };
}

test("converted integers keep large IDs while AWS Smithy retains its declared widths", () => {
  const graph = new Shapes(new Set());
  for (const provider of ["aws", "github", "google", "gcp"]) {
    const model: Model = {
      provider,
      resource: "counts",
      tier: "stable",
      operations: [],
      shapes: { Count: { type: "integer" } },
    };
    for (const id of ["smithy.api#Integer", "smithy.api#PrimitiveInteger", "Count"])
      expect(graph.resolve(model, id)).toBe(provider === "aws" ? "i32" : "i64");
    expect(graph.resolve(model, "smithy.api#Long")).toBe("i64");
    expect(graph.resolve(model, "smithy.api#Short")).toBe("i16");
  }
});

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
    Kind: {
      type: "enum",
      members: { ok: { target: "smithy.api#Unit", traits: { "smithy.api#enumValue": "ok" } } },
    },
  });
  expect(result.type).toBe("Vec<ModelRow>");

  expect(result.code).toContain("r#name: str");
  expect(result.code).toContain("r#type: ModelKind");
  expect(result.code).toContain("r#created_on: Option<str>");
  expect(result.code).toContain("r#visible: Option<bool>");
  expect(result.documents).toHaveLength(0);
});

test("an ordinary result field remains part of the output, preserving sparse map values", () => {
  const result = decode({
    Root: { type: "structure", members: { result: { target: "Labels", traits: required } } },
    Labels: { type: "map", value: name, traits: { "smithy.api#sparse": {} } },
  });
  expect(result.type).toBe("ModelRoot");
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
  expect(result.documents).toHaveLength(0);
});

test("recursive and renamed fields keep their types", () => {
  const result = decode({
    Root: {
      type: "structure",
      members: {
        name,
        parent: { target: "Root" },
        meta: { target: "Meta" },
      },
    },
    Meta: {
      type: "structure",
      members: { tag: { ...name, traits: { "smithy.api#jsonName": "$tag" } } },
    },
  });
  expect(result.documents).toHaveLength(0);
  expect(result.code).toContain("r#parent: Option<Nested<ModelRoot>>");
  expect(result.code).toContain("r#meta: Option<ModelMeta>");
  expect(result.code).toContain("$$tag");
  expect(() =>
    decode({ Root: { type: "structure", members: { invalid: { target: "Missing" } } } }),
  ).toThrow("unresolved shape");
});

test("open JSON objects and excessively wide schemas are never truncated", () => {
  const open = decode({
    Root: {
      type: "structure",
      traits: { "com.distilled.openapi#additionalProperties": {} },
      members: { name },
    },
  });
  expect(open.type).toBe("ModelRoot");
  expect(open.code).toContain("r#name: str");
  expect(open.documents).toEqual(["Root.*"]);
  const members = Object.fromEntries(Array.from({ length: 200 }, (_, i) => ["k" + i, name]));
  const wide = decode({ Root: { type: "structure", members } });
  expect(wide.type).toBe("ModelRoot");
  expect(wide.code).toContain("r#k199: str");
  expect(wide.documents).toHaveLength(0);
});
