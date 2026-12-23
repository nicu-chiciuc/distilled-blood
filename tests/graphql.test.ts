import { fixtures } from "./blood.ts";
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { httpPackage } from "../generator/native-http.ts";
import { readEndpoint, readSchema, renderGraphql, writeGraphql } from "../generator/graphql.ts";
import { cache } from "../generator/upstream.ts";

const blood = resolve(process.env.BLOOD_BIN ?? join(cache, "blood/blood"));

// The same statement shapes that Distilled's generateGraphQLClient emits.
const client = `
import { errorSpec, objectField, root, rootConnection, rootLeaf, scalarField, type Query, type TypeMeta } from "@distilled.cloud/core/graphql";
export class Missing extends Base("Missing") {}
const MissingSpec: ErrorSpec<Missing> = errorSpec(Missing, "Missing", [{ code: "GONE" }]);
export class Denied extends Base("Denied") {}
const DeniedSpec: ErrorSpec<Denied> = errorSpec(Denied, "Denied", [{ code: "DENIED" }, { messageIncludes: "costs $5" }], { global: true });
export class Busy extends Base("Busy") {}
const BusySpec: ErrorSpec<Busy> = errorSpec(Busy, "Busy", [{ code: "DENIED", messageIncludes: "busy" }], { global: true });
const globalErrors: ReadonlyArray<ErrorSpec> = [DeniedSpec, BusySpec];
export type Order = "ASC" | "type";
export type Color = "RED";
export type Config = {
  readonly services: { readonly [key: string]: {
    readonly labels: Readonly<Record<string, string>>;
    readonly command?: string | ReadonlyArray<string> | null | undefined;
    readonly mode?: "fast" | "slow" | undefined;
    readonly port: string | number;
    readonly fallback: string | false;
    readonly [key: string]: unknown;
  } | null };
};
export interface Filter {
  readonly and?: ReadonlyArray<Filter> | null | undefined;
  readonly not?: Filter | null | undefined;
  readonly type: string;
  readonly order?: "ASC" | "type" | null | undefined;
  readonly size?: number | null | undefined;
  readonly secret?: Redacted.Redacted<string> | null | undefined;
  readonly extra?: unknown;
  readonly config?: Config | null | undefined;
}
export interface Response { readonly ok: boolean }
export interface Widget { readonly id: string }
export type Thing = Widget;
export const Widget: TypeMeta = { name: "Widget", get fields() { return WidgetFields; } };
export const Thing: TypeMeta = { name: "Thing", fields: { __typename: scalarField("__typename") } };
const WidgetFields: TypeMeta["fields"] = {
  id: scalarField("id", { type: "ID!" }),
  paint: objectField("paint", Widget, { color: "Color!", input: "Response" }, "Widget!"),
};
export const Api = {
  widget: (args: { readonly id: string; readonly first?: number | null | undefined; readonly filter?: Filter | null | undefined }): Query<Widget | null, E> =>
    root("query", "widget", Widget, args, { id: "ID!", first: "Int", filter: "Filter" }, [MissingSpec, ...globalErrors], { type: "Widget" }),
  widgets: (): Query<ReadonlyArray<Widget>, E> =>
    rootConnection("query", "widgets", Widget, undefined, undefined, globalErrors, { type: "WidgetConnection!" }),
  thing: (): Query<Thing, E> => rootLeaf("query", "thing", false, undefined, undefined, globalErrors, { type: "Thing!" }),
  names: (): Query<ReadonlyArray<string>, E> => rootLeaf("query", "names", true, undefined, undefined, globalErrors, { type: "[String!]" }),
  color: (): Query<"RED", E> => rootLeaf("query", "color", false, undefined, undefined, globalErrors, { type: "Color!" }),
  send: (args: { readonly ids: ReadonlyArray<string | null> }): Query<boolean, E> =>
    rootLeaf("mutation", "send", false, args, { ids: "[ID]!" }, globalErrors, { type: "Boolean!" }),
  widgetMutation: (args: { readonly order: "ASC" | "type" }): Query<string, E> =>
    rootLeaf("mutation", "widget", false, args, { order: "Order!" }, globalErrors, { type: "DateTime!", check: "string" }),
};
`;

const bloodTests = `namespace sdk

// Returns the POST body as the result, so a test can inspect the exact request.
layer Echo(move field: str): Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        let body = std.text.from_utf8_lossy(data)
        if method != "POST" || path != "/graphql/v2" { fail .InvalidRequest }
        let out = "{\\"data\\":{"
        out.push(std.json.encode(field))
        out.push(":")
        out.push(body)
        out.push("}}")
        WireResponse { status: 200, body: std.bytes.of_str(out) }
    }
}

@derive(std.Json)
struct Row { id: str }
@derive(std.Json)
struct Sent { query: str, variables: std.json.Value, operationName: str }

priv fn api() -> Client { Client { base_url: "https://example.org" } }

test "variables keep wire names, omission, nulls and nesting" {
    provide { Echo("widget") } {
        let filter = Filter {
            r#type: "a\\"b",
            r#not: .Null,
            order: .Value(.r#type),
            size: .Value(3.0),
            secret: .Value("s"),
            r#and: .Value([GraphqlNested.new(Filter { r#type: "{" , order: .Value(.ASC) })]),
        }
        let sent: Sent = widget(api(), .{ id: "x", filter: .Value(filter) }, "{ id }")?
        assert sent.operationName == "Gql"
        assert sent.query == "query Gql($$id: ID!, $$filter: Filter) { widget(id: $$id, filter: $$filter) { id } }"
        assert sent.variables.encode() == "{\\"id\\":\\"x\\",\\"filter\\":{\\"and\\":[{\\"type\\":\\"{\\",\\"order\\":\\"ASC\\"}],\\"not\\":null,\\"type\\":\\"a\\\\\\"b\\",\\"order\\":\\"type\\",\\"size\\":3,\\"secret\\":\\"s\\"}}"
    }
}

test "list items keep nulls and fields without arguments have no parentheses" {
    let req = prepare_send_mutation(.{ ids: [.Some("a"), .None] })
    assert req.document == "mutation Gql($$ids: [ID]!) { send(ids: $$ids) }"
    assert req.variables == "{\\"ids\\":[\\"a\\",null]}"
    assert prepare_widgets("{ edges { node { id } } }")?.document == "query Gql { widgets { edges { node { id } } } }"
}

test "custom scalars retain typed maps, unions, extensions and enum values" {
    let labels: Map<str, str> = Map.new()
    labels.insert("name", "api")
    let extra: Map<str, std.json.Value> = Map.new()
    extra.insert("port", .Null)
    extra.insert("other", .Null)
    let services: Map<str, Option<ConfigServices>> = Map.new()
    services.insert("create", .Some(.{
        labels: move labels, command: .Value(.Value(["start"])), mode: .Some(.fast),
        port: .Value(80.0), fallback: .False, additional: move extra,
    }))
    services.insert("remove", .None)
    let filter = Filter { r#type: "test", config: .Value(Config { services: move services }) }
    let req = prepare_widget(.{ id: "x", filter: .Value(move filter) }, "{ id }")?
    assert req.variables == r#"{"id":"x","filter":{"type":"test","config":{"services":{"create":{"labels":{"name":"api"},"command":["start"],"mode":"fast","port":80,"fallback":false,"other":null},"remove":null}}}}"#
    provide { Fixture(200, r#"{"data":{"color":"RED"}}"#) } {
        assert color(api())? is .RED
    }
    provide { Fixture(200, r#"{"data":{"color":"BLUE"}}"#) } {
        let future = color(api())?
        assert future is .Unknown(_)
        assert std.json.encode(future) == "\\"BLUE\\""
        let vars = GraphqlVariables {}
        vars.set("color", future)
        assert vars.encode() == "{\\"color\\":\\"BLUE\\"}"
    }
    provide { Fixture(200, r#"{"data":{"color":42}}"#) } {
        assert (try color(api())) is .Err(.Decode)
    }
}

test "typed scalars, objects and null results decode" {
    provide { Fixture(200, "{\\"data\\":{\\"names\\":[\\"a\\"],\\"send\\":true,\\"widget\\":null,\\"thing\\":{\\"id\\":\\"1\\"}}}") } {
        assert (names(api())? ?? []).len() == 1
        assert send_mutation(api(), .{ ids: [] })?
        let gone: Option<Row> = widget(api(), .{ id: "x" }, "{ id }")?
        assert gone is .None
        let row: Row = thing(api(), "{ ... on Widget { id } }")?
        assert row.id == "1"
        assert (try widget<Row>(api(), .{ id: "x" }, "{ id }")) is .Err(.Decode)
    }
}

test "selections stay inside their field" {
    for good in ["{ id }", "{ a(x: {}) { b } }", "{a(x:\\"}\\\\\\"{\\"),b}", "{ a # }\\n b }", "{ a(x: \\"\\"\\"}\\\\\\"\\"\\"\\"\\"\\") { b } } "] {
        graphql_check_selection(good)?
    }
    for bad in ["", "id", "{}", "{ a", "{ a } }", "{ a } b", "{ a } #", "{ a(x: 1} )", "{ a(x: $$v) }", "{ a(x: \\"}) }", "{ a } { b }"] {
        assert (try graphql_check_selection(bad)) is .Err(.InvalidSelection)
    }
}

test "errors keep partial data and use the declared root scope" {
    provide { Fixture(200, "{\\"data\\":{\\"widget\\":null},\\"errors\\":[{\\"message\\":\\"m\\",\\"path\\":[\\"widget\\"],\\"extensions\\":{\\"code\\":\\"GONE\\"}},{\\"message\\":\\"m\\",\\"path\\":[\\"names\\"],\\"extensions\\":{\\"code\\":\\"GONE\\"}},{\\"message\\":\\"it costs $$5\\"},{\\"message\\":\\"busy\\",\\"type\\":\\"DENIED\\"},null]}") } {
        let .Err(.Response(e)) = (try widget<Option<Row>>(api(), .{ id: "x" }, "{ id }")) else { assert false; return }
        assert e.status == 200 && e.data.is_object() && e.issues.len() == 5
        assert e.issues[0].tag == .Missing && e.issues[0].code == "GONE"
        assert e.issues[1].tag == .Unknown
        assert e.issues[2].tag == .Denied
        assert e.issues[3].tag == .Busy
        assert e.issues[4].tag == .Unknown
    }
}

test "HTTP and malformed responses remain distinct" {
    provide { Fixture(502, "<html>") } { assert (try names(api())) is .Err(.Http(502)) }
    provide { Fixture(401, "{\\"message\\":\\"no\\"}") } { assert (try names(api())) is .Err(.Http(401)) }
    for body in ["bad", "[]", "{}", "{\\"data\\":null}", "{\\"data\\":{}}"] {
        provide { Fixture(200, body.clone()) } { assert (try names(api())) is .Err(.Decode) }
    }
}

test "custom documents accept nested typed variables" {
    provide { Echo("x") } {
        let vars = GraphqlVariables {}
        vars.set("color", Color.RED)
        vars.set("input", ResponseInput { ok: true })
        let data = graphql(api(), .{ document: "query Gql { x }", variables: vars.encode() })?
        assert data.get("x")?.get("variables")?.encode() == "{\\"color\\":\\"RED\\",\\"input\\":{\\"ok\\":true}}"
        assert (try graphql(api(), .{ document: "query Gql { x }", variables: "[]" })) is .Err(.InvalidVariables)
    }
}
`;

const temporary: string[] = [];
afterAll(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true });
});

test("reads every root and names around runtime symbols", () => {
  const schema = readSchema(client)!;
  const result = renderGraphql(schema, "/graphql/v2");
  expect(result.operations.map((o) => [o.name, o.selection])).toEqual([
    ["widget", true],
    ["widgets", true],
    ["thing", true],
    ["names", false],
    ["color", false],
    ["send_mutation", false],
    ["widget_mutation", false],
  ]);
  expect(result.fallbacks).toEqual([]);
  expect(result.dynamicInputs).toEqual(["Filter.extra", "Config.services.*.*"]);
  expect(result.dynamicOutputs).toEqual([]);
  expect(result.operations.find((op) => op.name === "color")?.response).toBe("Color");
  expect(result.operations.find((op) => op.name === "widget")?.response).toBe("T");
  expect(() =>
    renderGraphql(readSchema(client.replace("extra?: unknown", "extra?: NewType"))!, "/"),
  ).toThrow("Filter.extra: unsupported GraphQL input NewType");
  expect(renderGraphql(schema, "/graphql/v2")).toEqual(result);
});

test("modules that only use the runtime are not clients", () => {
  expect(
    readSchema('import { GqlTransport } from "@distilled.cloud/core/graphql";'),
  ).toBeUndefined();
  expect(readSchema("const template = `root(`; ")).toBeUndefined();
});

test("a new upstream root shape fails instead of dropping operations", () => {
  const changed = client.replace('rootLeaf("query", "names"', 'wrap(rootLeaf)("query", "names"');
  expect(() =>
    readSchema(
      changed.replace("export const Api = {", "const extra = root();\nexport const Api = {"),
    ),
  ).toThrow("GraphQL roots");
  expect(() => readSchema(client.replace('first: "Int", ', ""))).toThrow("without a GraphQL type");
});

test("endpoints resolve through constants and helpers, never by guessing", () => {
  const transport = (code: string) =>
    'import { GqlTransport } from "@distilled.cloud/core/graphql";\n' + code;
  for (const [code, path] of [
    [
      'const url = `${c.base.replace(/x$/, "")}/graphql/v2`; HttpClientRequest.post(url);',
      "/graphql/v2",
    ],
    ["export const URL_ = `${BASE}/graphql`; HttpClientRequest.post(URL_);", "/graphql"],
    ["const at = (b: string) => `${b}/api`; HttpClientRequest.post(at(c.base));", "/api"],
    ["HttpClientRequest.post(`${c.base}/`);", "/"],
    ['HttpClientRequest.post("https://example.org/q");', "/q"],
  ])
    expect(readEndpoint(transport(code))).toBe(path);
  expect(readEndpoint("HttpClientRequest.post(url);")).toBeUndefined();
  expect(() => readEndpoint(transport("HttpClientRequest.post(c.url);"))).toThrow("endpoint path");
  expect(() => readEndpoint(transport("HttpClientRequest.post(`${a}/${b}`);"))).toThrow(
    "endpoint path",
  );
});

test.skipIf(!existsSync(blood))(
  "the generated client passes Blood fixtures",
  async () => {
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "graphql-test-"));
    temporary.push(dir);
    writeGraphql(dir, renderGraphql(readSchema(client)!, "/graphql/v2"));
    writeFileSync(join(dir, "client_test.blood"), bloodTests);
    await fixtures(blood, dir, 8);
  },
  120_000,
);

test("older root calls without return metadata keep their selection requirements", () => {
  const old = client
    .replace(', { type: "Widget" })', ")")
    .replace(', { type: "[String!]" })', ", { sensitive: true })");
  const schema = readSchema(old)!;
  expect(schema.roots.find((r) => r.field === "widget" && r.operation === "query")?.composite).toBe(
    true,
  );
  expect(schema.roots.find((r) => r.field === "names")?.composite).toBe(false);
  const oldResult = renderGraphql(schema, "/");
  expect(oldResult.operations.find((op) => op.name === "names")?.type).toBeNull();
  expect(oldResult.operations.find((op) => op.name === "names")?.response).toBe("Vec<str>");
  const legacyUnion = client
    .replace("Query<Thing, E>", "Query<Widget | null, E>")
    .replace(', { type: "Thing!" })', ")");
  expect(readSchema(legacyUnion)?.roots.find((r) => r.field === "thing")?.composite).toBe(true);
});

test.skipIf(!existsSync(blood))(
  "a compiled GraphQL client sends the selected field over native HTTP with an empty PATH",
  async () => {
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "graphql-test-"));
    temporary.push(dir);
    writeGraphql(
      dir,
      renderGraphql(readSchema(client)!, "/graphql/v2"),
      undefined,
      undefined,
      "curl",
    );
    expect(existsSync(join(dir, "native_http.c"))).toBe(true);
    expect(existsSync(join(dir, "json.blood"))).toBe(false);
    writeFileSync(join(dir, "package.blood"), httpPackage(true));
    writeFileSync(
      join(dir, "main.blood"),
      `namespace sdk
@derive(std.Json)
struct Row { id: str }
pub fn main() -> u8 needs { std.sys.Env } {
    let .Some(origin) = std.sys.Env.var("TEST_ORIGIN") else { return 1 }
    provide { LibHttp, NativeHttp } {
        let client = Client { base_url: origin.clone(), headers: [Header { name: "Project-Access-Token", value: "fixture" }] }
        let .Ok(row) = (try widget<Row>(client, .{ id: "w" }, "{ id }")) else { return 2 }
        if row.id != "w" { return 3 }
    }
    0
}
`,
    );
    const build = Bun.spawnSync([blood, "build"], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    expect(build.exitCode, build.stdout.toString() + build.stderr.toString()).toBe(0);
    const received: unknown[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        received.push(
          req.method,
          new URL(req.url).pathname,
          req.headers.get("project-access-token"),
          await req.json(),
        );
        return Response.json({ data: { widget: { id: "w" } } });
      },
    });
    try {
      const child = Bun.spawn([join(dir, "sdk")], {
        cwd: dir,
        env: { PATH: "", TEST_ORIGIN: server.url.origin },
      });
      expect(await child.exited).toBe(0);
      expect(received).toEqual([
        "POST",
        "/graphql/v2",
        "fixture",
        {
          operationName: "Gql",
          query: "query Gql($id: ID!) { widget(id: $id) { id } }",
          variables: { id: "w" },
        },
      ]);
    } finally {
      server.stop(true);
    }
  },
  120_000,
);
