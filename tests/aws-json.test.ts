import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { awsProtocol } from "../generator/aws.ts";
import { type Model, type Operation, Unsupported } from "../generator/model.ts";
import { load, render, writePackage } from "../generator/generate.ts";
import { cache, revision } from "../generator/upstream.ts";
import { fixtures } from "./blood.ts";

const list: Operation = {
  name: "listTables",
  id: "com.amazonaws.dynamodb#ListTables",
  input: "com.amazonaws.dynamodb#ListTablesInput",
  output: "com.amazonaws.dynamodb#ListTablesOutput",
  kind: "PaginatedOperationMethod",
  method: "POST",
  uri: "/",
  errors: ["com.amazonaws.dynamodb#InvalidEndpointException"],
};
const service = "com.amazonaws.dynamodb#DynamoDB_20120810";
function model(): Model {
  return {
    provider: "aws",
    resource: "dynamodb",
    tier: "stable",
    operations: [list],
    shapes: {
      [service]: {
        type: "service",
        traits: { "aws.protocols#awsJson1_0": {}, "aws.auth#sigv4": { name: "dynamodb" } },
      },
      [list.id]: {
        type: "operation",
        traits: { "aws.api#clientDiscoveredEndpoint": { required: false } },
      },
      [list.input]: {
        type: "structure",
        members: {
          ExclusiveStartTableName: { target: "smithy.api#String" },
          Limit: { target: "smithy.api#Integer" },
        },
      },
      [list.output]: { type: "structure", members: { TableNames: { target: "Strings" } } },
      Strings: { type: "list", member: { target: "smithy.api#String" } },
    },
  };
}

test("AWS JSON keeps the service shape name separate from the signing name", () => {
  expect(awsProtocol(model(), list)).toEqual({
    service: "dynamodb",
    target: "DynamoDB_20120810.ListTables",
    version: "1.0",
  });
});

test("AWS selects modeled JSON when the service also advertises RPCv2 CBOR", () => {
  const m = model();
  m.shapes[service].traits!["smithy.protocols#rpcv2Cbor"] = {};
  expect(awsProtocol(m, list).version).toBe("1.0");
});

test("unsupported AWS protocols, auth and endpoint overrides fail before rendering", () => {
  for (const traits of [
    { "aws.protocols#restJson1": {}, "aws.auth#sigv4": { name: "a" } },
    { "aws.protocols#awsJson1_1": {} },
    {
      "aws.auth#sigv4": { name: "a" },
      "aws.protocols#restXml": {},
    },
  ]) {
    const m = model();
    m.shapes[service].traits = traits;
    expect(() => awsProtocol(m, list)).toThrow(Unsupported);
  }
  for (const traits of [
    { "smithy.api#optionalAuth": {} },
    { "smithy.api#auth": ["smithy.api#httpBasicAuth"] },
    { "smithy.api#endpoint": { hostPrefix: "{AccountId}." } },
    { "aws.api#clientDiscoveredEndpoint": { required: true } },
    { "smithy.api#requestCompression": { encodings: ["unknown"] } },
  ]) {
    const m = model();
    m.shapes[list.id].traits = traits;
    expect(() => awsProtocol(m, list)).toThrow(Unsupported);
  }
});

test("a nested unsupported wire trait blocks the operation, including recursive graphs", () => {
  for (const traits of [
    { "smithy.api#streaming": {} },
    { "smithy.api#timestampFormat": "http-date" },
  ]) {
    const m = model();
    m.shapes[list.output].members = { tree: { target: "Nodes" } };
    m.shapes.Nodes = { type: "list", member: { target: "Node" } };
    m.shapes.Node = {
      type: "structure",
      members: { children: { target: "Nodes" }, leaf: { target: "Leaf", traits } },
    };
    expect(() => awsProtocol(m, list)).toThrow(Unsupported);
  }
});

test("timestamps use AWS epoch seconds unless a member or its target specifies date-time", () => {
  const m = model();
  const traits = { "smithy.api#timestampFormat": "date-time" };
  m.shapes.DateTime = { type: "timestamp", traits };
  m.shapes[list.output].members = {
    Created: { target: "smithy.api#Timestamp" },
    Updated: { target: "smithy.api#Timestamp", traits },
    Expires: { target: "DateTime" },
  };
  const { source } = render([{ model: m, pick: [list.name] }]);
  expect(source).toContain("r#created: Option<AwsTimestamp>");
  expect(source).toContain("r#updated: Option<JsonDateTime>");
  expect(source).toContain("r#expires: Option<JsonDateTime>");
});

test("an unhandled timestamp override rejects the entire operation", () => {
  const member = {
    target: "smithy.api#Timestamp",
    traits: { "smithy.api#timestampFormat": "date-time" },
  };
  for (const nested of [
    { type: "list", member },
    { type: "map", value: member },
    { type: "union", members: { At: member } },
  ]) {
    const m = model();
    m.shapes[list.output].members = { Nested: { target: "Nested" } };
    m.shapes.Nested = nested;
    expect(() => awsProtocol(m, list)).toThrow("timestamp member override");
  }
});

// Run the same tests before extraction with minimal versions of the two
// Smithy contracts. When available, exercise the entire real operation graphs.
function fixtureModels() {
  for (const base of [join(cache, "native", revision, "models"), join(cache, "models")]) {
    if (["dynamodb", "kms"].every((k) => existsSync(join(base, "aws", k + ".stable.json")))) {
      return [load("aws", "dynamodb.stable", base), load("aws", "kms.stable", base)];
    }
  }
  const kms = "com.amazonaws.kms#";
  const op = {
    ...list,
    name: "encrypt",
    id: kms + "Encrypt",
    input: kms + "EncryptRequest",
    output: kms + "EncryptResponse",
    kind: "OperationMethod",
    errors: [],
  };
  const required = { "smithy.api#required": {} };
  const key: Model = {
    provider: "aws",
    resource: "kms",
    tier: "stable",
    operations: [op],
    shapes: {
      [kms + "TrentService"]: {
        type: "service",
        traits: { "aws.protocols#awsJson1_1": {}, "aws.auth#sigv4": { name: "kms" } },
      },
      [op.id]: { type: "operation" },
      [op.input]: {
        type: "structure",
        members: {
          KeyId: { target: "smithy.api#String", traits: required },
          Plaintext: { target: "smithy.api#Blob", traits: required },
        },
      },
      [op.output]: {
        type: "structure",
        members: { CiphertextBlob: { target: "smithy.api#Blob" } },
      },
    },
  };
  return [model(), key];
}

// Reference vectors were produced offline by Distilled ebc61927 using
// awsJson1_0Protocol/1_1Protocol.serialize followed by aws4signer.sign with
// allHeaders:true, so Content-Type is bound to the signature as well.
const blood = resolve(process.env.BLOOD_BIN ?? join(cache, "blood/blood"));
test.skipIf(!existsSync(blood))(
  "Blood matches Distilled AWS JSON requests with long-lived and session credentials",
  () => {
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "aws-json-test-"));
    try {
      const [dynamo, kms] = fixtureModels();
      writePackage(
        dir,
        render([
          { model: dynamo, pick: ["listTables"] },
          { model: kms, pick: ["encrypt"] },
        ]),
      );
      writeFileSync(
        join(dir, "aws_test.blood"),
        `namespace sdk

pub layer DynamoFixture: Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        let body = std.text.from_utf8_lossy(data)
        validate_request(client, method, path, body)?
        assert method == "POST"
        assert path == "/"
        assert body == r#"{"ExclusiveStartTableName":"books","Limit":2}"#
        assert client.base_url == "https://dynamodb.us-east-1.amazonaws.com"
        assert client.headers.len() == 3
        assert client.headers[0].name == "Content-Type"
        assert client.headers[0].value == "application/x-amz-json-1.0"
        assert client.headers[1].name == "X-Amz-Date"
        assert client.headers[1].value == "19700101T000000Z"
        assert client.headers[2].name == "X-Amz-Target"
        assert client.headers[2].value == "DynamoDB_20120810.ListTables"
        assert client.authorization == "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/19700101/us-east-1/dynamodb/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=cd1500b3e59ef061a999a710fc44c2b3610b85e3bfb4d34c8869e9b674238270"
        WireResponse { status: 200, body: std.bytes.of_str(r#"{"TableNames":["books"]}"#) }
    }
}

test "DynamoDB ListTables on AWS JSON 1.0" {
    let client = AwsClient { host: "dynamodb.us-east-1.amazonaws.com", signing_region: "us-east-1",
        access_key_id: "AKIDEXAMPLE", secret_access_key: "dummy-secret" }
    provide { DynamoFixture, std.sys.Clock.Fixed } {
        let response = list_tables(client, .{exclusive_start_table_name: .Some("books"), limit: .Some(2)})?
        let .Some(tables) = response.table_names else {
            assert false
            return
        }
        assert tables[0] == "books"
    }
    provide { Fixture(400, r#"{"__type":"com.amazonaws.dynamodb#InvalidEndpointException"}"#), std.sys.Clock.Fixed } {
        assert (try list_tables(client, .{})) is .Err(.InvalidEndpointException)
    }
}

pub layer KmsFixture: Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        let body = std.text.from_utf8_lossy(data)
        validate_request(client, method, path, body)?
        assert method == "POST" && path == "/"
        assert body == r#"{"KeyId":"example-key","Plaintext":"AQL+/w=="}"#
        assert client.headers[0].value == "application/x-amz-json-1.1"
        assert client.headers[2].value == "TrentService.Encrypt"
        assert client.headers[3].name == "X-Amz-Security-Token"
        assert client.headers[3].value == "mock+/token="
        assert client.authorization == "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/19700101/us-east-1/kms/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target, Signature=835e8234699472fb168041bc4130fd7a7b77e819a9404828a2ca9427e497f27b"
        WireResponse { status: 200, body: std.bytes.of_str(r#"{"CiphertextBlob":"AQL+/w=="}"#) }
    }
}

test "KMS Encrypt on AWS JSON 1.1 signs the session token and base64 body" {
    let client = AwsClient { host: "kms.us-east-1.amazonaws.com", signing_region: "us-east-1",
        access_key_id: "AKIDEXAMPLE", secret_access_key: "dummy-secret", session_token: "mock+/token=" }
    provide { KmsFixture, std.sys.Clock.Fixed } {
        let response = encrypt(client, .{ key_id: "example-key", plaintext: AwsBlob { bytes: [1, 2, 254, 255] } })?
        let .Some(ciphertext) = response.ciphertext_blob else {
            assert false
            return
        }
        assert ciphertext.bytes[3] == 255
    }
    let now = std.time.parse_rfc3339("2026-04-01T14:05:06.478Z")?
    let http = aws_json_signed(client, "kms", "TrentService.Encrypt", "1.1", "{}", now)?
    assert http.headers[1].value == "20260401T140506Z"
}

test "decode non-text blobs and subsecond timestamps" {
    let blob = std.json.decode<AwsBlob>(r#""AQL+/w==""#)?
    assert blob.bytes.len() == 4 && blob.bytes[3] == 255
    assert (try std.json.decode<AwsBlob>(r#""QQ?=""#)) is .Err(_)
    let timestamp = std.json.decode<AwsTimestamp>("12345.678")?
    assert timestamp.epoch_seconds == 12345.678
    assert std.json.encode(timestamp) == "12345.678"
}

test "RFC 3339 timestamps remain distinct from numeric epochs" {
    let value = std.json.decode<JsonDateTime>(r#""2024-02-29T12:34:56.123+02:00""#)?
    assert std.json.encode(value) == r#""2024-02-29T10:34:56.123Z""#
    assert (try std.json.decode<JsonDateTime>(r#""2023-02-29T00:00:00Z""#)) is .Err(_)
    assert (try std.json.decode<JsonDateTime>(r#""2023-02-28T00:00:00""#)) is .Err(_)
    assert (try std.json.decode<JsonDateTime>("120.3")) is .Err(_)
}

test "reject an invalid host or token before transport" {
    let now = std.time.parse_rfc3339("2026-04-01T14:05:06Z")?
    for host in ["other.example", "dynamodb.amazonaws.com/route", "x@other.amazonaws.com", "x..amazonaws.com"] {
        let client = AwsClient { host: host.clone(), signing_region: "us-east-1",
            access_key_id: "AKIDEXAMPLE", secret_access_key: "dummy-secret" }
        assert (try aws_json_signed(client, "kms", "TrentService.Encrypt", "1.1", "{}", now)) is .Err(.InvalidRequest)
    }
    let client = AwsClient { host: "kms.us-east-1.amazonaws.com", signing_region: "us-east-1",
        access_key_id: "AKIDEXAMPLE", secret_access_key: "dummy-secret", session_token: "mock\\r\\ntoken" }
    assert (try aws_json_signed(client, "kms", "TrentService.Encrypt", "1.1", "{}", now)) is .Err(.InvalidRequest)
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
