import { expect, test } from "bun:test";
import { declarations, plan } from "../generator/next/contract.ts";
import { render } from "../generator/next/emit.ts";
import type { Model, Operation } from "../generator/model.ts";

const op: Operation = {
  name: "listWidgets",
  id: "widgets#List",
  input: "widgets#Input",
  output: "widgets#Output",
  method: "GET",
  uri: "/widgets",
  kind: "PaginatedOperationMethod",
  errors: [],
  pagination: {
    mode: "page",
    inputToken: "page",
    outputToken: "resultInfo.page",
    items: "result",
    pageSize: "perPage",
  },
};
const source = `// café
export const listWidgets = API.makePaginated(()=>({
  protocol: CloudflarePaginatedProtocol, retry: Retry.Retry, telemetry: TELEMETRY,
  serviceErrors:CloudflareServiceErrors, errors:[], input: In, output: Out, span:"ListWidgets",
  pagination:${JSON.stringify(op.pagination)} as const
}),cloudflarePaginate) as any;`;
const model: Model = {
  provider: "cloudflare",
  resource: "widgets",
  tier: "stable",
  operations: [op],
  shapes: {
    [op.id]: {
      type: "operation",
      traits: { "smithy.api#http": { method: "GET", uri: "/widgets" } },
    },
    [op.input]: {
      type: "structure",
      members: Object.fromEntries(
        ["page", "per_page"].map((key) => [
          key,
          { target: "smithy.api#Double", traits: { "smithy.api#httpQuery": key } },
        ]),
      ),
    },
    [op.output]: {
      type: "structure",
      members: {
        result: {
          target: "widgets#Items",
          traits: { "com.cloudflare.protocols#envelopePayload": {} },
        },
      },
    },
    "widgets#Items": { type: "list", member: { target: "smithy.api#String" } },
  },
};
const build = (s = source, m = model) => render(m, s, [op.name], "cloudflare.widgets");
test("a new operation gets typed traversal without a name-specific handler", () => {
  const result = build();
  expect(result.source).toContain("pub fn list_widgets_items");
  expect(result.plans[0].pagination?.item).toBe("smithy.api#String");
  expect(result.source).toContain("page: Option<u64>");
  expect(result.source).not.toContain("pub service Transport");
});
test("disagreeing pagination or new behavior must stop generation", () => {
  expect(() => build(source.replace("resultInfo.page", "resultInfo.next"))).toThrow(
    "pagination differs",
  );
  for (const [from, to] of [
    ["cloudflarePaginate", "anotherStrategy"],
    ["CloudflarePaginatedProtocol", "CloudflarePublicProtocol"],
    ["Retry.Retry", "NewRetry"],
    ["errors:[]", "errors:[],other:NewFeature"],
  ])
    expect(() => build(source.replace(from, to))).toThrow("unimplemented operation configuration");
});
test("explicit no-auth must never become a bearer request", () => {
  const m = structuredClone(model);
  m.shapes[op.id].traits!["smithy.api#auth"] = [];
  expect(() => build(source, m)).toThrow("public operation");
});
test("ambiguous locations, unbound path variables and unknown traits fail closed", () => {
  const m = structuredClone(model);
  const traits = m.shapes[op.input].members!.page.traits!;
  traits["smithy.api#httpHeader"] = "Page";
  expect(() => build(source, m)).toThrow("ambiguous binding");
  delete traits["smithy.api#httpHeader"];
  traits["test#dangerous"] = {};
  expect(() => build(source, m)).toThrow("unimplemented input trait");
  const uri = "/widgets/{id}";
  m.shapes[op.id].traits!["smithy.api#http"] = { method: "GET", uri };
  delete traits["test#dangerous"];
  expect(() => plan(m, { ...op, uri }, declarations(source)(op))).toThrow("unbound labels");
});
test("a sensitive request cannot be sent as display-redacted JSON", () => {
  const m = structuredClone(model);
  m.shapes[op.input].members!.page.traits!["smithy.api#sensitive"] = {};
  expect(() => build(source, m)).toThrow("unsupported sensitive field");
});
