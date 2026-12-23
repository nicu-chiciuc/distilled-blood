import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checks } from "../generator/errors.ts";
import { blood } from "../generator/generate.ts";
import { coreFiles } from "../generator/native-http.ts";
import { snake, type Model, type Operation } from "../generator/model.ts";
import { cache } from "../generator/upstream.ts";
import { fixtures } from "./blood.ts";

function compile(provider: string, name: string, matchers: Record<string, unknown[]>) {
  const op: Operation = {
    name,
    id: "fixture#" + name,
    method: "GET",
    uri: "/",
    input: "Input",
    output: "Output",
    kind: "OperationMethod",
    errors: Object.keys(matchers),
  };
  const model: Model = {
    provider,
    tier: "stable",
    resource: "service",
    operations: [op],
    shapes: {},
  };
  for (const [id, rules] of Object.entries(matchers)) {
    model.shapes[id] = {
      type: "structure",
      traits: { "smithy.api#httpError": 400, "fixture#errorMatchers": rules },
    };
  }
  const { error, lines, unmatched } = checks(model, op, name);
  return {
    unmatched,
    code: `${error}
priv fn ${snake(name)}(move res: Response) -> str fails { ${name}Error } {
    try {
${lines.join("\n")}
        ${provider === "tencentcloud" ? 'std.json.Cursor.new(payload).field("RequestId")?.as_str()?' : "std.json.decode<str>(payload)?"}
    } catch { std.json.Bad { .. } => fail .Decode, _ => ? }
}
`,
  };
}

const bucket = compile("cloudflare", "GetBucket", {
  NoSuchBucket: [{ code: 10006 }],
  InvalidRoute: [{ code: 7003 }],
  SpecificBucket: [{ code: 10006, message: { includes: "account" } }],
  MissingCode: [{ code: 0 }],
  DestinationUnauthorized: [
    { status: 400, message: { matches: "error validating destination:.*status=401" } },
  ],
});
const rest = compile("test", "ReadItem", {
  Missing: [{ status: 404 }],
  Redacted: [{ status: 404, body: { "/a~1b/0/~0": "hidden", "/visible": false } }],
  ConnectionLimit: [{ status: 429, message: { includes: "cost $1" } }],
  Invalid: [
    { status: 422, message: "bad" },
    { status: 409, body: { "/type": "invalid" } },
  ],
  Unsupported: [{ status: 400, message: { matches: "^a(b|c)" } }],
  PathNotFound: [{ status: 404, headers: { "x-ms-error-code": "PathNotFound" } }],
  NoTunnel: [{ status: 404, body: { "/message": { matches: "^tunnel .* not found$" } } }],
  MissingKey: [{ status: 422, message: { matches: "^missing key " } }],
});
const discord = compile("discord", "FetchInvite", {
  UnknownInvite: [{ status: 404, code: 10006 }],
});
const aws = compile("aws", "ReadAws", {
  "aws#InvalidEndpointException": [],
  "aws#ThrottlingException": [],
});
const tencent = compile("tencentcloud", "DescribeInstances", {});
const zero = compile("zerossl", "CreateCert", {
  WrongKey: [{ code: 101, message: "wrong_key" }],
});

test("unsupported constraints do not widen into a status-only error", () => {
  expect(bucket.unmatched).toEqual([]);
  expect(rest.unmatched).toEqual(["Unsupported: unsupported matcher"]);
  expect(rest.code).not.toContain("Unsupported");
  expect(rest.code).not.toContain("res.status == 400");
  expect(discord.unmatched).toEqual([]);
  expect(aws.unmatched).toEqual([]);
});

test("Google's release and development names select the same nested error message", () => {
  const rules = { TermsRejected: [{ status: 400, message: { includes: "terms" } }] };
  const dev = compile("google", "ReadRetail", rules);
  expect(dev.code).toContain('fault_text(details, ["/error/message"])');
  expect(compile("gcp", "ReadRetail", rules)).toEqual(dev);
});

const testSource = String.raw`namespace sdk

${bucket.code}
${rest.code}
${discord.code}
${aws.code}
${tencent.code}
${zero.code}

test "Cloudflare checks success and uses only the first error" {
    assert get_bucket(.{ status: 200, body: "{\"success\":true,\"result\":\"ok\"}" })? == "ok"
    assert (try get_bucket(.{ status: 200, body: "{\"success\":false,\"errors\":[{\"code\":10006}]}" })) is .Err(.NoSuchBucket)
    assert (try get_bucket(.{ status: 404, body: "{\"errors\":[{\"code\":10006,\"message\":\"wrong account\"}]}" })) is .Err(.SpecificBucket)
    assert (try get_bucket(.{ status: 404, body: "{\"error\":{\"code\":7003}}" })) is .Err(.InvalidRoute)
    assert (try get_bucket(.{ status: 418, body: "{\"errors\":[{\"code\":999999},{\"code\":10006}]}" })) is .Err(.Http(418, 999999))
    assert (try get_bucket(.{ status: 403, body: "{\"errors\":[{\"code\":9109}]}" })) is .Err(.Service(.Unauthorized, 403, 9109))
    assert (try get_bucket(.{ status: 200, body: "{}" })) is .Err(.Decode)
    assert (try get_bucket(.{ status: 400, body: "{\"errors\":[{\"message\":\"oops\"}]}" })) is .Err(.MissingCode)
    assert (try get_bucket(.{ status: 400, body: "{\"errors\":[]}" })) is .Err(.Service(.BadRequest, 400, 0))
}

test "body matches follow JSON pointers and require every constraint" {
    assert (try read_item(.{ status: 404, body: "{\"a/b\":[{\"~\":\"hidden\"}],\"visible\":false}" })) is .Err(.Redacted)
    assert (try read_item(.{ status: 404, body: "{\"a/b\":[{\"~\":\"hidden\"}]}" })) is .Err(.Missing)
    assert (try read_item(.{ status: 404, body: "{\"a/b\":[{\"~\":\"hidden\"}],\"visible\":\"false\"}" })) is .Err(.Missing)
    assert (try read_item(.{ status: 400, body: "{\"a/b\":[{\"~\":\"hidden\"}],\"visible\":false}" })) is .Err(.Http(400, 0))
}

test "simple expressions preserve anchors, line breaks and disjoint literal spans" {
    assert (try get_bucket(.{ status: 400, body: "{\"errors\":[{\"message\":\"error validating destination: request status=401\"}]}" })) is .Err(.DestinationUnauthorized)
    assert (try get_bucket(.{ status: 400, body: "{\"errors\":[{\"message\":\"error validating destination:\\nstatus=401\"}]}" })) is .Err(.MissingCode)
    assert (try read_item(.{ status: 404, body: "{\"message\":\"tunnel 123 not found\"}" })) is .Err(.NoTunnel)
    assert (try read_item(.{ status: 404, body: "{\"message\":\"a tunnel 123 not found\"}" })) is .Err(.Missing)
    assert (try read_item(.{ status: 404, body: "{\"message\":\"tunnel not found\"}" })) is .Err(.Missing)
    assert (try read_item(.{ status: 422, body: "{\"message\":\"missing key x\"}" })) is .Err(.MissingKey)
    assert fault_pattern(.Some("a\na-b"), "a", "b", true, false, false)
    assert !fault_pattern(.Some("a\u{2028}b"), "a", "b", true, false, false)
}

test "alternative rules, exact strings and substrings" {
    assert (try read_item(.{ status: 429, body: "{\"message\":\"will cost $$1\"}" })) is .Err(.ConnectionLimit)
    assert (try read_item(.{ status: 429, body: "not json" })) is .Err(.Service(.TooManyRequests, 429, 0))
    assert (try read_item(.{ status: 422, body: "{\"message\":\"bad\"}" })) is .Err(.Invalid)
    assert (try read_item(.{ status: 422, body: "{\"message\":\"badly\"}" })) is .Err(.Http(422, 0))
    assert (try read_item(.{ status: 409, body: "{\"type\":\"invalid\"}" })) is .Err(.Invalid)
    assert (try read_item(.{ status: 400, body: "{\"message\":\"abc\"}" })) is .Err(.Http(400, 0))
}

test "non-Cloudflare numeric codes are scoped by status" {
    assert (try fetch_invite(.{ status: 404, body: "{\"code\":10006}" })) is .Err(.UnknownInvite)
    assert (try fetch_invite(.{ status: 400, body: "{\"code\":10006}" })) is .Err(.Http(400, 10006))
    assert (try fetch_invite(.{ status: 404, body: "{\"code\":\"10006\"}" })) is .Err(.Http(404, 0))
}

test "headers are matched case-insensitively, with exact values" {
    let headers: Vec<Header> = [Header { name: "X-Ms-Error-Code", value: "PathNotFound" }]
    assert (try read_item(.{ status: 404, body: "", headers: headers.clone() })) is .Err(.PathNotFound)
    assert (try read_item(.{ status: 400, body: "", headers: move headers })) is .Err(.Http(400, 0))
    assert (try read_item(.{ status: 404, body: "", headers: [Header { name: "X-Ms-Error-Code", value: "pathnotfound" }] })) is .Err(.Missing)
}

test "AWS JSON prioritizes headers and understands short and fully qualified names" {
    assert (try read_aws(.{ status: 400, body: "{\"__type\":\"com.amazonaws.dynamodb#InvalidEndpointException\"}" })) is .Err(.InvalidEndpointException)
    assert (try read_aws(.{ status: 400, body: "{\"code\":\"Throttling\"}" })) is .Err(.ThrottlingException)
    let binary = as_text(WireResponse { status: 503, body: [255] })?
    assert (try read_aws(binary)) is .Err(.Service(.ServiceUnavailable, 503, 0))
    assert (try as_text(WireResponse { status: 200, body: [255] })) is .Err(.InvalidResponse)
    assert (try read_aws(.{ status: 503, body: "<html>unavailable</html>" })) is .Err(.Service(.ServiceUnavailable, 503, 0))
    assert (try read_aws(.{ status: 418, body: "proxy error" })) is .Err(.Http(418, 0))
    assert (try read_aws(.{ status: 200, body: "bad json" })) is .Err(.Decode)
    assert (try read_aws(.{ status: 400, body: "bad json", headers: [Header { name: "X-Amzn-Errortype", value: "Throttling" }] })) is .Err(.ThrottlingException)
    let h: Vec<Header> = [Header { name: "X-Amz-Errortype", value: "ThrottlingException" }, Header { name: "X-Amzn-Errortype", value: " team#InvalidEndpoint:extra, second" }]
    assert (try read_aws(.{ status: 400, body: "{\"__type\":\"ThrottlingException\"}", headers: move h })) is .Err(.InvalidEndpointException)
    assert (try read_aws(.{ status: 400, body: "{\"__type\":\"InvalidEndpointOops\"}" })) is .Err(.Http(400, 0))
}

test "Tencent unwraps the response and prioritizes errors over HTTP status" {
    assert describe_instances(.{ status: 200, body: "{\"Response\":{\"RequestId\":\"id\"}}" })? == "id"
    assert (try describe_instances(.{ status: 200, body: "{}" })) is .Err(.Decode)
    assert (try describe_instances(.{ status: 200, body: "{\"Response\":{\"Error\":{\"Code\":\"AuthFailure.SecretIdNotFound\"}}}" })) is .Err(.Tencent(.AuthFailure, 200))
    assert (try describe_instances(.{ status: 401, body: "{\"Response\":{\"Error\":{\"Code\":\"AuthFailureOther\"}}}" })) is .Err(.Tencent(.Unknown, 401))
    assert (try describe_instances(.{ status: 200, body: "{\"Response\":{\"Error\":{\"Code\":\"ServiceUnavailable\"}}}" })) is .Err(.Service(.ServiceUnavailable, 200, 0))
    assert (try describe_instances(.{ status: 503, body: "<html>" })) is .Err(.Service(.ServiceUnavailable, 503, 0))
}

test "ZeroSSL envelopes allow boolean or numeric failure flags" {
    assert (try create_cert(.{ status: 200, body: "{\"success\":false,\"error\":{\"code\":101,\"type\":\"wrong_key\"}}" })) is .Err(.WrongKey)
    assert (try create_cert(.{ status: 200, body: "{\"success\":0,\"error\":{\"code\":101,\"type\":\"wrong_key\"}}" })) is .Err(.WrongKey)
}
`;

test("compiled Blood selects typed operation failures without exposing response bodies", () => {
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "error-test-"));
  try {
    for (const file of [...coreFiles, "errors.blood"])
      copyFileSync(join(import.meta.dir, "..", "packages/core", file), join(dir, file));
    writeFileSync(join(dir, "package.blood"), 'Package { name: "sdk" }\n');
    writeFileSync(join(dir, "error_test.blood"), testSource);
    fixtures(blood, dir, 9);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);
