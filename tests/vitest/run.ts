import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { type Assertion, fullName, pattern, selectedNames } from "./select.ts";
import { deepStrictEqual, ok } from "node:assert/strict";
import { git } from "../../generator/upstream.ts";
import { repository } from "../../generator/snapshot.ts";

export const trusted = "ebc61927b9e227464cc09bad4ed161171bae63ed";
export type Trace = {
  test: string;
  operation: string;
  input: { accountId: string; storeId: string; perPage?: number };
  exchanges: { path: string; status: number; body: string }[];
  names: string[];
};

const test = "packages/cloudflare/test/pagination.test.ts";
const protocol = "packages/cloudflare/test/protocol.test.ts";

function results(root: string, config: "vitest" | "blood") {
  const report: { testResults: { assertionResults: Assertion[] }[] } = JSON.parse(
    readFileSync(join(root, config + ".json"), "utf8"),
  );
  return report.testResults.flatMap((r) => r.assertionResults);
}

export function vitestArgs(root: string, config: "vitest" | "blood") {
  return [
    join(import.meta.dir, "../../node_modules/vitest/vitest.mjs"),
    "run",
    "--config",
    config + ".config.ts",
    test,
    protocol,
    ...(config === "blood" ? ["-t", pattern(selectedNames(results(root, "vitest")))] : []),
  ];
}

export function upstreamSuites(root: string): Trace[] {
  const source = (name: string) => git(repository, "show", trusted + ":" + name);
  mkdirSync(join(root, "packages/cloudflare/test"), { recursive: true });
  writeFileSync(join(root, test), source(test));
  const suite = source(protocol);
  writeFileSync(join(root, protocol), suite);
  writeFileSync(
    join(root, "api-adapter.ts"),
    `
    export * from "./packages/core/src/api.ts";
    import * as Effect from "effect/Effect";
    import {retryableKey} from "@distilled.cloud/core/category";
    import {ResponseValidation} from "@distilled.cloud/core/response-validation";
    import {Credentials} from "./packages/cloudflare/src/credentials.ts";
    import * as errors from "./packages/cloudflare/src/errors.ts";
    import {constructors} from "./cloudflare.ts";
    export const {make, makePaginated} = constructors(
      Effect.flatten(Credentials), Effect.service(ResponseValidation), errors, retryableKey
    );
  `,
  );
  writeFileSync(join(root, "vitest.config.ts"), source("vitest.config.ts"));
  for (const file of ["transport.ts", "cloudflare.ts", "operations.json", "check-native.ts"])
    copyFileSync(join(import.meta.dir, file), join(root, file));
  writeFileSync(
    join(root, "blood.config.ts"),
    `
 import upstream from "./vitest.config.ts";
 import {resolve} from "node:path";
 export default {
    ...upstream,
    resolve: { ...upstream.resolve, alias: [
      { find: "@distilled.cloud/core/api", replacement: resolve("api-adapter.ts") },
    ] },
    test: { ...upstream.test, setupFiles: [resolve("check-native.ts")] },
 };
 `,
  );
  for (const config of ["vitest", "blood"] as const) {
    console.log(config === "vitest" ? "Reference SDK" : "Native Blood SDK");
    execFileSync(
      "node",
      [
        ...vitestArgs(root, config),
        "--reporter=default",
        "--reporter=json",
        "--outputFile.json=" + config + ".json",
      ],
      { cwd: root, stdio: "inherit", timeout: 60000 },
    );
  }
  const reference = results(root, "vitest");
  const required = selectedNames(reference);
  const actual = results(root, "blood")
    .filter((t) => t.status === "passed")
    .map(fullName)
    .sort();
  deepStrictEqual(actual, required, "Blood did not pass the expected upstream cases");
  const hits = readFileSync(join(root, "calls.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s) as { test: string; operation: string });
  const traces = readFileSync(join(root, "native.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Trace);
  const calls = [...hits, ...traces];
  deepStrictEqual(
    [...new Set(calls.map((c) => c.test))].sort(),
    required,
    "Missing native evidence",
  );
  ok(
    required.length >= 50 && traces.length >= 7,
    "Coverage fell below the audited Cloudflare baseline",
  );
  console.log(
    `Cloudflare: ${required.length} of ${reference.length} cases passed against both SDKs`,
  );
  for (const op of new Set(calls.map((c) => c.operation))) {
    const matching = calls.filter((c) => c.operation === op);
    console.log(op, new Set(matching.map((c) => c.test)).size, "distinct upstream cases");
  }
  return traces;
}
