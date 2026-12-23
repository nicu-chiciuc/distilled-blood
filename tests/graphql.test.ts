import { fixtures } from "./blood.ts";
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blood } from "../src/generate.ts";
import { readEndpoint, readSchema, renderGraphql, writeGraphql } from "../src/graphql.ts";
import { cache } from "../src/upstream.ts";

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
export interface Filter {
  readonly and?: ReadonlyArray<Filter> | null | undefined;
  readonly not?: Filter | null | undefined;
  readonly type: string;
  readonly order?: "ASC" | "type" | null | undefined;
  readonly size?: number | null | undefined;
  readonly secret?: Redacted.Redacted<string> | null | undefined;
  readonly extra?: unknown;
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
  send: (args: { readonly ids: ReadonlyArray<string | null> }): Query<boolean, E> =>
    rootLeaf("mutation", "send", false, args, { ids: "[ID]!" }, globalErrors, { type: "Boolean!" }),
  widgetMutation: (args: { readonly order: "ASC" | "type" }): Query<string, E> =>
    rootLeaf("mutation", "widget", false, args, { order: "Order!" }, globalErrors, { type: "DateTime!", check: "string" }),
};
`;

const bloodTests = `namespace sdk

// Returns the POST body as the result, so a test can inspect the exact request.
layer Echo(move field: str): Transport {
    fn exchange(client: Client, method: str, path: str, body: str) -> Response fails { TransportError } {
        if method != "POST" || path != "/graphql/v2" { fail .InvalidRequest }
        let out = "{\\"data\\":{"
        out.push(std.json.encode(field))
        out.push(":")
        out.push(body)
        out.push("}}")
        Response { status: 200, body: out }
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
    ["send_mutation", false],
    ["widget_mutation", false],
  ]);
  expect(result.fallbacks).toEqual(["Filter.extra: raw JSON"]);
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
    await fixtures(blood, dir, 7);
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
});
