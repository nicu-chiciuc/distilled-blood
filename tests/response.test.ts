import { expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Shapes } from "../generator/decode.ts";
import { render, writePackage } from "../generator/generate.ts";
import type { Member, Model, Operation } from "../generator/model.ts";
import { httpFiles, httpPackage } from "../generator/native-http.ts";
import { response } from "../generator/response.ts";
import { structRuntime } from "../generator/struct.ts";
import { cache } from "../generator/upstream.ts";
import { fixtures } from "./blood.ts";

const blood = resolve(process.env.BLOOD_BIN ?? join(cache, "blood/blood"));
const required = { "smithy.api#required": {} };
const token = { target: "smithy.api#String", traits: { "smithy.api#httpHeader": "X-Next-Token" } };
const wire = (name: string) => ({ "smithy.api#httpHeader": name });
const model: Model = {
  provider: "example",
  resource: "widgets",
  tier: "stable",
  operations: [],
  shapes: {
    Row: { type: "structure", members: { id: { target: "smithy.api#String", traits: required } } },
    Rows: { type: "list", member: { target: "Row" } },
    Metadata: { type: "map", value: { target: "smithy.api#String" } },
    Region: {
      type: "enum",
      members: {
        North: { target: "smithy.api#Unit", traits: { "smithy.api#enumValue": "north" } },
      },
    },
  },
};
function sample(name: string, members: Record<string, Member>): Model {
  const op: Operation = {
    name,
    id: "operation#" + name,
    output: name,
    kind: "OperationMethod",
    input: "Input",
    errors: [],
    method: "GET",
    uri: "/",
  };
  return {
    ...model,
    operations: [op],
    shapes: {
      ...model.shapes,
      Input: { type: "structure" },
      [name]: { type: "structure", members },
    },
  };
}

function generate(name: string, members: Record<string, Member>, shapes = new Shapes(new Set())) {
  const m = sample(name, members);
  return response(m, m.operations[0], shapes);
}

test("unsupported mixed, XML and binary bodies fail during generation", () => {
  expect(() =>
    generate("Mixed", {
      token,
      items: { target: "Rows", traits: { "smithy.api#httpPayload": {} } },
      other: { target: "Row" },
    }),
  ).toThrow("mixed response");
  expect(() =>
    generate("Xml", {
      token,
      items: { target: "Rows", traits: { "smithy.api#xmlName": "Items" } },
    }),
  ).toThrow("XML");
  expect(() =>
    generate("Download", {
      token,
      body: { target: "smithy.api#Blob" },
    }),
  ).toThrow("binary");
  expect(() =>
    generate("BadHeader", { token, info: { target: "Row", traits: wire("X-Info") } }),
  ).toThrow("complex response header");
});

test.skipIf(!existsSync(blood))(
  "Blood decodes JSON and response metadata from their own wire locations",
  () => {
    const graph = new Shapes(new Set());
    const mixed = generate(
      "Read",
      {
        apiId: {
          target: "smithy.api#String",
          traits: { ...required, "smithy.api#jsonName": "id" },
        },
        row: { target: "Row", traits: { "com.distilled.openapi#nullable": {} } },
        retryAfter: { target: "smithy.api#Integer", traits: wire("Retry-After") },
        enabled: { target: "smithy.api#Boolean", traits: wire("X-Enabled") },
        region: { target: "Region", traits: wire("X-Region") },
        status: {
          target: "smithy.api#Integer",
          traits: { ...required, "smithy.api#httpResponseCode": {} },
        },
        metadata: { target: "Metadata", traits: { "smithy.api#httpPrefixHeaders": "X-META-" } },
        detail: {
          target: "Row",
          traits: { ...wire("X-Detail"), "com.distilled.openapi#jsonHeader": {} },
        },
        token,
      },
      graph,
    );
    const only = generate(
      "Headers",
      {
        etag: { target: "smithy.api#String", traits: { ...required, ...wire("etag") } },
        charge: { target: "smithy.api#Double", traits: wire("x-charge") },
      },
      graph,
    );
    const rows = generate(
      "List",
      {
        items: { target: "Rows", traits: { ...required, "com.distilled.openapi#rawResponse": {} } },
        token,
      },
      graph,
    );
    const maybe = generate(
      "Maybe",
      { row: { target: "Row", traits: { "smithy.api#httpPayload": {} } }, token },
      graph,
    );
    const optional = generate("Optional", { row: { target: "Row" }, token }, graph);
    expect(graph.documents.size).toBe(0);
    const fixturesSource = String.raw`
test "body members and headers keep their typed positions" {
    let res = Response { status: 202, body: "{\"id\":\"one\",\"row\":null,\"token\":\"spoof\",\"status\":404}", headers: [
        Header { name: "retry-after", value: "007" },
        Header { name: "X-Enabled", value: "TrUe" },
        Header { name: "X-REGION", value: "north" },
        Header { name: "X-Detail", value: "{\"id\":\"header\"}" },
        Header { name: "X-Meta-COLOR", value: "red" },
        Header { name: "x-meTa-qty", value: "2" }
    ] }
    let result = ${mixed.expression}
    assert result.api_id == "one"
    assert result.row is .Some(.None)
    assert result.status == 202
    assert result.token is .None
    assert result.retry_after is .Some(7)
    assert result.enabled is .Some(true)
    assert result.region is .Some(.North)
    let .Some(meta) = result.metadata else { assert false; return }
    assert meta.len() == 2
    assert meta.get_cloned_str("color") == .Some("red")
    let .Some(detail) = result.detail else { assert false; return }
    assert detail.id == "header"
}

test "headers only, required fields, and empty payloads" {
    let res = Response { status: 204, body: "", headers: [
        Header { name: "ETag", value: "\"abc\"" },
        Header { name: "x-charge", value: "2.5" }
    ] }
    let value = HeadersResponse.decode(res, res.body)?
    assert value.etag == "\"abc\""
    let .Some(charge) = value.charge else { assert false; return }
    assert charge == 2.5
    let missing = Response { status: 200, body: "{\"etag\":\"body\"}" }
    assert (try HeadersResponse.decode(missing, missing.body)) is .Err(_)
    assert (try ReadResponse.decode(res, res.body)) is .Err(_)
    assert OptionalResponse.decode(res, res.body)?.row is .None
    assert MaybeResponse.decode(res, res.body)?.row is .None
}

test "bare arrays and object payloads keep headers outside the body" {
    let res = Response { status: 200, body: "[{\"id\":\"abc\"}]", headers: [
        Header { name: "x-next-token", value: "next" }
    ] }
    let list = ListResponse.decode(res, res.body)?
    assert list.items[0].id == "abc"
    assert list.token is .Some("next")
    let maybe = MaybeResponse.decode(res, "{\"id\":\"abc\"}")?
    let .Some(row) = maybe.row else { assert false; return }
    assert row.id == "abc"
    assert maybe.token is .Some("next")
}

test "typed header and body parsing rejects malformed or ambiguous values" {
    let wide = Response { status: 200, body: "{\"id\":\"ok\"}", headers: [Header { name: "Retry-After", value: "2147483648" }] }
    assert ReadResponse.decode(wide, wide.body)?.retry_after == .Some(2147483648)
    for bad in ["now", "9223372036854775808", "-9223372036854775809"] {
        let res = Response { status: 200, body: "{\"id\":\"ok\"}", headers: [Header { name: "Retry-After", value: bad.clone() }] }
        assert (try ReadResponse.decode(res, res.body)) is .Err(_)
    }
    let res = Response { status: 200, body: "" }
    for bad in ["{\"id\":3}", "{\"id\":\"a\",\"id\":\"b\"}", "{\"id\":\"a\"} 4"] {
        assert (try ReadResponse.decode(res, bad)) is .Err(_)
    }
}
`;
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "native-http-response-test-"));
    try {
      for (const file of httpFiles)
        copyFileSync(resolve(import.meta.dir, "../packages/core", file), join(dir, file));
      writeFileSync(join(dir, "package.blood"), httpPackage());
      writeFileSync(
        join(dir, "response.blood"),
        [
          "namespace sdk",
          structRuntime,
          graph.code(),
          mixed.code,
          only.code,
          rows.code,
          maybe.code,
          optional.code,
          fixturesSource,
        ].join("\n\n"),
      );
      fixtures(blood, dir, 4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120000,
);

test.skipIf(!existsSync(blood))(
  "bound operation preserves text and classifies missing headers as Decode",
  () => {
    const model = sample("getPolicyFile", {
      body: {
        target: "smithy.api#String",
        traits: { ...required, "com.distilled.openapi#rawResponse": {} },
      },
      etag: { target: "smithy.api#String", traits: { ...required, ...wire("ETag") } },
    });
    const result = render([{ model }]);
    expect(result.operations[0].fn).toBe("get_policy_file");
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "native-http-response-op-"));
    try {
      writePackage(dir, result);
      writeFileSync(
        join(dir, "fixture.blood"),
        String.raw`namespace sdk
priv layer Policy: Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        let body = std.text.from_utf8_lossy(data)
        WireResponse { status: 200, body: std.bytes.of_str("\"keep quotes\""), headers: [Header { name: "etag", value: "rev1" }] }
    }
}
test "read a text response with required header" {
    let client = Client { base_url: "https://example.org" }
    provide { Policy } {
        let result = get_policy_file(client, .{})?
        assert result.body == "\"keep quotes\""
        assert result.etag == "rev1"
    }
    provide { Fixture(200, "ok") } {
        assert (try get_policy_file(client, .{})) is .Err(.Decode)
    }
    provide { Fixture(409, "") } {
        assert (try get_policy_file(client, .{})) is .Err(.Http(409, _))
    }
}
`,
      );
      fixtures(blood, dir, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120000,
);
