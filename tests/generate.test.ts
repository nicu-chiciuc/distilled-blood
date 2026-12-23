import { test, expect } from "bun:test";
import { render, parts } from "../generator/generate.ts";
import { type Model, type Operation, type Member } from "../generator/model.ts";
function model(members: Record<string, Member>, overrides: Partial<Operation> = {}): Model {
  return {
    provider: "example",
    resource: "widgets",
    tier: "stable",
    shapes: {
      Input: { type: "structure", members },
      Output: { type: "structure", members: { ok: { target: "smithy.api#Boolean" } } },
    },
    operations: [
      {
        name: "listWidgets",
        id: "ListWidgets",
        method: "GET",
        uri: "/widgets",
        input: "Input",
        output: "Output",
        kind: "OperationMethod",
        errors: [],
        ...overrides,
      },
    ],
  };
}
const label = { target: "smithy.api#String", traits: { "smithy.api#httpLabel": {} } };
test("distinct query and path bindings keep wire spelling and encode values", () => {
  const m = model(
    {
      owner: label,
      displayName: {
        target: "smithy.api#String",
        traits: { "smithy.api#httpQuery": "$displayName" },
      },
    },
    { uri: "/widgets/{owner}" },
  );
  const result = render([{ model: m }]);
  expect(result.source).toContain('path.replace("{owner}", escape(input.r#owner))');
  expect(result.source).toContain('r"$displayName"');
  expect(result.source).toContain("input.r#display_name is .Some");
  expect(render([{ model: m }])).toEqual(result);
});
test("unbound path parameters cannot silently create a client", () => {
  const m = model({}, { uri: "/widgets/{owner}" });
  expect(render([{ model: m }]).operations[0].skipped).toBe("missing path label");
  expect(() => render([{ model: m, pick: ["listWidgets"] }])).toThrow("missing path label");
});
test("runtime symbols cannot shadow operations and filters cannot drop typos", () => {
  const m = model({}, { name: "send" });
  expect(render([{ model: m }]).operations[0].fn).toBe("widgets_send");
  expect(() => render([{ model: m, pick: ["sen"] }])).toThrow("Missing operation");
});
test("optional and required headers travel over the same native transport", () => {
  const header = { "smithy.api#httpHeader": "X-Optional" };
  const m = model({ key: { target: "smithy.api#String", traits: header } });
  expect(render([{ model: m }]).source).toContain(
    'if input.r#key is .Some(v) { headers.push(Header { name: "X-Optional"',
  );
  Object.assign(header, { "smithy.api#required": {} });
  expect(render([{ model: m }]).source).toContain(
    'headers.push(Header { name: "X-Optional", value: input.r#key.clone()',
  );
});
test("streaming and signed RPC routes cannot turn into anonymous JSON requests", () => {
  for (const m of [
    model({}, { kind: "StreamingOperationMethod" }),
    { ...model({}), provider: "aws" },
    { ...model({}), provider: "tencentcloud" },
  ]) {
    const out = render([{ model: m }]);
    expect(out.operations[0].skipped).toBeTruthy();
    expect(out.source).not.toContain("send(client");
  }
});
test("Google reserved expansion and body payload preserve their wire roles", () => {
  const m = model(
    {
      name: label,
      body: { target: "smithy.api#Document", traits: { "smithy.api#httpPayload": {} } },
    },
    { method: "POST", uri: "v1/{+name}:update" },
  );
  m.provider = "google";
  const result = render([{ model: m }]);
  expect(result.source).toContain('"/v1/{+name}:update"');
  expect(result.source).toContain("google_resource(input.r#name)?");
  expect(result.source).toContain('append_query_param(mut path, "alt", "json")');
  expect(result.source).not.toContain("add_member(");
  expect(result.operations[0].documents).toEqual(["smithy.api#Document"]);
});

test("Google client helpers preserve the service base, respect explicit alt and omit unknown origins", () => {
  const m = model({
    alt: { target: "smithy.api#String", traits: { "smithy.api#httpQuery": "alt" } },
  });
  m.provider = "gcp";
  m.metadata = { baseUrl: "https://storage.googleapis.com/storage/v1/" };
  const { source } = render([{ model: m }]);
  expect(source).toContain("pub fn google_widgets(token: str) -> Client");
  expect(source).toContain('base_url: "https://storage.googleapis.com/storage/v1"');
  expect(source).toContain(
    'if input.r#alt is .None { append_query_param(mut path, "alt", "json") }',
  );
  m.metadata.baseUrl = "https://storage.googleapis.com.invalid/v1/";
  expect(render([{ model: m }]).source).not.toContain("pub fn google_widgets(");
});

test("large packages split between operations without losing nested model fields", () => {
  const m = model({});
  const first = m.operations[0];
  m.operations = [first, { ...first, name: "getWidget" }, { ...first, name: "deleteWidget" }];
  const split = parts(m, undefined, 1);
  expect(split.flatMap((p) => p.operations.map((o) => o.name))).toEqual(
    m.operations.map((o) => o.name),
  );
  for (const p of split) {
    expect(p.operations).toHaveLength(1);
    expect(p.source).toContain("r#ok: Option<bool>");
  }
});

test("long operation identifiers remain distinct and preserve their public SDK names", () => {
  const name = "fetch" + "PackageVersion".repeat(12);
  const m = model({}, { name: name + "A" });
  m.operations.push({ ...m.operations[0], name: name + "B" });
  const result = render([{ model: m }]);
  expect(result.operations.map((o) => o.name)).toEqual([name + "A", name + "B"]);
  const funcs = result.operations.map((o) => o.fn!);
  expect(new Set(funcs).size).toBe(2);
  for (const fn of funcs) expect(("prepare_" + fn).length).toBeLessThanOrEqual(128);
});

test("known model failures roll back the operation without weakening a neighbor", () => {
  const m = model({});
  m.shapes.Unknown = { type: "structure", members: { owner: { target: "NotInModel" } } };
  m.operations.unshift({ ...m.operations[0], name: "invalid", output: "Unknown" });
  const r = render([{ model: m }]);
  expect(r.operations[0].skipped).toContain("NotInModel");
  expect(r.operations[1].fn).toBe("list_widgets");
  expect(r.source).not.toContain("struct ModelUnknown");
  expect(r.source).not.toContain("std.json.Value");
});

test("Azure continuation and version binding preserve endpoint ownership", () => {
  const m = model(
    { nextLink: { target: "smithy.api#String" } },
    { pagination: { inputToken: "nextLink" } },
  );
  m.provider = "azure";
  m.shapes.ListWidgets = {
    type: "operation",
    traits: { "smithy.api#http": { apiVersion: "2026-01-01" } },
  };
  const r = render([{ model: m }]);
  expect(r.source).toContain('append_query_param(mut path, "api-version", "2026-01-01")');
  expect(r.source).toContain('page_request(client, link, "2026-01-01")');
  expect(r.source).not.toContain('add_member(mut body, "nextLink"');
});
