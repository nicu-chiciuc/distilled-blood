// Execute pinned Distilled protocol examples against an independent Blood app.
// The fixture source stays pinned even when testing a different SDK revision.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { blood, load, render, writePackage } from "./generate.ts";
import { fetchHttp } from "./native-http.ts";
import { commit, repository } from "./snapshot.ts";
import { cache, git, revision } from "./upstream.ts";
import { Visitor, parseSync } from "oxc-parser";
import { adapter, googleUrls, nativeErrors, suites } from "../tests/protocol/adapter.ts";
import { queryExamples } from "../tests/protocol/query.ts";
import { equal } from "node:assert/strict";
import lock from "../sdk.lock.json";

const root = resolve(import.meta.dir, "..");
const example = join(root, "examples/blood-http");

function build(dir: string, sha: string) {
  const base = join(cache, "native", sha, "models");
  const google = existsSync(join(base, "google")) ? "google" : "gcp";
  const selected = [
    [
      google,
      "secretmanager_v1.stable",
      "getProjectsSecrets",
      "getProjectsLocationsSecrets",
      "listProjectsSecrets",
      "createProjectsSecrets",
      "deleteProjectsSecrets",
    ],
    [google, "drive_v3.stable", "createFiles"],
    [google, "retail_v2.stable", "getAttributesConfigProjectsLocationsCatalogs"],
    [google, "storage_v1.stable", "getObjects", "testIamPermissionsBuckets"],
    [google, "datastore_v1.stable", "allocateIdsProjects"],
    [google, "groupssettings_v1.stable", "getGroups"],
    [google, "serviceusage_v1beta1.unstable", "getServicesConsumerQuotaMetrics"],
    ["cloudflare", "kv.stable", "getNamespace", "listNamespaces"],
  ];
  const client = render(
    selected.map(([provider, resource, ...pick]) => ({
      model: load(provider, resource, base, sha),
      pick,
    })),
    sha,
  );
  const cwd = join(dir, "app");
  mkdirSync(cwd);
  writePackage(join(dir, "sdk"), client, "sdk", "workspace");
  copyFileSync(join(example, "workspace.blood"), join(dir, "workspace.blood"));
  copyFileSync(join(root, "packages/core/package.lock"), join(dir, "package.lock"));
  copyFileSync(join(example, "app/package.blood"), join(cwd, "package.blood"));
  copyFileSync(join(root, "tests/protocol/main.blood"), join(cwd, "main.blood"));
  fetchHttp(cwd, blood);
  const bin = join(dir, "client");
  execFileSync(blood, ["build", "-o", bin], { cwd, stdio: "inherit" });
  return { bin, google };
}

// Extract only reviewed callbacks from the fixed, trusted development pin.
// Never execute a test file taken from the candidate being checked.
function callbacks(provider: keyof typeof suites, source: string) {
  const suite = suites[provider];
  const helpers = new Map<string, string>();
  const tests = new Map<string, string>();
  const parsed = parseSync("protocol.test.ts", source);
  if (parsed.errors.length) throw Error("Could not parse " + provider + " protocol tests");
  for (const node of parsed.program.body) {
    if (node.type !== "VariableDeclaration") continue;
    const id = node.declarations[0]?.id;
    if (id?.type === "Identifier" && suite.helpers.some((n) => n === id.name))
      helpers.set(id.name, source.slice(node.start, node.end));
  }
  new Visitor({
    CallExpression(node) {
      if (node.callee.type !== "Identifier" || node.callee.name !== "test") return;
      const arg = node.arguments[0];
      if (arg?.type !== "Literal" || typeof arg.value !== "string") return;
      const title = arg.value;
      const key = suite.cases.find((prefix) => title.startsWith(prefix));
      if (!key) return;
      if (tests.has(key)) throw Error("Ambiguous upstream test: " + title);
      tests.set(key, source.slice(node.start, node.end));
    },
  }).visit(parsed.program);
  equal(helpers.size, suite.helpers.length, provider + " helpers changed");
  for (const key of suite.cases) if (!tests.has(key)) throw Error("Missing upstream test: " + key);
  const args = ["test", "expect", "run", "fakeGoogle", "succeed", ...suite.operations];
  return [
    "export default ({" + args.join(",") + "})=>{",
    ...helpers.values(),
    ...tests.values(),
    "}",
  ].join(";\n");
}

export async function protocol(sha = revision) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("Expected synced commit SHA");
  mkdirSync(cache, { recursive: true });
  commit(revision);
  const dir = mkdtempSync(join(cache, "protocol-"));
  try {
    const { bin, google } = build(dir, sha);
    const failures: unknown[] = [];
    const passed: string[] = [];
    for (const provider of ["google", "cloudflare"] as const) {
      const source = git(
        repository,
        "show",
        revision + ":packages/" + provider + "/test/protocol.test.ts",
      );
      const file = join(dir, provider + ".ts");
      writeFileSync(file, callbacks(provider, source));
      const tests: { name: string; run: () => Promise<void> }[] = [];
      (await import(file)).default(
        adapter(bin, provider, (name, run) => tests.push({ name, run })),
      );
      equal(tests.length, suites[provider].cases.length);
      for (const t of tests) {
        try {
          await t.run();
          passed.push(provider + " " + t.name);
          console.log("ok", provider, t.name);
        } catch (error) {
          console.error("FAILED", provider, t.name, error);
          failures.push(error);
        }
      }
    }
    console.log(passed.length, "upstream tests passed against", sha);
    if (failures.length) throw Error(failures.length + " failed upstream protocol tests");
    nativeErrors(bin);
    const urls = googleUrls(bin);
    console.log("Native error checks and", urls.length, "Google URL checks passed");
    const smithy = queryExamples(dir);
    const changedFixtures = [];
    for (const file of [
      "google/test/protocol.test.ts",
      "cloudflare/test/protocol.test.ts",
      "aws/test/protocol-tests/model.json",
    ]) {
      const hash = (id: string, name: string) =>
        git(repository, "ls-tree", id, "packages/" + name).split("\t")[0];
      const candidate = file.replace(/^google\//, google + "/");
      if (hash(sha, candidate) !== hash(revision, file)) changedFixtures.push(candidate);
    }
    if (changedFixtures.length) console.log("Upstream fixture changes to review", changedFixtures);
    return {
      revision: sha,
      fixtures: revision,
      changedFixtures,
      upstream: passed,
      nativeErrors: true,
      googleUrls: urls,
      smithy,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const args = process.argv.slice(2);
  if (!args.length) await protocol();
  else if (args.length === 1 && args[0] === "--release") await protocol(lock.revision);
  else if (args.length === 2 && args[0] === "--ref") await protocol(args[1]);
  else throw Error("Expected --release or --ref <synced commit SHA>");
}
