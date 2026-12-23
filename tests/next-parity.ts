// Offline comparison. Only import the audited snapshot, never a candidate release.
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { parseSync, Visitor } from "oxc-parser";
import { Effect, Stream, Layer, Redacted } from "effect";
import * as Http from "effect/http/HttpClient";
import * as Res from "effect/http/HttpClientResponse";
import { blood } from "../generator/generate.ts";
import { git, revision, cache } from "../generator/upstream.ts";
import { repository, unpack } from "../generator/snapshot.ts";
import { build } from "../generator/next/build.ts";

const trusted = "ebc61927b9e227464cc09bad4ed161171bae63ed";
const suite = git(repository, "show", trusted + ":packages/cloudflare/test/pagination.test.ts");
const parsed = parseSync("pagination.test.ts", suite);
equal(parsed.errors.length, 0);
const bodies: string[] = [];
for (const node of parsed.program.body) {
  if (node.type !== "VariableDeclaration") continue;
  const id = node.declarations[0].id;
  if (id.type === "Identifier" && ["names", "secret"].includes(id.name))
    bodies.push(suite.slice(node.start, node.end));
}
equal(bodies.length, 2);
new Visitor({
  CallExpression(node) {
    if (node.callee.type === "Identifier" && node.callee.name === "test")
      bodies.push(suite.slice(node.start, node.end));
  },
}).visit(parsed.program);
equal(bodies.length, 9);

type Info = (page: number, items: string[]) => Record<string, number> | undefined;
const dir = mkdtempSync(join(cache, "next-check-"));
try {
  equal(revision, trusted, "Review new reference SDK before executing it");
  const workspace = join(dir, "workspace");
  build(workspace);
  const cwd = join(workspace, "app");
  const cmd = (...args: string[]) =>
    execFileSync(blood, args, { cwd, encoding: "utf8", timeout: 120000 });
  cmd("pkg", "fetch", "--frozen");
  cmd("check");
  const report = JSON.parse(cmd("test", "--engine", "native", "--json"));
  ok(report.ok && report.executed >= 12 && report.passed === report.executed);
  console.log(report.passed, "native tests passed");
  const bin = join(dir, "replay");
  equal(cmd("run", "app.main").trim(), "Offline zone count: 1");
  execFileSync(blood, ["build", "-o", bin, "replay.main"], {
    cwd: join(workspace, "replay"),
    timeout: 120000,
  });
  const ref = join(dir, "reference");
  await unpack(repository, trusted, ref, ["core", "cloudflare", "s3"]);
  const root = join(ref, "packages/cloudflare/src");
  const auth = await import(join(root, "credentials.ts"));
  const { listSecrets } = await import(join(root, "unstable-services/secrets_store.ts"));
  const { listZones } = await import(join(root, "services/zones.ts"));
  const credentials = auth.fromApiToken({ apiToken: Redacted.make("fixture") });

  const run = async (
    pages: string[][],
    info: Info,
    input: { perPage?: number },
    make: (name: string) => object,
    zones = false,
  ) => {
    const paths: string[] = [],
      responses: Record<string, string> = {};
    const requested: number[] = [];
    const mock = Http.make((req, url) => {
      ok(paths.length < pages.length + 2, "reference didn't stop");
      equal(req.method, "GET");
      equal(url.origin, "https://api.cloudflare.com");
      equal(req.headers.authorization, "Bearer fixture");
      const path = url.pathname.slice("/client/v4".length) + url.search;
      const page = Number(url.searchParams.get("page"));
      const items = pages[page - 1] ?? [];
      requested.push(page);
      paths.push(path);
      const value = {
        success: true,
        errors: [],
        messages: [],
        result: items.map(make),
        result_info: info(page, items),
      };
      responses[path] = JSON.stringify(value);
      return Effect.succeed(Res.fromWeb(req, Response.json(value)));
    });
    const stream = zones
      ? listZones.items({ account: { id: "abc" }, ...input })
      : listSecrets.items({ accountId: "account", storeId: "store", ...input });
    const result = await Effect.runPromise(
      Stream.runCollect(stream).pipe(
        Effect.provide(Layer.merge(credentials, Layer.succeed(Http.HttpClient, mock))),
      ) as Effect.Effect<Array<{ name: string }>>,
    );
    const lines = execFileSync(bin, [], {
      cwd,
      env: {},
      encoding: "utf8",
      timeout: 5000,
      input: JSON.stringify({ zones, responses, per_page: input.perPage ?? null }),
    })
      .trimEnd()
      .split("\n");
    const names: string[] = JSON.parse(lines.pop()!);
    deepStrictEqual(lines, paths);
    deepStrictEqual(
      names,
      Array.from(result, (item) => item.name),
    );
    return { requested, names };
  };
  const suiteFile = join(dir, "cases.ts");
  writeFileSync(
    suiteFile,
    `export default ({test,expect,run})=>{
 const list=(pages,info,input={})=>run(pages,info,input,secret);
 ${bodies.join(";\n")}
 }`,
  );
  const callbacks = new Map<string, () => Promise<void>>();
  (await import(suiteFile)).default({
    test: (name: string, fn: () => Promise<void>) => callbacks.set(name, fn),
    expect: (actual: unknown[]) => ({
      toEqual: (expected: unknown) => deepStrictEqual(actual, expected),
      toHaveLength: (n: number) => equal(actual.length, n),
    }),
    run,
  });
  equal(callbacks.size, 7);
  for (const [title, test] of callbacks) {
    await test();
    console.log("matched", title);
  }
  const date = "2025-01-01T00:00:00Z";
  const zones = await run(
    [10, 10, 5].map((size, p) => Array.from({ length: size }, (_, i) => `z${p}-${i}.example.com`)),
    (page, items) => ({ page, per_page: 20, count: items.length, total_count: 25 }),
    { perPage: 20 },
    (name) => ({
      id: name,
      name,
      account: { id: "abc" },
      activated_on: null,
      created_on: date,
      modified_on: date,
      development_mode: 0,
      meta: {},
      name_servers: ["ns.example.com"],
      original_dnshost: null,
      original_name_servers: null,
      original_registrar: null,
      owner: {},
      plan: {},
    }),
    true,
  );
  equal(zones.names.length, 25);
  deepStrictEqual(zones.requested, [1, 2, 3]);
  console.log("matched listZones, 25 populated results across 3 pages");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
