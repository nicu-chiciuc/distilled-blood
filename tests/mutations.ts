// Negative controls for the test adapters. Break one SDK behavior at a time
// in a disposable workspace. A build error, timeout or unrelated failure is a failure of this check.
import { kvWire } from "./kv-wire.ts";
import { equal, ok, rejects } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { blood } from "../generator/generate.ts";
import { repository, unpack } from "../generator/snapshot.ts";
import { cache, revision } from "../generator/upstream.ts";
import { trusted, upstreamSuites, vitestArgs } from "./vitest/run.ts";

const kv = "packages/cloudflare/src/services/kv/api.blood";
const protocol = "packages/cloudflare/src/runtime/protocol.blood";
const authTest = "an API token sends a Bearer Authorization header";
type Mutation = {
  file: string;
  from: string;
  scope?: string;
  to: string;
  vitest?: [title: string, message: string];
  native?: string;
  wire?: string;
};
const mutations: Mutation[] = [
  {
    file: kv,
    from: 'sdk.Multipart.json(mut form, "metadata", v)',
    to: 'sdk.Multipart.json(mut form, "other", v)',
    wire: "putKey",
  },
  {
    file: kv,
    from: "if input.with_metadata ?? false {",
    to: "if !(input.with_metadata ?? false) {",
    native: "KV uses the input to distinguish",
  },
  {
    file: kv,
    from: 'cloudflare.number_header("GetKey", page, "expiration")?',
    to: 'cloudflare.number_header("GetKey", page, "expires")?',
    vitest: ["binary outputs stream the raw body", "to be 1700000000"],
  },
  {
    file: protocol,
    from: 'field: .Some(move name), expected: "declared field"',
    to: 'field: .Some("wrong"), expected: "declared field"',
    vitest: ["strict fails a payload key", "to match object"],
  },
  {
    file: kv,
    from: 'let path = "/accounts/{account_id}/storage/kv/namespaces/',
    to: 'let path = "/accounts/{account_id}/storage/kv/wrong/',
    scope: "GetNamespaceRequest",
    vitest: [authTest, "AssertionError: expected 'https://api.cloudflare.com"],
  },
  {
    file: protocol,
    from: 'authorization: "Bearer $token"',
    to: 'authorization: "Basic $token"',
    vitest: [authTest, "expected 'Basic cf-token' to be 'Bearer cf-token'"],
  },
  {
    file: "packages/core/blood_http.blood",
    from: 'req.headers.set("Authorization", client.authorization)',
    to: 'req.headers.set("Authorization", "dropped token")',
    vitest: [authTest, "expected 'dropped token' to be 'Bearer cf-token'"],
  },
  {
    file: kv,
    scope: "ModelGetNamespaceResponse",
    from: 'depth, "title", start',
    to: 'depth, "id", start',
    vitest: ["struct outputs are read", "to deeply equal"],
  },
  {
    file: protocol,
    from: "retry_after_secs: sdk.retry_after_secs(res)",
    to: "retry_after_secs: .Some(99)",
    vitest: ["971 inside HTTP 200", "expected 99 to be 7"],
  },
  {
    file: protocol,
    from: 'code == 10001 && text.contains("internal error")',
    to: "code == 10001",
    vitest: ["10001 is Forbidden", "expected true to be false"],
  },
  {
    file: "packages/cloudflare/src/runtime/pagination.blood",
    from: "std.u64.saturating_add(state.seen, count) >= total",
    to: "total >= count",
    vitest: ["keeps paging past a short page", "expected [ 1 ] to deeply equal [ 1, 2, 3 ]"],
  },
  {
    file: kv,
    from: "fail GetNamespaceError.NamespaceNotFound(move e)",
    to: "fail cloudflare.Service.Api(move e)",
    vitest: ["success:false inside HTTP 200", "Unexpected native error Service.Api"],
    native: "KV returns a typed NamespaceNotFound",
  },
  {
    file: kv,
    scope: "ModelGetNamespaceResponse",
    from: 'v.r#supports_url_encoding, "supports_url_encoding"',
    to: 'v.r#supports_url_encoding, "supportsUrlEncoding"',
    vitest: ["struct outputs are read", "Unexpected native field supportsUrlEncoding"],
    native: "KV preserves a false optional flag",
  },
  {
    file: "packages/core/policy.blood",
    from: "attempts() -> u64 { 3 }",
    to: "attempts() -> u64 { 1 }",
    native: "a transient 10001 waits for Retry-After",
  },
  {
    file: "packages/cloudflare/src/runtime/pagination.blood",
    from: "if state.done { return false }",
    to: "if state.done { return false }\n    if state.per_page is .Some(n) && count < n { state.done = true; return true }",
    native: "a caller-supplied page size cannot end a listing",
  },
];

equal(revision, trusted, "Review new reference SDK before executing it");
const dir = mkdtempSync(join(cache, "mutations-"));
const sdk = join(dir, "sdk");
const ref = join(dir, "reference");
const cwd = join(sdk, "tests/replay");
const build = () =>
  execFileSync(blood, ["build", "-o", join(dir, "replay"), "replay.main"], {
    cwd,
    timeout: 120000,
  });

async function checkWire() {
  const executable = join(dir, "kv-life");
  execFileSync(blood, ["build", "-o", executable, "kv_live.main"], {
    cwd: join(sdk, "tests/live"),
    timeout: 120000,
  });
  await kvWire(executable, ref);
}

function nativeTests(title?: string) {
  const run = spawnSync(blood, ["test", "--engine", "native", "--json"], {
    cwd: join(sdk, "tests/native"),
    encoding: "utf8",
    timeout: 120000,
  });
  equal(run.status, title ? 1 : 0, run.error?.message || run.stderr || title);
  const report: {
    executed: number;
    refused: number;
    passed: number;
    ok: boolean;
    choices: { name: string; observation: { stop: string } }[];
  } = JSON.parse(run.stdout);
  ok(report.executed >= 20 && report.refused === 0);
  if (!title) return ok(report.ok && report.passed === report.executed);
  const failed = report.choices.filter((c) => c.observation.stop === "Failed").map((c) => c.name);
  ok(
    failed.some((name) => name.startsWith("conformance." + title)),
    "Expected " + title + ", got " + failed.join(", "),
  );
  console.log("Blood caught:", title);
}

function upstreamTests([title, message]: NonNullable<Mutation["vitest"]>) {
  build();
  const output = join(dir, "report.json");
  rmSync(output, { force: true });
  const run = spawnSync(
    "node",
    [...vitestArgs(ref, "blood"), "--reporter=json", "--outputFile", output],
    { cwd: ref, encoding: "utf8", timeout: 60000 },
  );
  equal(run.status, 1, run.error?.message || run.stderr || title);
  type Assertion = { title: string; status: string; failureMessages: (string | null)[] };
  const report: { testResults: { assertionResults: Assertion[] }[] } = JSON.parse(
    readFileSync(output, "utf8"),
  );
  const failures = report.testResults
    .flatMap((test) => test.assertionResults)
    .filter((a) => a.status === "failed" && a.title.startsWith(title));
  ok(
    failures.some((a) => a.failureMessages.some((m) => m?.includes(message))),
    "Expected " +
      title +
      " / " +
      message +
      ", got " +
      failures.map((a) => a.failureMessages[0]?.slice(0, 350)),
  );
  console.log("Vitest caught:", title, "/", message);
}

try {
  for (const path of [
    "workspace.blood",
    "package.lock",
    "packages",
    "examples/zones",
    "tests/native",
    "tests/live",
    "tests/replay",
  ]) {
    cpSync(join(import.meta.dir, "..", path), join(sdk, path), {
      recursive: true,
      filter: (path) => basename(path) !== ".blood",
    });
  }
  execFileSync(blood, ["pkg", "fetch", "--frozen"], { cwd, timeout: 120000 });
  build();
  await unpack(repository, trusted, ref, ["core", "cloudflare", "s3"]);
  upstreamSuites(ref);
  await checkWire();
  nativeTests();
  for (const { file, from, to, vitest, native, scope, wire } of mutations) {
    const path = join(sdk, file);
    const source = readFileSync(path, "utf8");
    const start = scope ? source.indexOf("pub struct " + scope + " {") : 0;
    ok(start >= 0);
    const end = scope
      ? source.indexOf(scope.endsWith("Request") ? "\npub enum " : "\npub ", start + 1)
      : source.length;
    const region = source.slice(start, end < 0 ? undefined : end);
    equal(region.split(from).length, 2, "Expected one mutation site for " + from);
    ok(vitest || native || wire);
    writeFileSync(
      path,
      source.replace(region, () => region.replace(from, () => to)),
    );
    try {
      if (vitest) upstreamTests(vitest);
      if (native) nativeTests(native);
      if (wire) {
        await rejects(checkWire, { message: "KV request mismatch at " + wire });
        console.log("Distilled request comparison caught:", wire);
      }
    } finally {
      writeFileSync(path, source);
    }
  }
  console.log("Detected all", mutations.length, "deliberate SDK regressions");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
