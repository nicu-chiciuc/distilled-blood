// Run Distilled's test files, unmodified, against the Blood engine.
//
//   bun tests/upstream/run.ts [file ...]
//
// Each file runs on Distilled as published, then with Blood in place of its REST engine,
// then with two stubs in place of Blood. A stub answers every call alike: one always
// succeeds, one always fails. A test counts only if it passes on Distilled, reaches Blood,
// and fails on both stubs. One that a stub can pass says nothing about Blood.
//
// A test can need something this engine doesn't do yet. The engine then refuses and says
// what, and the test is listed as missing. Any other failure is a mistake in the engine.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { blood } from "../../src/blood.ts";
import { built, checkout } from "../../src/distilled.ts";

const repo = resolve(import.meta.dirname, "../..");
const files = process.argv.slice(2);
// Every test file of Distilled's that calls its REST engine and can run here.
if (!files.length) {
  const core = ["protocol", "protocol-rest", "response-validation", "retry", "retry-after"];
  const sdks = ["bunny", "coinflow", "dropbox", "fly-io", "iceberg", "motherduck", "onepassword"];
  files.push(
    ...core.map((name) => `packages/core/test/${name}.test.ts`),
    ...[...sdks, "resend"].map((name) => `packages/${name}/test/protocol.test.ts`),
    "packages/planetscale/test/service-token-access.test.ts",
    "packages/polymarket/test/signing.test.ts",
  );
}
const root = checkout([...new Set(["core", ...files.map((f) => f.split("/")[1])])]);
const bridge = join(built, "bridge");
execFileSync(blood, ["build", "bridge.main", "-o", bridge], { cwd: repo, stdio: "inherit" });

type Result = { name: string; status: string; why: string };
function vitest(env: Record<string, string>): Map<string, Result> {
  const report = join(built, "report.json");
  rmSync(report, { force: true });
  const args = ["run", "--config", join(import.meta.dirname, "vitest.config.ts"), ...files];
  const run = spawnSync(
    "node",
    [
      join(repo, "node_modules/vitest/vitest.mjs"),
      ...args,
      "--reporter=json",
      "--outputFile=" + report,
    ],
    {
      cwd: root,
      env: { ...process.env, DISTILLED: root, ...env },
      encoding: "utf8",
      timeout: 300000,
    },
  );
  if (!existsSync(report)) throw Error("Vitest did not run:\n" + run.stdout + run.stderr);
  const { testResults } = JSON.parse(readFileSync(report, "utf8"));
  const broken = testResults.filter((f: any) => !f.assertionResults.length);
  if (broken.length) throw Error(broken.map((f: any) => f.name + "\n" + f.message).join("\n"));
  return new Map(
    testResults.flatMap((f: any) =>
      f.assertionResults.map((t: any) => {
        const name = t.fullName.trim();
        return [name, { name, status: t.status, why: (t.failureMessages[0] ?? "").split("\n")[0] }];
      }),
    ),
  );
}

const log = join(built, "notes.jsonl");
writeFileSync(log, "");
// tests/faults only asks whether the tests that passed still do.
const passing = join(built, "passing.json");
if (process.env.AGAIN) {
  const now = vitest({ BRIDGE: bridge, NOTES: log });
  const before = JSON.parse(readFileSync(passing, "utf8")) as string[];
  process.exit(before.every((name) => now.get(name)?.status === "passed") ? 0 : 1);
}
const reference = vitest({});
const native = vitest({ BRIDGE: bridge, NOTES: log });
const unknown = { cause: "Unknown", status: 500, message: "", headers: {}, fields: {} };
const stubs = [
  {
    request: { method: "GET", url: "https://stub.test/", headers: {} },
    reply: { value: null, secrets: [] },
  },
  { request: { invalid: "stub", message: "" }, reply: { failure: unknown } },
].map((stub) => vitest({ BRIDGE: bridge, NOTES: "/dev/null", STUB: JSON.stringify(stub) }));
const reached = new Set<string>();
const missing = new Map<string, string>();
for (const line of readFileSync(log, "utf8").split("\n").filter(Boolean)) {
  const note = JSON.parse(line) as { test: string; missing?: string };
  const test = note.test.replaceAll(" > ", " ").trim();
  if (note.missing) missing.set(test, note.missing);
  else reached.add(test);
}
const valid = [...reference.values()].filter((t) => t.status === "passed");
const calling = valid.filter((t) => reached.has(t.name) || missing.has(t.name));
const about = calling.filter((t) => stubs.every((s) => s.get(t.name)?.status !== "passed"));
const failed = about.filter((t) => native.get(t.name)?.status !== "passed");
const wrong = failed.filter((t) => !missing.has(t.name));
for (const t of failed.filter((t) => !wrong.includes(t)))
  console.log(`– ${t.name}\n    missing: ${missing.get(t.name)}`);
for (const t of wrong)
  console.log("✗ " + t.name + "\n    " + native.get(t.name)?.why.slice(0, 220));
console.log(
  `\n${about.length - failed.length} of ${about.length} tests that judge the engine pass on Blood.`,
  `${failed.length - wrong.length} need something it lacks, ${wrong.length} are wrong.`,
  `Not counted: ${calling.length - about.length} that a stub passes, ${valid.length - calling.length} that never call it.`,
);
const kept = about.filter((t) => !failed.includes(t)).map((t) => t.name);
writeFileSync(passing, JSON.stringify(kept));
process.exit(wrong.length || !about.length ? 1 : 0);
