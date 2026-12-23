import { kvWire } from "./kv-wire.ts";
import { kvPagination } from "./kv-pagination.ts";
// Offline comparison. Only import the audited snapshot, never a candidate release.
import { buildBaseline } from "./baseline.ts";
import { buildConsumers } from "./consumer.ts";
import { compareErrors } from "./errors.ts";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { upstreamSuites, trusted } from "./vitest/run.ts";
import { drive } from "./vitest/transport.ts";
import { Effect, Stream, Layer, Redacted } from "effect";
import * as Http from "effect/http/HttpClient";
import * as Res from "effect/http/HttpClientResponse";
import { blood } from "../generator/generate.ts";
import { revision, cache } from "../generator/upstream.ts";
import { repository, unpack } from "../generator/snapshot.ts";

const dir = mkdtempSync(join(cache, "upstream-"));
try {
  equal(revision, trusted, "Review new reference SDK before executing it");
  const workspace = join(import.meta.dir, "..");
  const cwd = join(workspace, "tests/native");
  const cmd = (...args: string[]) =>
    execFileSync(blood, args, { cwd, encoding: "utf8", timeout: 120000 });
  cmd("pkg", "fetch", "--frozen");
  cmd("check");
  const report = JSON.parse(cmd("test", "--engine", "native", "--json"));
  ok(report.ok && report.executed >= 20 && report.passed === report.executed);
  console.log(report.passed, "native tests passed");
  const bin = join(dir, "replay");
  equal(
    execFileSync(blood, ["run", "app.main"], {
      cwd: join(workspace, "examples/zones"),
      encoding: "utf8",
      timeout: 120000,
    }).trim(),
    "Offline zone count: 1",
  );
  buildConsumers(dir);
  const ref = join(dir, "reference");
  await unpack(repository, trusted, ref, ["core", "cloudflare", "s3"]);
  const root = join(ref, "packages/cloudflare/src");
  await kvWire(join(dir, "kv-life"), ref);
  const auth = await import(join(root, "credentials.ts"));
  const { listSecrets } = await import(join(root, "unstable-services/secrets_store.ts"));
  const { listZones } = await import(join(root, "services/zones.ts"));
  const credentials = auth.fromApiToken({ apiToken: Redacted.make("fixture") });

  const baseline = process.argv.includes("--baseline") ? buildBaseline(dir) : undefined;
  await compareErrors(root, bin, baseline);
  const traces = upstreamSuites(ref);
  await kvPagination(bin, ref, traces);
  // The original tests sometimes only assert the total count. Also compare
  // the entire ordered request sequence and every decoded name to TypeScript.
  for (const { input, exchanges, names } of traces) {
    let i = 0;
    const mock = Http.make((req, url) => {
      const actual = exchanges[i++];
      ok(actual, "Blood stopped before the reference");
      equal(req.method, "GET");
      equal(url.href, "https://api.cloudflare.com/client/v4" + actual.path);
      return Effect.succeed(
        Res.fromWeb(
          req,
          new Response(actual.body, {
            status: actual.status,
            headers: { "content-type": "application/json" },
          }),
        ),
      );
    });
    const result = await Effect.runPromise(
      Stream.runCollect(listSecrets.items(input)).pipe(
        Effect.provide(Layer.merge(credentials, Layer.succeed(Http.HttpClient, mock))),
      ) as Effect.Effect<Array<{ name: string }>>,
    );
    equal(i, exchanges.length);
    deepStrictEqual(
      names,
      Array.from(result, (item) => item.name),
    );
  }
  console.log("matched all seven native request sequences and item names");
  const date = "2025-01-01T00:00:00Z";
  const pages = [10, 10, 5].map((size, p) =>
    Array.from({ length: size }, (_, i) => {
      const name = `z${p}-${i}.example.com`;
      return {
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
      };
    }),
  );
  const paths: string[] = [],
    requested: number[] = [];
  const mock = Http.make((req, url) => {
    ok(paths.length < 4, "reference didn't stop");
    equal(req.method, "GET");
    equal(req.headers.authorization, "Bearer fixture");
    const page = Number(url.searchParams.get("page"));
    requested.push(page);
    paths.push(url.href);
    return Effect.succeed(Res.fromWeb(req, Response.json(response(page))));
  });
  function response(page: number) {
    const result = pages[page - 1] ?? [];
    return {
      success: true,
      result,
      result_info: { page, count: result.length, per_page: 20, total_count: 25 },
    };
  }
  const result = await Effect.runPromise(
    Stream.runCollect(listZones.items({ account: { id: "abc" }, perPage: 20 })).pipe(
      Effect.provide(Layer.merge(credentials, Layer.succeed(Http.HttpClient, mock))),
    ) as Effect.Effect<Array<{ name: string }>>,
  );
  deepStrictEqual(requested, [1, 2, 3]);
  let count = 0;
  const zones = await drive(
    bin,
    { operation: "listZones", account_id: "abc", store_id: null, per_page: 20 },
    async (path) => {
      equal("https://api.cloudflare.com/client/v4" + path, paths[count]);
      return { status: 200, body: JSON.stringify(response(requested[count++])) };
    },
  );
  equal(count, 3);
  equal(zones.length, 25);
  deepStrictEqual(
    zones.map((z) => z.name),
    Array.from(result, (z) => z.name),
  );
  console.log("matched listZones, 25 populated results across 3 pages");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
