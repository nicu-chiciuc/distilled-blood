import { equal, ok, deepStrictEqual } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import {
  cpSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { blood, manifest } from "../../generator/generate.ts";
import { repository } from "../../generator/snapshot.ts";
import { cache, revision } from "../../generator/upstream.ts";
import { trusted } from "../vitest/run.ts";
import { generate, services } from "./services.ts";

const root = resolve(import.meta.dir, "../..");
const suite = "packages/aws/test/protocol-tests/protocol-tests.test.ts";
function prepare(dir: string) {
  const packages = ["core", "aws", "dev", "s3", "aws4signer", "upload"];
  const archive = join(dir, "reference.tar");
  execFileSync("git", [
    "-C",
    repository,
    "archive",
    "--output=" + archive,
    trusted,
    "--",
    "vitest.config.ts",
    ...packages.flatMap((p) => ["packages/" + p + "/src", "packages/" + p + "/package.json"]),
    "packages/aws/scripts",
    "packages/aws/test/protocol-tests",
    ":!packages/aws/src/services",
    ":!packages/aws/src/unstable-services",
  ]);
  execFileSync("tar", ["-xf", archive, "-C", dir]);
  const modules = join(dir, "node_modules/@distilled.cloud");
  mkdirSync(modules, { recursive: true });
  for (const pkg of packages) symlinkSync("../../packages/" + pkg, join(modules, pkg));
  // Observe the generator's own synthesized Unit shapes and renamed members.
  // Pass its return value through unchanged, including the TypeScript source.
  writeFileSync(
    join(dir, "capture.ts"),
    `
 import {writeFileSync} from "node:fs";
 import * as real from "./packages/dev/src/codegen/generator.ts";
 export * from "./packages/dev/src/codegen/generator.ts";
 export function generateService(model,spec){
   const result=real.generateService(model,spec);
   const id=Object.keys(model.shapes).find(id=>model.shapes[id].type==="service");
   writeFileSync(id.split("#")[1]+".json",JSON.stringify(model));
   return result;
 }
 `,
  );
  for (const name of ["check-native.ts", "transport.ts"])
    copyFileSync(join(root, "tests/vitest", name), join(dir, name));
  copyFileSync(join(root, "tests/vitest/aws.ts"), join(dir, "adapter.ts"));
  writeFileSync(
    join(dir, "api.ts"),
    `
 export * from "./packages/core/src/api.ts";
 import {Effect} from "effect";
 import {Credentials} from "./packages/aws/src/credentials.ts";
 import {Endpoint} from "./packages/aws/src/endpoint.ts";
 import {getAwsApiService} from "./packages/aws/src/traits.ts";
 import {bind} from "./adapter.ts";
 export const make=bind(Effect.flatten(Credentials),Effect.flatten(Endpoint),getAwsApiService);
 `,
  );
  for (const native of [false, true])
    writeFileSync(
      join(dir, native ? "native.config.ts" : "ref.config.ts"),
      `
 import config from "./vitest.config.ts";
 import {resolve} from "node:path";
 export default {...config,
   resolve:{...config.resolve,alias:{${native ? '"@distilled.cloud/core/api":resolve("api.ts")' : '"@distilled.cloud/dev/codegen/generator":resolve("capture.ts")'}}},
   test:{...config.test,${native ? 'setupFiles:[resolve("check-native.ts")]' : ""}}
 };
 `,
    );
}

function run(dir: string, which: "native" | "ref", pattern: string) {
  const output = join(dir, which + ".json");
  const result = spawnSync(
    "node",
    [
      join(root, "node_modules/vitest/vitest.mjs"),
      "run",
      suite,
      "--config",
      which + ".config.ts",
      "-t",
      pattern,
      "--reporter=json",
      "--outputFile",
      output,
    ],
    { cwd: dir, timeout: 120000, encoding: "utf8" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0 && !result.stdout.includes("JSON report"))
    throw Error(result.stderr || result.stdout);
  type Case = { fullName: string; status: string; failureMessages: string[] };
  const report: { testResults: { message: string; assertionResults: Case[] }[] } = JSON.parse(
    readFileSync(output, "utf8"),
  );
  const cases = report.testResults.flatMap((t) => t.assertionResults);
  if (result.status !== 0) {
    for (const t of report.testResults) if (t.message) console.error(t.message.slice(0, 600));
    for (const c of cases.filter((c) => c.status === "failed").slice(0, 10))
      console.error(c.fullName, c.failureMessages[0]?.slice(0, 290));
    throw Error(which + " failed: " + result.stderr.slice(0, 240));
  }
  const successes = cases.filter((t) => t.status === "passed").map((t) => t.fullName);
  equal(new Set(successes).size, successes.length);
  return new Set(successes);
}

function build(dir: string, reference: Set<string>) {
  const sdk = join(dir, "sdk"),
    cwd = join(sdk, "smithy");
  mkdirSync(cwd, { recursive: true });
  const { allowed, packages } = generate(dir, reference);
  for (const [src, dst] of [
    ["packages/core", "core"],
    ["packages/aws/src/runtime", "aws"],
    ["package.lock", "package.lock"],
    ["tests/smithy/main.blood", "smithy/main.blood"],
  ])
    cpSync(join(root, src), join(sdk, dst), {
      recursive: true,
      filter: (f) => !f.endsWith("/.blood"),
    });
  for (const pkg of packages)
    writeFileSync(join(sdk, pkg, "package.blood"), manifest(pkg, ["sdk", "aws"]));
  writeFileSync(join(cwd, "package.blood"), manifest("smithy", ["sdk", "aws", ...packages]));
  writeFileSync(
    join(sdk, "workspace.blood"),
    `Workspace {
   members: ${JSON.stringify(["core", "aws", ...packages, "smithy"])}
   grants: [Grant { via: ["http","tls"], caps: [.Fs] }, Grant { via: ["http","tls.io"], caps: [.Fs,.Net] }]
 }`,
  );
  execFileSync(blood, ["pkg", "fetch", "--frozen"], { cwd, timeout: 120000 });
  execFileSync(blood, ["build", "-o", join(dir, "client"), "smithy.main"], {
    cwd,
    timeout: 120000,
  });
  return allowed;
}

equal(revision, trusted, "Review new reference SDK before executing it");
const dir = mkdtempSync(join(cache, "smithy-"));
try {
  prepare(dir);
  const reference = run(dir, "ref", "^(" + services.join("|") + ") ");
  ok(reference.size >= 170);
  const allowed = build(dir, reference);
  ok(allowed.size >= 150, "Selected fewer AWS cases than at the audited pin");
  const escape = (s: string) => s.replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&");
  const native = run(
    dir,
    "native",
    "^(" + [...allowed].map((name) => escape(name.replace(" ", " > "))).join("|") + ")$",
  );
  deepStrictEqual(native, allowed);
  console.log(native.size, "unchanged Distilled AWS protocol tests passed on both SDKs");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
