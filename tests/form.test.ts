import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bracketQuery, formBody } from "../generator/form.ts";
import { blood, render, writePackage } from "../generator/generate.ts";
import type { Model, Operation } from "../generator/model.ts";
import { cache } from "../generator/upstream.ts";
import { fixtures } from "./blood.ts";

const op: Operation = {
  id: "Submit",
  name: "submit",
  method: "POST",
  uri: "/submit",
  input: "Input",
  output: "Output",
  errors: [],
  kind: "OperationMethod",
};
const model: Model = {
  provider: "example",
  resource: "widgets",
  tier: "stable",
  operations: [op],
  shapes: {
    Submit: {
      type: "operation",
      traits: { "smithy.api#http": { contentType: "form-urlencoded" } },
    },
    Input: {
      type: "structure",
      members: {
        stages: { target: "Stages", traits: { "smithy.api#httpQuery": "stage" } },
        filter: {
          target: "Details",
          traits: { "smithy.api#httpQuery": "filter", "com.distilled.openapi#deepObject": {} },
        },
        payload: { target: "Details", traits: { "smithy.api#required": {} } },
      },
    },
    Stages: {
      type: "list",
      member: { target: "Stage", traits: { "com.distilled.openapi#nullable": {} } },
    },
    Stage: {
      type: "enum",
      members: { Live: { target: "smithy.api#Unit", traits: { "smithy.api#enumValue": "live" } } },
    },
    Details: {
      type: "structure",
      members: {
        label: { target: "smithy.api#String", traits: { "smithy.api#jsonName": "display_name" } },
      },
    },
    Output: { type: "structure", members: {} },
  },
};

test("explicit form media controls bodies, while query style is independent", () => {
  const stripe = { ...model, provider: "stripe" };
  expect(formBody(model, op)).toBe(true);
  expect(formBody(stripe, { ...op, method: "GET" })).toBe(false);
  expect(formBody(stripe, { ...op, id: "V2" })).toBe(false);
  expect(formBody(stripe, { ...op, method: "DELETE" })).toBe(true);
  const { filter, stages } = model.shapes.Input.members!;
  expect(bracketQuery(model, filter)).toBe(true);
  expect(bracketQuery(model, stages)).toBe(false);
  expect(bracketQuery(stripe, stages)).toBe(true);
  for (const name of ["commaDelimited", "queryParams"]) {
    expect(
      bracketQuery(stripe, { ...stages, traits: { ["com.distilled.openapi#" + name]: {} } }),
    ).toBe(false);
  }
});

const body = {
  shipping: { city: "Montréal ~ + *", blank: "", nested: { test: true } },
  line_items: [null, { quantity: 2, taxes: ["a&b", "c=d"] }, false],
  "k / ?": "x\ny",
  empty: [],
  clear: null,
  matrix: [[true, "one", null], []],
};
const pairs = new URLSearchParams([
  ["shipping[city]", "Montréal ~ + *"],
  ["shipping[blank]", ""],
  ["shipping[nested][test]", "true"],
  ["line_items[1][quantity]", "2"],
  ["line_items[1][taxes][0]", "a&b"],
  ["line_items[1][taxes][1]", "c=d"],
  ["line_items[2]", "false"],
  ["k / ?", "x\ny"],
  ["matrix[0]", "true,one,"],
  ["matrix[1]", ""],
]);
const literal = (value: unknown) => JSON.stringify(JSON.stringify(value));

test.skipIf(!existsSync(blood))(
  "generated Blood matches URLSearchParams and Distilled query conventions",
  () => {
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "form-test-"));
    try {
      writePackage(dir, render([{ model, pick: [op.name] }]));
      writeFileSync(
        join(dir, "form_test.blood"),
        `namespace sdk

test "generated calls retain nullable enum arrays, aliases, and media" {
    let req = prepare_submit(.{
        stages: .Some([.Some(.Live), .None, .Some(.Live)]),
        filter: .Some(.{ label: .Some("A&B") }),
        payload: .{ label: .Some("a b") },
    })?
    assert req.path == "/submit?stage=live&stage=null&stage=live&filter%5Bdisplay_name%5D=A%26B"
    assert req.body == "payload%5Bdisplay_name%5D=a+b"
    assert req.headers.len() == 1
    assert req.headers[0].name == "Content-Type"
    assert req.headers[0].value == "application/x-www-form-urlencoded"
}

test "form bodies preserve indexes, null gaps and URLSearchParams escapes" {
    assert form_body(${literal(body)})? == "${pairs.toString()}"
    assert form_body("{}")? == ""
}

test "brackets skip nulls without losing the original index" {
    let path = "/list"
    form_query(mut path, "empty", "null")?
    form_query(mut path, "expand", ${literal(["first", null, "second"])})?
    form_query(mut path, "created", ${literal({ gte: 100, lt: 200 })})?
    assert path == "/list?expand%5B0%5D=first&expand%5B2%5D=second&created%5Bgte%5D=100&created%5Blt%5D=200"
}

test "dotted fields repeat array keys and spread only the outer queryParams object" {
    let path = "/list?first=1"
    dotted_query(mut path, "filter", ${literal({ q: [{ id: 1 }, { id: 2 }], nested: [["a"], "b", null] })})?
    dotted_query(mut path, "", ${literal({ skip: null, city: "a b", nested: { enabled: false } })})?
    assert path == "/list?first=1&filter.q.id=1&filter.q.id=2&filter.nested=a&filter.nested=b&filter.nested=null&city=a+b&nested.enabled=false"
}

test "numeric formatting agrees with String(number) at exponent boundaries" {
    let numbers: Vec<f64> = [2.0, -0.0, -0.000001, 0.0000001, 100000000000000000000.0, 1000000000000000000000.0]
    let path = "/numbers"
    dotted_query(mut path, "n", std.json.encode(numbers))?
    assert path == "/numbers?n=2&n=0&n=-0.000001&n=1e-7&n=100000000000000000000&n=1e%2B21"
}

test "invalid source fails without a partial request" {
    let path = "/x"
    assert (try form_body("null")) is .Err(.InvalidRequest)
    assert (try form_body("{} trailing")) is .Err(.InvalidRequest)
    assert (try form_query(mut path, "q", "[1,")) is .Err(.InvalidRequest)
    assert (try dotted_query(mut path, "", "[]")) is .Err(.InvalidRequest)
    assert path == "/x"
}
`,
      );
      fixtures(blood, dir, 6);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60000,
);
