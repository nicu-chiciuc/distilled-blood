// Exercise the installed KV iterators with Distilled's examples. The shared
// core tests model items as numbers and Secrets Store uses a different item
// shape. Only adapt fixture rows, leaving traversal to the public SDKs.
import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseSync } from "oxc-parser";
import { Effect, Stream, Layer, Redacted } from "effect";
import * as Http from "effect/http/HttpClient";
import * as Res from "effect/http/HttpClientResponse";
import { git } from "../generator/upstream.ts";
import { repository } from "../generator/snapshot.ts";
import { trusted, type Trace } from "./vitest/run.ts";
import { exchange } from "./vitest/transport.ts";

type Scenario = {
  name: string;
  start?: string;
  pages: { items?: number[]; pagination?: { cursor?: string | null } }[];
  cursors: (string | undefined)[];
};

async function cursorFixtures(ref: string): Promise<Scenario[]> {
  // Only the audited revision is executable. A change to the fixture
  // declaration or an external reference must fail the check.
  const source = git(repository, "show", trusted + ":packages/core/test/pagination.test.ts");
  const ast = parseSync("pagination.test.ts", source);
  equal(ast.errors.length, 0);
  const declarations = ast.program.body
    .flatMap((n) => (n.type === "VariableDeclaration" ? n.declarations : []))
    .filter((d) => d.id.type === "Identifier" && d.id.name === "scenarios");
  equal(declarations.length, 1);
  const value = declarations[0].init;
  ok(value?.type === "ArrayExpression");
  const path = join(ref, "cursor-fixtures.ts");
  writeFileSync(path, "export default " + source.slice(value.start, value.end));
  const scenarios = (await import(path)).default;
  ok(scenarios.length >= 9);
  return scenarios;
}

export async function kvPagination(bin: string, ref: string, traces: Trace[]) {
  const root = join(ref, "packages/cloudflare/src");
  const auth = await import(join(root, "credentials.ts"));
  const kv = await import(join(root, "services/kv.ts"));
  const token = "fixture";
  const credentials = auth.fromApiToken({ apiToken: Redacted.make(token) });
  async function compare(
    operation: "ListNamespaces" | "ListKeys",
    input: Record<string, unknown>,
    pages: unknown[],
    expected: string[],
    cursors?: (string | undefined)[],
  ) {
    const keys = operation === "ListKeys";
    const property = keys ? "name" : "title";
    const paths: string[] = [];
    const http = Http.make((req, url) => {
      equal(req.method, "GET");
      const page = pages[paths.length];
      ok(page, "Reference requested an extra page");
      paths.push(url.href);
      return Effect.succeed(Res.fromWeb(req, Response.json(page)));
    });
    const method = keys ? kv.listKeys : kv.listNamespaces;
    const rows = await Effect.runPromise(
      Stream.runCollect(method.items(input)).pipe(
        Effect.provide(Layer.merge(credentials, Layer.succeed(Http.HttpClient, http))),
      ) as Effect.Effect<Array<Record<string, string>>>,
    );
    deepStrictEqual(
      Array.from(rows, (r) => r[property]),
      expected,
    );
    equal(paths.length, pages.length);
    if (cursors)
      deepStrictEqual(
        paths.map((path) => new URL(path).searchParams.get("cursor") ?? undefined),
        cursors,
      );
    const actual: string[] = [];
    let i = 0,
      ended = false;
    await exchange(
      bin,
      {
        operation,
        arguments: JSON.stringify(input),
        items: true,
        strict: false,
        token,
        auth: "apiToken",
        email: "",
        base: "https://api.cloudflare.com/client/v4",
      },
      async (line) => {
        ok(!ended, "Output after end");
        if (line.startsWith("REQUEST ")) {
          const req = JSON.parse(line.slice(8));
          equal(req.method, "GET");
          equal(req.url, paths[i], "KV request " + i);
          return {
            status: 200,
            headers: [],
            body: [...new TextEncoder().encode(JSON.stringify(pages[i++]))],
          };
        }
        if (line.startsWith("ITEM ")) actual.push(JSON.parse(line.slice(5))[property]);
        else {
          equal(line, "END");
          ended = true;
        }
      },
    );
    ok(ended);
    equal(i, pages.length);
    deepStrictEqual(actual, expected);
  }
  for (const { input, exchanges, names } of traces) {
    const pages = exchanges.map(({ body }) => {
      const envelope = JSON.parse(body);
      return {
        ...envelope,
        result: envelope.result.map(({ id, name }: { id: string; name: string }) => ({
          id,
          title: name,
        })),
      };
    });
    await compare(
      "ListNamespaces",
      { accountId: input.accountId, perPage: input.perPage },
      pages,
      names,
    );
  }
  const cursor = await cursorFixtures(ref);
  for (const { start, pages, cursors } of cursor) {
    await compare(
      "ListKeys",
      { accountId: "fixture", namespaceId: "ns", limit: 10, cursor: start },
      pages.map((p) => ({
        result: (p.items ?? []).map((n) => ({ name: String(n) })),
        result_info: p.pagination,
      })),
      pages.flatMap((p) => p.items ?? []).map(String),
      cursors,
    );
  }
  console.log(
    "Matched KV pagination using",
    traces.length,
    "upstream page fixtures and",
    cursor.length,
    "upstream cursor fixtures",
  );
}
