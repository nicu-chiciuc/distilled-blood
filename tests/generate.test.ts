import { test, expect } from "bun:test";
import { render } from "../src/generate.ts";
import { type Model, type Operation, type Member } from "../src/model.ts";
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
test("optional custom headers are reported and required ones fail closed", () => {
  const header = { "smithy.api#httpHeader": "X-Optional" };
  const m = model({ key: { target: "smithy.api#String", traits: header } });
  expect(render([{ model: m }]).operations[0].omitted).toEqual(["key"]);
  Object.assign(header, { "smithy.api#required": {} });
  expect(render([{ model: m }]).operations[0].skipped).toContain("required custom binding");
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
  expect(result.source).toContain('replace("%2F", "/")');
  expect(result.source).not.toContain("add_member(");
  expect(result.operations[0].fallbacks?.length).toBe(1);
});
