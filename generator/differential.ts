// The checked-out TypeScript service is the reference implementation in this
// offline test. The native executable only talks to the Blood Observe layer.
import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Cause, Effect, Layer, Redacted } from "effect";
import * as Http from "effect/http/HttpClient";
import * as Res from "effect/http/HttpClientResponse";
import { blood, load, render, writePackage } from "./generate.ts";
import { type Model, snake } from "./model.ts";
import { httpPackage } from "./native-http.ts";
import { releaseRoot, repository, unpack } from "./snapshot.ts";
import { cache, revision } from "./upstream.ts";

interface Case {
  provider: "cloudflare" | "resend" | "github" | "stripe";
  service: string;
  operation: string;
  input: Record<string, unknown>;
  body: unknown;
  status?: number;
  failure?: string;
  page?: "array" | "object";
}
const account = { id: "acct", name: "A&B", type: "standard" };
const cases: Case[] = [
  {
    provider: "cloudflare",
    service: "accounts",
    operation: "listAccounts",
    input: { name: "A & B", perPage: 2, direction: "desc" },
    body: {
      success: true,
      result: [account],
      result_info: { page: 3, count: 1, per_page: 2, total_count: 9, total_pages: 5 },
    },
    page: "array",
  },
  {
    provider: "cloudflare",
    service: "zones",
    operation: "listZones",
    input: { account: { id: "abc", name: "A & B" }, type: ["full", "secondary"] },
    body: { success: true, result: [], result_info: { page: 1 } },
    page: "array",
  },
  {
    provider: "cloudflare",
    service: "accounts",
    operation: "createAccount",
    input: { name: "A&B", unit: { id: "parent" }, idempotencyKey: "test-key" },
    body: { success: true, result: account },
  },
  {
    provider: "cloudflare",
    service: "r2",
    operation: "getBucket",
    input: { accountId: "example", bucketName: "a/b ?#é", jurisdiction: "eu" },
    body: { success: true, result: { name: "a/b ?#é" } },
  },
  {
    provider: "cloudflare",
    service: "r2",
    operation: "listBuckets",
    input: { accountId: "example", cursor: "a/b?x=y&z", nameContains: "hello world" },
    body: {
      success: true,
      result: { buckets: [{ name: "images" }] },
      result_info: { cursor: "next" },
    },
    page: "object",
  },
  {
    provider: "cloudflare",
    service: "r2",
    operation: "getBucket",
    input: { accountId: "example", bucketName: "missing" },
    body: { success: false, errors: [{ code: 10006, message: "Bucket not found" }] },
    status: 404,
    failure: "NoSuchBucket",
  },
  {
    provider: "resend",
    service: "resend",
    operation: "createContact",
    input: {
      email: "test@example.org",
      unsubscribed: false,
      segments: [{ id: "s1" }, { id: "s2" }],
    },
    body: { object: "contact", id: "test" },
  },
  {
    provider: "resend",
    service: "resend",
    operation: "createContact",
    input: { email: "existing@example.org" },
    body: { name: "invalid_parameter", message: "There is already a contact" },
    status: 409,
    failure: "AlreadyExists",
  },
  {
    provider: "resend",
    service: "resend",
    operation: "createEmail",
    input: {
      to: ["first@example.org", "second@example.org"],
      cc: "copy@example.org",
      text: "Offline",
      idempotencyKey: "test-email",
    },
    body: { id: "mail1" },
  },
  {
    provider: "resend",
    service: "resend",
    operation: "listContacts",
    input: { after: "abc?&+1", limit: 4 },
    body: { object: "list", data: [], has_more: false },
  },
  {
    provider: "resend",
    service: "resend",
    operation: "listContactProperties",
    input: {},
    body: {
      object: "list",
      has_more: false,
      data: [
        { key: "string", fallback_value: "text" },
        { key: "number", fallback_value: 1.5 },
        { key: "boolean", fallback_value: false },
        { key: "null", fallback_value: null },
        { key: "omitted" },
      ],
    },
  },
  {
    provider: "resend",
    service: "resend",
    operation: "updateContactProperty",
    input: { id: "key", fallback_value: null },
    body: { id: "key", object: "contact_property" },
  },
  {
    provider: "stripe",
    service: "stripe",
    operation: "CreateEntitlementsFeature",
    input: {
      expand: ["customer", "subscription"],
      lookup_key: "test",
      metadata: { region: "A+B & C" },
      name: "Café * ~",
      idempotencyKey: "offline",
    },
    body: {
      active: true,
      id: "feat",
      livemode: false,
      lookup_key: "test",
      metadata: { region: "A+B & C" },
      name: "Café * ~",
      object: "entitlements.feature",
    },
  },
  {
    provider: "stripe",
    service: "stripe",
    operation: "GetApplePayDomains",
    input: { expand: ["a.b", "c"], limit: 2 },
    body: { data: [], has_more: false, object: "list", url: "/v1/apple_pay/domains" },
  },
  {
    provider: "github",
    service: "actions",
    operation: "getArtifact",
    input: { owner: "example", repo: "sdk", artifact_id: 4294967297 },
    body: {
      id: 4294967297,
      node_id: "artifact",
      name: "sdk",
      size_in_bytes: 2147483648,
      url: "https://api.github.com/repos/example/sdk/actions/artifacts/4294967297",
      archive_download_url:
        "https://api.github.com/repos/example/sdk/actions/artifacts/4294967297/zip",
      expired: false,
      created_at: "2026-01-01T00:00:00Z",
      expires_at: "2026-02-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
  },
  {
    provider: "github",
    service: "gitignore",
    operation: "getTemplate",
    input: { name: "C++" },
    body: { name: "C++", source: "*.a\n*.d\n" },
  },
];

interface Trace {
  method: string;
  url: string;
  headers: string[];
  body: string;
}
// Actual query spelling can differ (%20 vs +) and JSON keys can be ordered
// differently. Keep repeated query parameters and the encoded path intact.
function normalize(trace: Trace) {
  const url = new URL(trace.url);
  url.searchParams.sort();
  const headers = trace.headers
    // Ignore client identity and transport-managed content length. Cloudflare TS leaves
    // Accept unset, while the JSON client explicitly accepts application/json.
    .filter((h) => !/^(content-length|user-agent):/i.test(h))
    .filter(
      (h) => url.hostname !== "api.cloudflare.com" || !/^accept:\s*application\/json$/i.test(h),
    )
    .map((h) => [h.slice(0, h.indexOf(":")).toLowerCase(), h.slice(h.indexOf(":") + 1).trim()])
    .sort();
  const form = headers.some(
    ([k, v]) => k === "content-type" && v === "application/x-www-form-urlencoded",
  );
  return {
    method: trace.method,
    origin: url.origin,
    path: url.pathname,
    query: [...url.searchParams],
    headers,
    body: trace.body === "" ? undefined : form ? trace.body : JSON.parse(trace.body),
  };
}

async function reference(root: string, c: Case) {
  const dir = join(root, "packages", c.provider, "src");
  const auth = await import(join(dir, "credentials.ts"));
  const sdk = await import(join(dir, "services", c.service + ".ts"));
  const token = Redacted.make("fixture");
  const credentials = {
    cloudflare: () => auth.fromApiToken({ apiToken: token }),
    resend: () => auth.fromApiKey({ apiKey: token }),
    stripe: () => auth.credentials({ apiKey: token }),
    github: () => auth.credentials({ token }),
  }[c.provider]();
  const sent: Trace[] = [];
  const mock = Http.make((req, url) => {
    const body = req.body;
    if (body._tag !== "Empty" && body._tag !== "Uint8Array")
      return Effect.die("Unsupported request body " + body._tag);
    sent.push({
      method: req.method,
      url: url.href,
      headers: Object.entries(req.headers).map(([name, v]) => name + ": " + v),
      body: body._tag === "Empty" ? "" : new TextDecoder().decode(body.body),
    });
    return Effect.succeed(Res.fromWeb(req, Response.json(c.body, { status: c.status ?? 200 })));
  });
  const deps = Layer.provideMerge(credentials, Layer.succeed(Http.HttpClient, mock));
  const result = await Effect.runPromiseExit(
    Effect.scoped(Effect.provide(sdk[c.operation](c.input), deps)) as Effect.Effect<
      Record<string, unknown>,
      unknown
    >,
  );
  equal(sent.length, 1, c.operation + " must make one request");
  if (result._tag === "Failure") {
    const error = Cause.squash(result.cause) as { _tag?: string };
    ok(c.failure && error?._tag === c.failure, "Unexpected SDK error for " + c.operation);
    return { request: normalize(sent[0]), decoded: [error._tag] };
  }
  ok(!c.failure, "Expected SDK failure for " + c.operation);
  const { resultInfo, ...data } = result.value;
  // Cloudflare maps result_info keys to camelCase on the SDK side.
  const info =
    resultInfo && Object.fromEntries(Object.entries(resultInfo).map(([k, v]) => [snake(k), v]));
  const decoded = c.page ? [c.page === "array" ? data.result : data, info] : [result.value];
  return { request: normalize(sent[0]), decoded: JSON.parse(JSON.stringify(decoded)) };
}

function nameOf(c: Case) {
  return c.provider + "." + c.operation + " " + (c.status ?? 200);
}

function selections() {
  const groups = new Map<string, { model: Model; pick: string[] }>();
  for (const { provider, service, operation } of cases) {
    const key = provider + "/" + service;
    if (!groups.has(key)) groups.set(key, { model: load(provider, service + ".stable"), pick: [] });
    const selected = groups.get(key)!;
    if (!selected.pick.includes(operation)) selected.pick.push(operation);
  }
  return [...groups.values()];
}

export async function differential() {
  const result = render(selections());
  const tmp = mkdtempSync(join(cache, "diff-"));
  const dir = join(tmp, "native");
  try {
    // On a clean setup the pinned commit is already in the extraction cache.
    // git archive reads existing objects only, with no network access.
    let root = join(releaseRoot, revision);
    if (existsSync(repository) || !existsSync(join(root, "packages"))) {
      root = join(tmp, "upstream");
      const providers = new Set(cases.map((c) => c.provider));
      await unpack(repository, revision, root, ["core", "s3", ...providers]);
    }
    const expected = [];
    for (const fixture of cases) expected.push(await reference(root, fixture));
    writePackage(dir, result, "sdk", "curl");
    writeFileSync(join(dir, "package.blood"), httpPackage(true));
    for (const file of ["main.blood", "trace.blood"])
      copyFileSync(join(import.meta.dir, "../examples/differential", file), join(dir, file));
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR };
    execFileSync(blood, ["build"], { cwd: dir, stdio: "inherit", env });
    const transcript = execFileSync(join(dir, "sdk"), [], {
      cwd: dir,
      env: {},
      input: JSON.stringify(
        cases.map((c) => ({
          name: nameOf(c),
          status: c.status ?? 200,
          body: JSON.stringify(c.body),
        })),
      ),
      encoding: "utf8",
      timeout: 10000,
    });
    const lines = transcript
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    for (const [i, c] of cases.entries()) {
      const actual = {
        request: normalize(lines.shift()),
        decoded: lines.splice(0, c.page ? 2 : 1),
      };
      // PageInfo derives std.Json, which emits null for absent metadata.
      // Keep explicit nulls intact everywhere in the operation data.
      if (c.page && actual.decoded[1])
        actual.decoded[1] = Object.fromEntries(
          Object.entries(actual.decoded[1]).filter(([, v]) => v !== null),
        );
      const name = nameOf(c);
      deepStrictEqual(actual, expected[i], name + " differs between Blood and Distilled");
      console.log("matched", name);
    }
    equal(lines.length, 0, "Unexpected native calls");
    return cases.length;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.main) await differential();
