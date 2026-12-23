import { expect, test, setSystemTime } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Effect, Redacted } from "effect";
import { awsProtocol } from "../generator/aws.ts";
import { checkPackage } from "../generator/check.ts";
import { blood, load, render, writePackage } from "../generator/generate.ts";
import { fetchHttp, httpWorkspace } from "../generator/native-http.ts";
import { cache, revision } from "../generator/upstream.ts";
import { repository, releaseRoot, unpack } from "../generator/snapshot.ts";
import { fixtures } from "./blood.ts";

// Compare the model-driven choice with Distilled's actual generated protocol
// annotation independently of the handful of services exercised on the wire.
function checkProtocolChoices(aws: string) {
  const constructors = {
    "1.0": "AwsProtocolsAwsJson1_0",
    "1.1": "AwsProtocolsAwsJson1_1",
    query: "AwsProtocolsAwsQuery",
    ec2: "AwsProtocolsEc2Query",
    cbor: "SmithyProtocolsRpcv2Cbor",
    rest: "AwsProtocolsRestJson1",
    xml: "AwsProtocolsRestXml",
  };
  const seen = new Set<string>();
  const base = join(cache, "native", revision, "models", "aws");
  for (const file of readdirSync(base)) {
    if (!file.endsWith(".json")) continue;
    const model = load("aws", file.slice(0, -5));
    const service = Object.values(model.shapes).find((s) => s.type === "service");
    const traits = Object.keys(service?.traits ?? {});
    if (
      !["cloudfront", "route-53"].includes(model.resource) &&
      !traits.some((key) => /#(?:awsQuery|awsQueryCompatible|ec2Query|rpcv2Cbor)$/.test(key))
    )
      continue;
    const source = readFileSync(
      join(aws, model.tier === "stable" ? "services" : "unstable-services", model.resource + ".ts"),
      "utf8",
    );
    const actual = source.match(/const proto = .*?T\.(\w+)\(/)?.[1];
    if (!actual) throw Error("Missing upstream AWS protocol in " + file);
    for (const op of model.operations) {
      const chosen = awsProtocol(model, op).version;
      expect(constructors[chosen], op.id).toBe(actual);
      seen.add(chosen);
    }
    const skipped = render([{ model }]).operations.filter((o) => o.skipped || o.unmatched);
    expect(skipped, file).toEqual([]);
  }
  expect([...seen].sort()).toEqual(["1.0", "1.1", "cbor", "ec2", "query", "xml"]);
}

type Case = {
  module: string;
  protocol: "aws-query" | "ec2-query" | "aws-json" | "rpcv2-cbor" | "rest-xml";
  name: string;
  host: string;
  signing?: string;
  input: Record<string, unknown>;
  call: string;
  response: string | Record<string, unknown>;
  check: string;
};

const cases: Case[] = [
  {
    module: "cloudfront",
    protocol: "rest-xml",
    name: "createInvalidation",
    host: "cloudfront",
    signing: "cloudfront",
    input: {
      DistributionId: "D1",
      InvalidationBatch: { Paths: { Quantity: 2, Items: ["/a&b", "/c"] }, CallerReference: "test" },
    },
    call: 'create_invalidation(client, .{ distribution_id: "D1", invalidation_batch: .{ paths: .{ quantity: 2, items: .Some(["/a&b", "/c"]) }, caller_reference: "test" } })',
    response:
      '<Invalidation xmlns="http://cloudfront.amazonaws.com/doc/2020-05-31/"><Id>I1</Id><Status>InProgress</Status><CreateTime>2026-01-01T00:00:00Z</CreateTime><InvalidationBatch><Paths><Quantity>2</Quantity><Items><Path>/a&amp;b</Path><Path>/c</Path></Items></Paths><CallerReference>test</CallerReference></InvalidationBatch></Invalidation>',
    check:
      'let inv = result.invalidation ?? fail query_bad()\n        assert inv.id == "I1"\n        assert inv.invalidation_batch.paths.items == .Some(["/a&b", "/c"])\n        assert result.location == .Some("/example")',
  },
  {
    module: "route-53",
    protocol: "rest-xml",
    name: "createHostedZone",
    host: "route53",
    signing: "route53",
    input: { Name: "example.com", CallerReference: "test" },
    call: 'create_hosted_zone(client, .{ name: "example.com", caller_reference: "test" })',
    response:
      "<CreateHostedZoneResponse><HostedZone><Name>example.com</Name><Id>Z1</Id><CallerReference>test</CallerReference></HostedZone><ChangeInfo><Id>C1</Id><Status>PENDING</Status><SubmittedAt>2026-01-01T00:00:00Z</SubmittedAt></ChangeInfo></CreateHostedZoneResponse>",
    check:
      'assert result.location == "/example"\n        assert result.hosted_zone.id == "Z1"\n        assert result.change_info.id == "C1"',
  },
  {
    module: "iam",
    protocol: "aws-query",
    name: "listUsers",
    host: "iam",
    signing: "iam",
    input: { PathPrefix: "/a +!'()*~é/", MaxItems: 2 },
    call: `list_users(client, .{path_prefix: .Some("/a +!'()*~é/"), max_items: .Some(2)})`,
    response: `<?xml version="1.0"?><ListUsersResponse xmlns="urn:iam"><ListUsersResult>
      <Users><member><Path>/</Path><UserName>Joe &amp; <![CDATA[<Ann>]]></UserName>
      <Arn>arn</Arn><UserId>1</UserId><CreateDate>2020-01-01T01:00:00+01:00</CreateDate><Tags/></member></Users>
      <IsTruncated>false</IsTruncated><Marker>a&#43;b</Marker></ListUsersResult>
      <ResponseMetadata><RequestId>ignored</RequestId></ResponseMetadata></ListUsersResponse>`,
    check: `assert result.users.len() == 1
        assert result.users[0].user_name == "Joe & <Ann>"
        assert result.users[0].create_date.value.ns == 1577836800000000000
        assert result.users[0].tags is .Some(_)
        assert result.is_truncated == .Some(false)
        assert result.marker == .Some("a+b")`,
  },
  {
    module: "ec2",
    protocol: "ec2-query",
    name: "describeInstances",
    host: "ec2.us-east-1",
    signing: "ec2",
    input: {
      InstanceIds: [],
      DryRun: false,
      Filters: [{ Name: "tag:Name", Values: ["a b", "b+c"] }],
    },
    call: `describe_instances(client, .{instance_ids: .Some([]), dry_run: .Some(false), filters: .Some([.{name: .Some("tag:Name"), values: .Some(["a b","b+c"])}])})`,
    response: `<DescribeInstancesResponse><reservationSet><item><reservationId>r-1</reservationId>
      <instancesSet><item><instanceId>i-1</instanceId></item></instancesSet></item><item><reservationId>r-2</reservationId></item>
      </reservationSet><nextToken>next</nextToken></DescribeInstancesResponse>`,
    check: `assert result.next_token == .Some("next")
        let rows = result.reservations ?? fail query_bad()
        assert rows.len() == 2
        assert rows[1].reservation_id == .Some("r-2")
        let instances = rows[0].instances ?? fail query_bad()
        assert instances[0].instance_id == .Some("i-1")`,
  },
  {
    module: "sns",
    protocol: "aws-query",
    name: "publish",
    host: "sns.us-east-1",
    signing: "sns",
    input: {
      Message: "hi",
      MessageAttributes: { test: { DataType: "String", StringValue: "ok" } },
    },
    call: `publish(client, .{message: "hi", message_attributes: .Some(attributes)})`,
    response:
      "<PublishResponse><PublishResult><MessageId>id</MessageId></PublishResult></PublishResponse>",
    check: 'assert result.message_id == .Some("id")',
  },
  {
    module: "simpledb",
    protocol: "aws-query",
    name: "select",
    host: "sdb",
    input: { SelectExpression: "select * from x" },
    call: `r#select(client, .{select_expression:"select * from x"})`,
    response:
      "<SelectResponse><SelectResult><Item><Name>abc</Name><Attribute><Name>a</Name><Value>ok</Value></Attribute></Item><Item><Name>second</Name></Item></SelectResult></SelectResponse>",
    check: `let rows = result.items ?? fail query_bad()
        assert rows.len() == 2
        let attrs = rows[0].attributes ?? fail query_bad()
        assert attrs[0].value == "ok"`,
  },
  {
    module: "sts",
    protocol: "aws-query",
    name: "assumeRoleWithWebIdentity",
    host: "sts.us-east-1",
    input: { RoleArn: "r", WebIdentityToken: "t" },
    call: `assume_role_with_web_identity(client, .{role_arn:"r", web_identity_token:"t"})`,
    response:
      "<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult><Audience>audience</Audience></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>",
    check: 'assert result.audience == .Some("audience")',
  },
  {
    module: "cloudwatch",
    protocol: "aws-json",
    name: "listMetrics",
    host: "monitoring.us-east-1",
    signing: "monitoring",
    input: { MetricName: "count" },
    call: 'list_metrics(client, .{metric_name: .Some("count")})',
    response: '{"NextToken":"next"}',
    check: 'assert result.next_token == .Some("next")',
  },
  {
    module: "sqs",
    protocol: "aws-json",
    name: "listQueues",
    host: "sqs.us-east-1",
    signing: "sqs",
    input: { QueueNamePrefix: "q" },
    call: 'list_queues(client, .{queue_name_prefix:.Some("q")})',
    response: '{"QueueUrls":["url"]}',
    check: "assert result.queue_urls is .Some(_)",
  },
  {
    module: "servicediscovery",
    protocol: "aws-json",
    name: "discoverInstances",
    host: "data-servicediscovery.us-east-1",
    signing: "servicediscovery",
    input: { NamespaceName: "demo", ServiceName: "web" },
    call: 'discover_instances(client, .{namespace_name:"demo",service_name:"web"})',
    response: '{"Instances":[]}',
    check: "assert result.instances is .Some(_)",
  },
  {
    module: "workspaces",
    protocol: "aws-json",
    name: "describeWorkspaces",
    host: "workspaces.us-east-1",
    signing: "workspaces",
    input: { Limit: 4 },
    call: "describe_workspaces(client, .{limit:.Some(4)})",
    response: '{"NextToken":"ok"}',
    check: 'assert result.next_token == .Some("ok")',
  },
  {
    module: "eventbridgev2",
    protocol: "rpcv2-cbor",
    name: "listEventBuses",
    host: "events.us-east-1",
    signing: "events",
    input: { MaxResults: 3 },
    call: "list_event_buses(client, .{max_results:.Some(3)})",
    response: { EventBuses: [], NextToken: "next" },
    check: 'assert result.next_token == .Some("next")',
  },
  {
    module: "cloudwatchomni",
    protocol: "rpcv2-cbor",
    name: "listTelemetryFields",
    host: "cloudwatch.us-east-1",
    signing: "cloudwatch",
    input: { dataSetName: "logs", startTime: new Date(1500) },
    call: 'list_telemetry_fields(client, .{data_set_name:"logs",start_time:.Some(.{epoch_seconds:1.5})})',
    response: { fields: [{ name: "parent", children: [{ name: "child" }] }] },
    check:
      'let children = result.fields[0].children ?? fail cbor_bad()\n        assert children[0].value.view().name == "child"',
  },
  {
    module: "elb-proxy",
    protocol: "rpcv2-cbor",
    name: "getProxyConfigurationContents",
    host: "elasticloadbalancing.us-east-1",
    signing: "elasticloadbalancing",
    input: { proxyIdentifier: "abc", includeConfigFile: true },
    call: 'get_proxy_configuration_contents(client, .{proxy_identifier:"abc", include_config_file:.Some(true)})',
    response: { configurationFileContents: new Uint8Array([255, 0, 1]) },
    check:
      "let file = result.configuration_file_contents ?? fail cbor_bad()\n        assert file.bytes[0] == 255 && file.bytes[1] == 0",
  },
];

const awsClient = (host: string) =>
  `AwsClient { host: "${host}.amazonaws.com", signing_region: "us-east-1", access_key_id: "AKIDEXAMPLE", secret_access_key: "dummy-secret", session_token: "token+/=" }`;

test.skipIf(!process.env.DISTILLED_REAL_MODELS || !existsSync(blood))(
  "generated AWS Query, EC2 Query, REST-XML, JSON and CBOR clients match upstream offline",
  async () => {
    const tmp = mkdtempSync(join(cache, "aws-query-"));
    try {
      let root = join(releaseRoot, revision);
      if (existsSync(repository) || !existsSync(join(root, "packages/aws"))) {
        root = join(tmp, "upstream");
        await unpack(repository, revision, root, ["aws", "s3", "aws4signer", "core"]);
      }
      const aws = join(root, "packages/aws/src");
      checkProtocolChoices(aws);
      const { sign } = await import(join(root, "packages/aws4signer/src/index.ts"));
      const { encodeCborOrThrow } = await import(join(aws, "protocols/cbor.ts"));
      const { signV2 } = await import(join(aws, "sigv2.ts"));
      const dir = join(tmp, "sdk");
      const extraOperations: Record<string, string[]> = {
        cloudwatch: ["putMetricData"],
        cloudfront: ["associateAlias"],
        ec2: ["describeVpcPeeringConnections"],
      };
      const modules = cases.map((c) => ({
        model: load("aws", c.module + ".stable"),
        pick: [c.name, ...(extraOperations[c.module] ?? [])],
      }));
      const result = render(modules);
      expect(result.operations.every((o) => o.fn && !o.documents)).toBe(true);
      writePackage(dir, result);
      fetchHttp(dir, blood);
      const tests: string[] = [];
      for (const [i, c] of cases.entries()) {
        const sdk = await import(join(aws, "services", c.module + ".ts"));
        const protocol = await import(
          join(
            c.protocol === "rest-xml" ? join(root, "packages/s3/src") : aws,
            "protocols",
            c.protocol + ".ts",
          )
        );
        const serializer =
          protocol.restXmlProtocol ??
          protocol.rpcv2CborProtocol ??
          protocol.awsQueryProtocol ??
          protocol.ec2QueryProtocol ??
          (["sqs", "cloudwatch"].includes(c.module)
            ? protocol.awsJson1_0Protocol
            : protocol.awsJson1_1Protocol);
        const req: {
          method: string;
          path: string;
          body: string | Uint8Array;
          headers: Record<string, string>;
        } = await Effect.runPromise(serializer(sdk[c.name]).serialize(c.input));
        const endpoint = "https://" + c.host + ".amazonaws.com";
        const key = Redacted.make("dummy-secret"),
          token = Redacted.make("token+/=");
        let authorization = "",
          body = req.body;
        if (c.signing) {
          const signed: { headers: { authorization: string } } = await Effect.runPromise(
            sign({
              ...req,
              url: endpoint + req.path,
              accessKeyId: "AKIDEXAMPLE",
              secretAccessKey: key,
              sessionToken: token,
              service: c.signing,
              region: "us-east-1",
              datetime: "19700101T000000Z",
              allHeaders: true,
            }),
          );
          authorization = signed.headers.authorization;
        } else if (c.module === "simpledb") {
          // Bun resets its clock at time zero. SigV2 drops milliseconds.
          setSystemTime(new Date(1));
          try {
            const signed: { body: { body: Uint8Array } } = await Effect.runPromise(
              signV2(req, endpoint, req.path, {
                accessKeyId: Redacted.make("AKIDEXAMPLE"),
                secretAccessKey: key,
                sessionToken: token,
              }),
            );
            body = new TextDecoder().decode(signed.body.body);
          } finally {
            setSystemTime();
          }
        }
        const client =
          c.module === "sts"
            ? `AwsPublicClient { host: "${c.host}.amazonaws.com" }`
            : awsClient(c.host.replace(/^data-/, ""));
        const bytes = (value: Uint8Array) => "[" + value.join(", ") + "]";
        const expected = typeof body === "string" ? `std.bytes.of_str(r#"${body}"#)` : bytes(body);
        const reply =
          typeof c.response === "string"
            ? `std.bytes.of_str(r#"${c.response.replace(/\n\s*/g, "")}"#)`
            : bytes(encodeCborOrThrow(c.response));
        tests.push(`pub layer AwsCase${i}: Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        assert method == "${req.method}" && path == "${req.path}"
        assert client.base_url == "${endpoint}"
        let expected: Vec<u8> = ${expected}
        assert data == expected
        assert client.authorization == "${authorization}"
        return WireResponse { status: 200, body: ${reply}${c.protocol === "rest-xml" ? ', headers: [Header { name: "location", value: "/example" }]' : ""} }
    }
}

test "${c.module} ${c.name}" {
    let client = ${client}
    provide { AwsCase${i}, std.sys.Clock.Fixed } {
        ${c.module === "sns" ? 'let attributes: Map<str, ModelMessageAttributeValue> = Map.new()\n        attributes.insert("test", ModelMessageAttributeValue { data_type: "String", string_value: .Some("ok") })' : ""}
        let result = ${c.call}?
        ${c.check}
    }
}`);
      }
      writeFileSync(
        join(dir, "query_tests.blood"),
        `namespace sdk
${tests.join("\n\n")}

test "XML errors select the modeled variants, malformed successes fail decoding" {
    let client = ${awsClient("iam")}
    let cf = ${awsClient("cloudfront")}
    provide { Fixture(204, ""), std.sys.Clock.Fixed } {
        let _ = associate_alias(cf, .{ target_distribution_id: "id", alias: "example.org" })?
    }
    provide { Fixture(503, "gateway unavailable"), std.sys.Clock.Fixed } {
        assert (try associate_alias(cf, .{ target_distribution_id: "id", alias: "example.org" })) is .Err(.Service(.ServiceUnavailable, 503, 0))
    }
    provide { Fixture(503, "gateway unavailable"), std.sys.Clock.Fixed } {
        assert (try list_users(client, .{})) is .Err(.Service(.ServiceUnavailable, 503, 0))
    }
    provide { Fixture(500, "<ErrorResponse><Error><Code>ServiceFailure</Code></Error></ErrorResponse>"), std.sys.Clock.Fixed } {
        assert (try list_users(client, .{})) is .Err(.ServiceFailureException)
    }
    provide { Fixture(400, "<Response><Errors><Error><Code>InvalidInstanceID.NotFound</Code></Error></Errors></Response>"), std.sys.Clock.Fixed } {
        assert (try describe_instances(client, .{})) is .Err(.InvalidInstanceIdNotFound)
    }
    provide { Fixture(400, "<Response><Errors><Error><Code>InvalidVpcPeeringConnectionID.NotFound</Code></Error></Errors></Response>"), std.sys.Clock.Fixed } {
        assert (try describe_vpc_peering_connections(client, .{})) is .Err(.InvalidVpcPeeringConnectionIDNotFound)
    }
    provide { Fixture(400, "<Response><Errors><Error><Code>InvalidVpcPeeringConnectionId.NotFound</Code></Error></Errors></Response>"), std.sys.Clock.Fixed } {
        assert (try describe_vpc_peering_connections(client, .{})) is .Err(.InvalidVpcPeeringConnectionIdNotFound)
    }
    provide { Fixture(200, "<ListUsersResponse><ListUsersResult><Users/></ListUsersResult></ListUsersResponse>"), std.sys.Clock.Fixed } {
        let page = list_users(client, .{})?
        assert page.users.is_empty()
    }
    for bad in ["<ListUsersResponse/>", "<ListUsersResponse><ListUsersResult/></ListUsersResponse>", "<a></b>", "<a/><b/>", "<a>", "<!DOCTYPE a><a/>"] {
        provide { Fixture(200, bad.clone()), std.sys.Clock.Fixed } {
            assert (try list_users(client, .{})) is .Err(.Decode)
        }
    }
}

pub layer CborFailure(move status:u64, move data:Vec<u8>): Transport {
    fn exchange(client:Client, method:str, path:str, body:Vec<u8>) -> WireResponse fails { TransportError } {
        WireResponse { status, body: data.clone() }
    }
}
test "CBOR errors and malformed responses" {
    let client = ${awsClient("events.us-east-1")}
    provide { CborFailure(400, [${encodeCborOrThrow({ __type: "com.amazonaws.eventbridgev2#AccessDeniedException" }).join(",")}]), std.sys.Clock.Fixed } {
        assert (try list_event_buses(client, .{})) is .Err(.AccessDeniedException)
    }
    provide { CborFailure(503, [161]), std.sys.Clock.Fixed } {
        assert (try list_event_buses(client, .{})) is .Err(.Service(.ServiceUnavailable, 503, 0))
    }
    provide { CborFailure(200, [161]), std.sys.Clock.Fixed } {
        assert (try list_event_buses(client, .{})) is .Err(.Decode)
    }
}

pub layer GzipFixture: Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        validate_wire(client, method, path, !data.is_empty())?
        assert client.authorization.contains("content-encoding;")
        let raw = try { std.compress.gzip.decompress(data, 20000)? } catch { _ => fail .InvalidRequest }
        assert std.text.from_utf8_lossy(raw).contains(std.text.repeat("x", 10240))
        return WireResponse { status: 200, body: std.bytes.of_str("{}") }
    }
}
test "compress CloudWatch before signing" {
    provide { Fixture(200, "{}"), std.sys.Clock.Fixed } {
        let header = Header { name: "Content-Encoding", value: "gzip" }
        let client = Client { base_url: "https://example.org", headers: [header] }
        assert (try send_bytes(client, "POST", "/", [1], [])) is .Err(.InvalidRequest)
        let _ = put_metric_data(${awsClient("monitoring.us-east-1")}, .{r#namespace: "small"})?
    }
    provide { GzipFixture, std.sys.Clock.Fixed } {
        let _ = put_metric_data(${awsClient("monitoring.us-east-1")}, .{r#namespace: std.text.repeat("x", 10240)})?
    }
}
`,
      );
      fixtures(blood, dir, cases.length + 3);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  180000,
);

test.skipIf(!process.env.DISTILLED_REAL_MODELS || !existsSync(blood))(
  "a mixed SDK builds with first-party HTTP, XML and CBOR in an independent Blood app",
  async () => {
    const tmp = mkdtempSync(join(cache, "aws-app-"));
    try {
      const example = join(import.meta.dir, "../examples");
      cpSync(join(example, "blood-http"), tmp, { recursive: true });
      const cwd = join(tmp, "app"),
        sdk = join(tmp, "sdk");
      copyFileSync(join(example, "aws.blood"), join(cwd, "main.blood"));
      const result = render(
        ["iam", "cloudwatch", "eventbridgev2"].map((service, i) => ({
          model: load("aws", service + ".stable"),
          pick: [["listUsers"], ["listMetrics", "putMetricData"], ["listEventBuses"]][i],
        })),
      );
      writePackage(sdk, result, "sdk", "workspace");
      const verdict = await checkPackage(sdk, blood, true);
      expect(verdict.checked, verdict.error).toBe(true);
      writeFileSync(join(tmp, "package.lock"), httpWorkspace(result.runtime).lock);
      fetchHttp(cwd, blood);
      const client = join(tmp, "client");
      execFileSync(blood, ["build", "-o", client], { cwd, stdio: "inherit" });
      if (process.platform === "darwin")
        expect(execFileSync("otool", ["-L", client], { encoding: "utf8" })).not.toContain(
          "libcurl",
        );
      execFileSync(client, [], { cwd, env: { PATH: "/nonexistent" } });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  },
  180000,
);
