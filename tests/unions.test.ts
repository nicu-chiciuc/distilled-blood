import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Shapes } from "../generator/decode.ts";
import { type Model, type Shape } from "../generator/model.ts";
import { structRuntime } from "../generator/struct.ts";
import { isDiscriminator, unionCode } from "../generator/unions.ts";
import { fixtures } from "./blood.ts";

const str = "smithy.api#String";
const int = "smithy.api#Integer";
const required = { "smithy.api#required": {} };

function union(members: Record<string, string>): Shape {
  return {
    type: "union",
    members: Object.fromEntries(Object.entries(members).map(([k, target]) => [k, { target }])),
  };
}
function literal(value: string): Shape {
  return {
    type: "enum",
    members: { Value: { target: "smithy.api#Unit", traits: { "smithy.api#enumValue": value } } },
  };
}
function tagged(target: string): Shape {
  return {
    type: "structure",
    members: {
      kind: { target, traits: { ...required, "smithy.api#jsonName": ".tag" } },
      value: { target: str, traits: required },
    },
  };
}
const schema: Model = {
  provider: "demo",
  resource: "objects",
  tier: "stable",
  operations: [],
  shapes: {
    Texts: { type: "list", member: { target: str } },
    Alpha: { type: "structure", members: { alpha: { target: str, traits: required } } },
    Beta: { type: "structure", members: { beta: { target: str, traits: required } } },
    First: tagged("Small"),
    Second: tagged("Large"),
    Small: literal("small"),
    Large: literal("large"),
    WorkerType: literal("worker"),
    ObjectType: literal("durable-object"),
    Created: literal("created"),
    Deleted: literal("deleted"),
    Worker: {
      type: "structure",
      members: { type: { target: "WorkerType", traits: required }, state: { target: "Created" } },
    },
    LiveObject: {
      type: "structure",
      members: { type: { target: "ObjectType", traits: required }, state: { target: "Created" } },
    },
    DeletedObject: {
      type: "structure",
      members: {
        type: { target: "ObjectType", traits: required },
        state: { target: "Deleted", traits: required },
      },
    },
    Exports: union({ Worker: "Worker", Objects: "ObjectVariants" }),
    ObjectVariants: union({ Live: "LiveObject", Deleted: "DeletedObject" }),
    Other: {
      type: "structure",
      members: { label: { target: str, traits: { "smithy.api#jsonName": ".tag" } } },
    },
    Either: union({ A: "Alpha", B: "Beta" }),
    Sizes: union({ S: "First", L: "Second" }),
    Events: union({ S: "First", Other: "Other", L: "Second" }),
    Scalar: union({ Text: str, Number: int, List: "Texts", Flag: "smithy.api#Boolean" }),
    Numeric: union({ Precise: "smithy.api#Double", Count: int }),
    Known: union({ Small: "Small", Large: "Large" }),
    Flexible: union({ Text: str, Small: "Small" }),
    Dynamic: union({ Free: "smithy.api#Document", Text: str }),
    Properties: { type: "map", value: { target: "smithy.api#Document" } },
    Results: union({ Generic: "Properties", A: "Alpha", B: "Beta" }),
    Attribute: union({ S: str, N: str }),
  },
};

test("Discovers discriminators before the first enum is emitted", () => {
  expect(isDiscriminator(schema, "Small")).toBe(true);
  expect(isDiscriminator(schema, "Large")).toBe(true);
  expect(isDiscriminator(schema, "WorkerType")).toBe(true);
  expect(isDiscriminator(schema, "ObjectType")).toBe(true);
  expect(isDiscriminator(schema, "Created")).toBe(true);
  expect(isDiscriminator(schema, "Alpha")).toBe(false);
  expect(isDiscriminator({ ...schema, provider: "aws" }, "Small")).toBe(false);
  const graph = new Shapes(new Set());
  graph.resolve(schema, "Small");
  expect(graph.code()).not.toContain("Unknown(");
});

test("Rejects indistinguishable, missing, streaming and unproductive recursive unions", () => {
  const shapes = {
    ...schema.shapes,
    Cycle: union({ A: "CycleParent" }),
    CycleParent: union({ B: "Cycle" }),
    Events: { ...schema.shapes.Events, traits: { "smithy.api#streaming": {} } },
  };
  const generate = (id: string) => unionCode({ ...schema, shapes }, id, id, (s) => s);
  expect(() => generate("Attribute")).toThrow("indistinguishable union");
  expect(() => generate("Nothing")).toThrow("missing union");
  expect(() => generate("Cycle")).toThrow("unbounded recursive union");
  expect(() => generate("Events")).toThrow("streaming union");
});

test("AWS tag renames cannot collapse two wire alternatives", () => {
  const shape = union({ A: str, B: str });
  shape.members!.B.traits = { "smithy.api#jsonName": "A" };
  expect(() =>
    unionCode(
      { ...schema, provider: "aws", shapes: { Tagged: shape } },
      "Tagged",
      "Tagged",
      () => "str",
    ),
  ).toThrow("duplicate union tag");
});

const root = resolve(import.meta.dir, "../.cache");
const blood = resolve(process.env.BLOOD_BIN ?? join(root, "blood/blood"));
test.skipIf(!existsSync(blood))(
  "Native tagged and untagged Blood enums round-trip the provider's JSON wire representation",
  () => {
    mkdirSync(root, { recursive: true });
    const dir = mkdtempSync(join(root, "union-test-"));
    try {
      const graph = new Shapes(new Set());
      for (const [id, shape] of Object.entries(schema.shapes)) {
        if (shape.type !== "union") continue;
        graph.resolve(id === "Attribute" ? { ...schema, provider: "aws" } : schema, id);
      }
      expect(graph.documents).toEqual(new Set(["smithy.api#Document"]));
      writeFileSync(join(dir, "package.blood"), 'Package { name: "sdk" }\n');
      writeFileSync(
        join(dir, "types.blood"),
        `namespace sdk
${structRuntime}

${graph.code()}

test "nested structural union with primitive and array members" {
    let values = std.json.decode<Vec<ModelScalar>>(r#"[1, "two", ["x", "y"]]"#)?
    assert values[0] is .Number(_)
    assert values[1] is .Text(_)
    assert values[2] is .List(_)
    assert std.json.encode(values) == r#"[1,"two",["x","y"]]"#
    assert std.json.decode<ModelScalar>("true")? is .Flag(_)
    assert (try std.json.decode<ModelScalar>("null")) is .Err(_)
}

test "tagged payload keeps the original tag and rejects mismatches" {
    let obj = std.json.decode<ModelSizes>(r#"{".tag":"small","value":"abc"}"#)?
    assert obj is .S(_)
    assert std.json.encode(obj) == r#"{".tag":"small","value":"abc"}"#
    assert (try std.json.decode<ModelSizes>(r#"{".tag":"tiny","value":"abc"}"#)) is .Err(_)
    assert (try std.json.decode<ModelSizes>(r#"{".tag":"small",".tag":"large","value":"abc"}"#)) is .Err(_)
    assert (try std.json.decode<ModelSizes>(r#"{".tag":"large","value":42}"#)) is .Err(_)
    assert (try std.json.decode<ModelFirst>(r#"{".tag":"large","value":"abc"}"#)) is .Err(_)
}

test "explicit catch-all preserves a future discriminator" {
    let wire = r#"{".tag":"future"}"#
    let event = std.json.decode<ModelEvents>(wire)?
    assert event is .Other(_)
    assert std.json.encode(event) == wire
    assert (try std.json.decode<ModelEvents>(r#"{".tag":"large"}"#)) is .Err(_)
    assert (try std.json.decode<ModelEvents>("{}")) is .Err(_)
}

test "a nested union may refine a shared tag with an optional state" {
    assert std.json.decode<ModelExports>(r#"{"type":"worker"}"#)? is .Worker(_)
    let live = std.json.decode<ModelExports>(r#"{"type":"durable-object"}"#)?
    assert live is .Objects(.Live(_))
    assert std.json.encode(live) == r#"{"type":"durable-object"}"#
    let deleted = std.json.decode<ModelExports>(r#"{"type":"durable-object","state":"deleted"}"#)?
    assert deleted is .Objects(.Deleted(_))
    assert (try std.json.decode<ModelExports>(r#"{"type":"worker","state":"deleted"}"#)) is .Err(_)
    assert (try std.json.decode<ModelExports>(r#"{"type":"invalid"}"#)) is .Err(_)
}

test "structural ambiguity is an error" {
    let o = std.json.decode<ModelEither>(r#"{"beta":"abc"}"#)?
    assert o is .B(_)
    assert std.json.encode(o) == r#"{"beta":"abc"}"#
    assert (try std.json.decode<ModelEither>(r#"{"alpha":"xx","beta":"yy"}"#)) is .Err(_)
    assert (try std.json.decode<ModelEither>("{}")) is .Err(_)
}

test "external AWS tag identifies a shared scalar type" {
    let o = std.json.decode<ModelAttribute>(r#"{"N":"123"}"#)?
    assert o is .N(_)
    assert std.json.encode(o) == r#"{"N":"123"}"#
    assert (try std.json.decode<ModelAttribute>(r#"{"N":"123","S":"str"}"#)) is .Err(_)
    assert (try std.json.decode<ModelAttribute>(r#"{"Other":"123"}"#)) is .Err(_)
    assert (try std.json.decode<ModelAttribute>(r#"{"N":123}"#)) is .Err(_)
}

test "only an explicit Document arm can accept arbitrary values" {
    let v = std.json.decode<ModelDynamic>(r#""abc""#)?
    assert v is .Text(_)
    let other = std.json.decode<ModelDynamic>(r#"{"x":1}"#)?
    assert other is .Free(_)
    assert std.json.encode(other) == r#"{"x":1}"#
    assert std.json.decode<ModelResults>(r#"{"alpha":"yes"}"#)? is .A(_)
    assert std.json.decode<ModelResults>(r#"{"other":true}"#)? is .Generic(_)
    assert (try std.json.decode<ModelResults>(r#"{"alpha":"x","beta":"y"}"#)) is .Err(_)
}

test "more specific scalar variants win independent of schema order" {
    assert std.json.decode<ModelKnown>(r#""small""#)? is .Small(_)
    assert (try std.json.decode<ModelKnown>(r#""unknown""#)) is .Err(_)
    assert std.json.decode<ModelFlexible>(r#""small""#)? is .Small(_)
    assert std.json.decode<ModelFlexible>(r#""unknown""#)? is .Text(_)
    assert std.json.decode<ModelNumeric>("1")? is .Count(_)
    assert std.json.decode<ModelNumeric>("1.25")? is .Precise(_)
}
`,
      );
      fixtures(blood, dir, 8);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);

// These compile several megabytes of generated Blood per test. Run after
// extracting the pinned release with DISTILLED_REAL_MODELS=1.
const integration = test.skipIf(process.env.DISTILLED_REAL_MODELS !== "1");
integration(
  "real Dropbox event and nested Workers export unions decode and re-encode",
  async () => {
    const { load } = await import("../generator/generate.ts");
    const graph = new Shapes(new Set());
    const event = graph.resolve(
      load("dropbox", "team-log.stable"),
      "com.dropbox.team_log#TeamLogStoneGenEventDetails",
    );
    const config = graph.resolve(
      load("cloudflare", "workers.stable"),
      "com.cloudflare.workers#ExportConfigOutput",
    );
    const dir = mkdtempSync(join(root, "union-test-"));
    try {
      writeFileSync(join(dir, "package.blood"), 'Package { name: "sdk" }\n');
      writeFileSync(
        join(dir, "models.blood"),
        `namespace sdk
${structRuntime}
${graph.code()}

test "known and future Dropbox event tags" {
    let wire = r#"{".tag":"device_management_disabled_details"}"#
    let event = std.json.decode<${event}>(wire)?
    assert event is .TeamLogStoneGenEventDetailsDeviceManagementDisabledDetails(_)
    assert std.json.encode(event) == wire
    let updated = r#"{".tag":"future_event_details"}"#
    let other = std.json.decode<${event}>(updated)?
    assert other is .TeamLogStoneGenEventDetailsOther(_)
    assert std.json.encode(other) == updated
}

test "nested Cloudflare Workers export states" {
    assert std.json.decode<${config}>(r#"{"type":"worker"}"#)? is .WorkersWorkerExport(_)
    let tombstone = std.json.decode<${config}>(r#"{"type":"durable-object","state":"deleted"}"#)?
    assert tombstone is .WorkersDurableObjectExportVariants(.WorkersDurableObjectDeletedExport(_))
    let live = std.json.decode<${config}>(r#"{"type":"durable-object","storage":"sqlite"}"#)?
    assert live is .WorkersDurableObjectExportVariants(.WorkersDurableObjectExport(_))
}
`,
      );
      fixtures(blood, dir, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  180_000,
);

integration(
  "real PostHog createQuery builds the request from a typed HogQL variant",
  async () => {
    const { load, render, writePackage } = await import("../generator/generate.ts");
    const model = load("posthog", "query.stable");
    const dir = mkdtempSync(join(root, "union-test-"));
    try {
      writePackage(dir, render([{ model, pick: ["createQuery"] }]));
      writeFileSync(
        join(dir, "query_test.blood"),
        `namespace sdk

test "prepare PostHog HogQL request" {
    let query = ModelHogQlQuery { r#kind: .Some("HogQLQuery"), r#query: .Some("SELECT 1") }
    let req = prepare_create_query(CreateQueryRequest { r#project_id: "123", r#query: .Some(.HogQLQuery(move query)) })?
    assert req.path == "/api/projects/123/query/"
    assert req.body == r#"{"query":{"kind":"HogQLQuery","query":"SELECT 1"}}"#
}
`,
      );
      fixtures(blood, dir, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  240_000,
);
