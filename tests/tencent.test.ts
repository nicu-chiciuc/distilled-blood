import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Clock, Effect, Layer, Redacted } from "effect";
import * as Http from "effect/http/HttpClient";
import * as Res from "effect/http/HttpClientResponse";
import { blood, load, render, writePackage } from "../generator/generate.ts";
import { type Model, type Operation, Unsupported } from "../generator/model.ts";
import { releaseRoot } from "../generator/snapshot.ts";
import { tencent } from "../generator/tencent.ts";
import { cache, revision } from "../generator/upstream.ts";
import { fixtures } from "./blood.ts";

const action = { service: "cvm", action: "DescribeInstances", version: "2017-03-12" };
const cii = { service: "cii", action: "DescribeQualityScore", version: "2021-04-08" };
const zones = { ...action, action: "DescribeZones" };
const trait = "com.tencentcloud#action";
const region = { target: "smithy.api#String", traits: { "smithy.api#httpHeader": "X-TC-Region" } };

// Small equivalent inputs for a clean checkout without the extracted models.
function model(resource = "cvm"): Model {
  const operations = (
    resource === "cii" ? ["DescribeQualityScore"] : ["DescribeInstances", "DescribeZones"]
  ).map((id): Operation => ({
    id,
    name: id[0].toLowerCase() + id.slice(1),
    input: id + "Request",
    output: id + "Response",
    method: "POST",
    uri: "/",
    kind: "OperationMethod",
    errors: [],
  }));
  const required = { "smithy.api#required": {} };
  return {
    provider: "tencentcloud",
    resource,
    tier: "stable",
    operations,
    shapes: {
      DescribeInstances: { type: "operation", traits: { [trait]: action } },
      DescribeZones: {
        type: "operation",
        traits: { [trait]: zones },
      },
      DescribeQualityScore: { type: "operation", traits: { [trait]: cii } },
      DescribeQualityScoreRequest: {
        type: "structure",
        members: { File: { target: "smithy.api#Blob", traits: required }, region },
      },
      DescribeQualityScoreResponse: {
        type: "structure",
        members: { RequestId: { target: "smithy.api#String" } },
      },
      DescribeInstancesRequest: {
        type: "structure",
        members: {
          Filters: { target: "FilterList" },
          Limit: { target: "smithy.api#Long" },
          region,
        },
      },
      DescribeInstancesResponse: {
        type: "structure",
        members: { RequestId: { target: "smithy.api#String" } },
      },
      FilterList: { type: "list", member: { target: "Filter" } },
      Filter: {
        type: "structure",
        members: {
          Name: { target: "smithy.api#String", traits: required },
          Values: { target: "StringList", traits: required },
        },
      },
      StringList: { type: "list", member: { target: "smithy.api#String" } },
      DescribeZonesRequest: { type: "structure", members: { region } },
      DescribeZonesResponse: {
        type: "structure",
        members: { RequestId: { target: "smithy.api#String" } },
      },
    },
  };
}

test("TC3 uses the action trait and rejects unsupported routing and header changes", () => {
  const m = model();
  const op = m.operations[0];
  expect(tencent(m, op)).toEqual(action);
  expect(() => tencent(m, { ...op, uri: "/v2" })).toThrow(Unsupported);
  for (const bad of [
    undefined,
    { ...action, service: "evil/host" },
    { ...action, action: "List\nX" },
    { ...action, version: 1 },
  ]) {
    m.shapes[op.id].traits = { [trait]: bad };
    expect(() => tencent(m, op)).toThrow(Unsupported);
  }
  m.shapes[op.id].traits = { [trait]: action };
  m.shapes[op.input].members!.region = { ...region, traits: { "smithy.api#httpHeader": "Host" } };
  expect(() => tencent(m, op)).toThrow(Unsupported);
});

// Captured from the pinned TencentCloudProtocol, deliberately with dummy credentials.
// Verify against the upstream SDK again whenever its snapshot is available.
const src = join(releaseRoot, revision, "packages/tencentcloud/src");
const filters = [{ Name: "instance-name", Values: ["café", "vm-2"] }];
const payload = JSON.stringify({ Filters: filters, Limit: 2 });
const vectors = [
  {
    ...action,
    body: payload,
    operation: "describeInstances",
    ms: 0,
    input: { Filters: filters, Limit: 2, region: "ap-shanghai" },
    signature: "4319544b96860f7a77143d0c4ffcb620bedb0e07da13cb0d5316c8ffea598765",
  },
  {
    ...zones,
    body: "{}",
    operation: "describeZones",
    ms: 0,
    input: {},
    signature: "56f4d0e40b52fdc2c3d555c24e102e54fb5fe5ac4636ba571a00abf59dd2636d",
  },
  {
    ...zones,
    body: "{}",
    operation: "describeZones",
    ms: 1786240984987,
    input: {},
    signature: "eb4f0a21f8a9570a06ed01ddd154fe4b599e199774623bd9a21039c735373dcf",
  },
  {
    ...cii,
    body: '{"File":"AQL+/w=="}',
    operation: "describeQualityScore",
    ms: 0,
    input: { File: "AQL+/w==" },
    signature: "70ccca672621d2b1a3aedff22e5f5901cf7404800f8e3ec6de0d46acf43d2f70",
  },
];
function auth(index: number) {
  const v = vectors[index];
  return (
    "TC3-HMAC-SHA256 Credential=AKIDEXAMPLE/" +
    new Date(v.ms).toISOString().slice(0, 10) +
    "/" +
    v.service +
    "/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=" +
    v.signature
  );
}

test.skipIf(!existsSync(join(src, "services/cvm.ts")))(
  "TC3 fixtures match the pinned Distilled protocol over a mock HTTP client",
  async () => {
    const credentials = await import(join(src, "credentials.ts"));
    for (const [index, v] of vectors.entries()) {
      const service = await import(join(src, "services", v.service + ".ts"));
      const session = index === 0;
      const creds = credentials.credentials({
        secretId: "AKIDEXAMPLE",
        secretKey: Redacted.make("dummy-secret"),
        region: "ap-guangzhou",
        sessionToken: session ? Redacted.make("dummy+/token=") : undefined,
      });
      const sent: unknown[] = [];
      const mock = Http.make((req, url) => {
        if (req.body._tag !== "Uint8Array") return Effect.die("Expected a JSON body");
        sent.push({
          method: req.method,
          url: url.href,
          headers: { ...req.headers },
          body: new TextDecoder().decode(req.body.body),
        });
        return Effect.succeed(
          Res.fromWeb(req, Response.json({ Response: { RequestId: "req-ok" } })),
        );
      });
      const deps = Layer.provideMerge(creds, Layer.succeed(Http.HttpClient, mock));
      const effect = Effect.scoped(
        Effect.provide(service[v.operation](v.input), deps),
      ) as Effect.Effect<unknown, unknown>;
      const clock = {
        ...Effect.runSync(Clock.Clock),
        currentTimeMillis: Effect.succeed(v.ms),
        currentTimeMillisUnsafe: () => v.ms,
      };
      await Effect.runPromise(Effect.provideService(effect, Clock.Clock, clock));
      const body = v.body;
      expect(sent).toEqual([
        {
          method: "POST",
          url: "https://" + v.service + ".tencentcloudapi.com/",
          body,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "content-length": String(Buffer.byteLength(body)),
            "x-tc-region": session ? "ap-shanghai" : "ap-guangzhou",
            "x-tc-action": v.action,
            "x-tc-version": v.version,
            "x-tc-timestamp": String(Math.floor(v.ms / 1000)),
            authorization: auth(index),
            ...(session ? { "x-tc-token": "dummy+/token=" } : {}),
          },
        },
      ]);
    }
  },
);

test.skipIf(!existsSync(blood))(
  "generated Blood clients sign nested and empty TC3 requests and decode Tencent envelopes",
  () => {
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "tencent-test-"));
    try {
      const base = [join(cache, "native", revision, "models"), join(cache, "models")].find((p) =>
        existsSync(join(p, "tencentcloud/cvm.stable.json")),
      );
      const service = (name: string) =>
        base && existsSync(join(base, "tencentcloud", name + ".stable.json"))
          ? load("tencentcloud", name + ".stable", base)
          : model(name);
      writePackage(
        dir,
        render([
          { model: service("cvm"), pick: ["describeInstances", "describeZones"] },
          { model: service("cii"), pick: ["describeQualityScore"] },
        ]),
      );
      writeFileSync(
        join(dir, "tencent_test.blood"),
        `namespace sdk

pub layer TencentFixture: Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        let body = std.text.from_utf8_lossy(data)
        validate_request(client, method, path, body)?
        assert method == "POST" && path == "/"
        assert client.headers[0].name == "Content-Type" && client.headers[0].value == "application/json; charset=utf-8"
        assert client.headers[1].name == "X-TC-Action"
        assert client.headers[2].name == "X-TC-Version"
        assert client.headers[3].name == "X-TC-Timestamp" && client.headers[3].value == "0"
        assert client.headers[4].name == "X-TC-Region"
        if client.headers[1].value == "DescribeQualityScore" {
            assert client.base_url == "https://cii.tencentcloudapi.com"
            assert client.headers.len() == 5
            assert client.headers[2].value == "2021-04-08"
            assert client.headers[4].value == "ap-guangzhou"
            assert body == r#"${vectors[3].body}"#
            assert client.authorization == "${auth(3)}"
            return WireResponse { status: 200, body: std.bytes.of_str(r#"{"Response":{"RequestId":"req-ok"}}"#) }
        }
        assert client.base_url == "https://cvm.tencentcloudapi.com"
        assert client.headers[2].value == "2017-03-12"
        if client.headers[1].value == "DescribeInstances" {
            assert client.headers.len() == 6
            assert client.headers[4].value == "ap-shanghai"
            assert client.headers[5].name == "X-TC-Token" && client.headers[5].value == "dummy+/token="
            assert body == r#"${payload}"#
            assert client.authorization == "${auth(0)}"
        } else {
            assert client.headers[1].value == "DescribeZones"
            assert client.headers.len() == 5
            assert client.headers[4].value == "ap-guangzhou"
            assert body == "{}"
            assert client.authorization == "${auth(1)}"
        }
        WireResponse { status: 200, body: std.bytes.of_str(r#"{"Response":{"RequestId":"req-ok"}}"#) }
    }
}

test "TC3 nested filters and per-request region" {
    let client = TencentClient { secret_id: "AKIDEXAMPLE", secret_key: "dummy-secret", default_region: "ap-guangzhou", session_token: "dummy+/token=" }
    provide { TencentFixture, std.sys.Clock.Fixed } {
        let result = describe_instances(client, .{ filters: .Some([ModelFilter { name: "instance-name", values: ["café", "vm-2"] }]),
            limit: .Some(2), r#region: .Some("ap-shanghai") })?
        assert result.request_id is .Some(_)
    }
}

test "TC3 empty object and default region" {
    let client = TencentClient { secret_id: "AKIDEXAMPLE", secret_key: "dummy-secret", default_region: "ap-guangzhou" }
    provide { TencentFixture, std.sys.Clock.Fixed } {
        let result = describe_zones(client, .{})?
        assert result.request_id is .Some(_)
    }
    provide { Fixture(200, r#"{"Response":{"Error":{"Code":"AuthFailure.SecretIdNotFound","Message":"dummy"}}}"#), std.sys.Clock.Fixed } {
        assert (try describe_zones(client, .{})) is .Err(.Tencent(.AuthFailure, 200))
    }
}

test "TC3 preserves base64 file text on the wire" {
    let client = TencentClient { secret_id: "AKIDEXAMPLE", secret_key: "dummy-secret", default_region: "ap-guangzhou" }
    provide { TencentFixture, std.sys.Clock.Fixed } {
        let result = describe_quality_score(client, .{ file: "AQL+/w==" })?
        assert result.request_id is .Some(_)
    }
}

test "TC3 floors UTC seconds and omits region for a non-regional call" {
    let client = TencentClient { secret_id: "AKIDEXAMPLE", secret_key: "dummy-secret" }
    let now = std.time.parse_rfc3339("2026-08-09T02:03:04.987Z")?
    let request = tencent_signed(client, "cvm", "DescribeZones", "2017-03-12", "{}", [], now)?
    assert request.headers.len() == 4 && request.headers[3].value == "1786240984"
    assert request.authorization == "${auth(2)}"
}

test "TC3 rejects service and header overrides before transport" {
    let client = TencentClient { secret_id: "AKIDEXAMPLE", secret_key: "dummy-secret" }
    let now = std.time.Timestamp { ns: 0 }
    assert (try tencent_signed(client, "cvm.other/", "A", "2017-03-12", "{}", [], now)) is .Err(.InvalidRequest)
    let extra: Vec<Header> = [Header { name: "Host", value: "other" }]
    assert (try tencent_signed(client, "cvm", "A", "2017-03-12", "{}", extra, now)) is .Err(.InvalidRequest)
}
`,
      );
      fixtures(blood, dir, 5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120000,
);
