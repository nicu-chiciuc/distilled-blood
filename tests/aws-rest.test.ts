import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect, Redacted } from "effect";
import { blood, load, render, writePackage } from "../generator/generate.ts";
import { cache, revision } from "../generator/upstream.ts";
import { repository, releaseRoot, unpack } from "../generator/snapshot.ts";
import { fixtures } from "./blood.ts";

const cases = [
  ["listFunctions", { MasterRegion: "us-west-2", Marker: "+ /=~", MaxItems: 3 }],
  [
    "getFunction",
    { FunctionName: "arn:aws:lambda:us-east-1:123:function:worker", Qualifier: "v+ x" },
  ],
  ["createAlias", { FunctionName: "worker", Name: "latest", FunctionVersion: "2" }],
  ["invoke", { FunctionName: "worker", Payload: new Uint8Array([0, 255, 128, 10]) }],
  ["deleteFunction", { FunctionName: "worker", Qualifier: "stable" }],
] as const;

type Request = {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body?: string | Uint8Array;
};

test.skipIf(!process.env.DISTILLED_REAL_MODELS || !existsSync(blood))(
  "Blood matches Distilled's Lambda REST-JSON serializer and SigV4 signer offline",
  async () => {
    const tmp = mkdtempSync(join(cache, "rest-json-"));
    try {
      let root = join(releaseRoot, revision);
      if (existsSync(repository) || !existsSync(join(root, "packages/aws"))) {
        root = join(tmp, "upstream");
        await unpack(repository, revision, root, ["aws", "s3", "aws4signer", "core"]);
      }
      const { restJson1Protocol } = await import(
        join(root, "packages/aws/src/protocols/rest-json.ts")
      );
      const sdk = await import(join(root, "packages/aws/src/services/lambda.ts"));
      const { sign } = await import(join(root, "packages/aws4signer/src/index.ts"));
      const model = load("aws", "lambda.stable");
      expect(render([{ model, pick: ["listFunctions"] }]).source).toContain("aws_rest_send");
      expect(() => render([{ model, pick: ["invokeWithResponseStream"] }])).toThrow(/stream/);
      const dir = join(tmp, "sdk");
      writePackage(dir, render([{ model, pick: cases.map((c) => c[0]) }]));
      const checks: string[] = [];
      for (const [name, input] of cases) {
        const req: Request = await Effect.runPromise(restJson1Protocol(sdk[name]).serialize(input));
        const query = Object.entries(req.query)
          .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v))
          .join("&");
        const path = req.path + (query ? "?" + query : "");
        const signed: { headers: { authorization: string } } = await Effect.runPromise(
          sign({
            ...req,
            url: "https://lambda.us-east-1.amazonaws.com" + path,
            accessKeyId: "AKIDEXAMPLE",
            secretAccessKey: Redacted.make("dummy-secret"),
            sessionToken: Redacted.make("token+/="),
            service: "lambda",
            region: "us-east-1",
            datetime: "19700101T000000Z",
            allHeaders: true,
          }),
        );
        checks.push(`        if method == "${req.method}" && path == "${path}" {
            ${req.body instanceof Uint8Array ? `assert data == [${[...req.body].join(", ")}]` : `assert std.text.from_utf8_lossy(data) == r#"${req.body ?? ""}"#`}
            assert client.authorization == "${signed.headers.authorization}"
            ${name === "invoke" ? 'return WireResponse { status: 200, body: [0, 254, 127], headers: [Header { name: "x-amz-executed-version", value: "test" }] }' : `return WireResponse { status: ${name === "deleteFunction" ? 204 : 200}, body: std.bytes.of_str(r#"${name === "deleteFunction" ? "" : '{"NextMarker":"ok","AliasArn":"ok"}'}"#) }`}
        }`);
      }
      writeFileSync(
        join(dir, "rest_tests.blood"),
        `namespace sdk
pub layer LambdaFixture: Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        assert client.base_url == "https://lambda.us-east-1.amazonaws.com"
${checks.join("\n")}
        fail .InvalidRequest
    }
}

test "REST requests use the modeled verb, path labels, query, headers and JSON body" {
    let client = AwsClient { host: "lambda.us-east-1.amazonaws.com", signing_region: "us-east-1",
        access_key_id: "AKIDEXAMPLE", secret_access_key: "dummy-secret", session_token: "token+/=" }
    provide { LambdaFixture, std.sys.Clock.Fixed } {
        let page = list_functions(client, .{ master_region: .Some("us-west-2"), marker: .Some("+ /=~"), max_items: .Some(3) })?
        assert page.next_marker == .Some("ok")
        let found = get_function(client, .{ function_name: "arn:aws:lambda:us-east-1:123:function:worker", qualifier: .Some("v+ x") })?
        assert found.configuration is .None
        let alias = create_alias(client, .{ function_name: "worker", name: "latest", function_version: "2" })?
        assert alias.alias_arn == .Some("ok")
        let response = invoke(client, .{ function_name: "worker", payload: .Some([0, 255, 128, 10]) })?
        assert response.payload == .Some([0, 254, 127])
        assert response.executed_version == .Some("test")
        let deleted = delete_function(client, .{ function_name: "worker", qualifier: .Some("stable") })?
        assert deleted.status_code == .Some(204)
    }
    provide { Fixture(404, r#"{"__type":"ResourceNotFoundException"}"#), std.sys.Clock.Fixed } {
        assert (try get_function(client, .{ function_name: "missing" })) is .Err(.ResourceNotFoundException)
    }
}

test "sort the encoded key then value, retaining repeated keys and blank values" {
    assert aws_query("a0=x&a=z&a=b&empty=&a=%2B")? == "a=%2B&a=b&a=z&a0=x&empty="
}`,
      );
      fixtures(blood, dir, 2);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  180000,
);
