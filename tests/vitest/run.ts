import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { protocolTests } from "./select.ts";
import { ok } from "node:assert/strict";
import { git } from "../../generator/upstream.ts";
import { repository } from "../../generator/snapshot.ts";

export const trusted = "ebc61927b9e227464cc09bad4ed161171bae63ed";
export type Trace = {
  input: { accountId: string; storeId: string; perPage?: number };
  exchanges: { path: string; status: number; body: string }[];
  names: string[];
};

const test = "packages/cloudflare/test/pagination.test.ts";
const protocol = "packages/cloudflare/test/protocol.test.ts";

export function vitestArgs(root: string, config: "vitest" | "blood") {
  const protocolLines = protocolTests(readFileSync(join(root, protocol), "utf8"));
  return [
    join(import.meta.dir, "../../node_modules/vitest/vitest.mjs"),
    "run",
    "--config",
    config + ".config.ts",
    test,
    ...protocolLines.map((n) => protocol + ":" + n),
  ];
}

export function upstreamSuites(root: string): Trace[] {
  const source = (name: string) => git(repository, "show", trusted + ":" + name);
  mkdirSync(join(root, "packages/cloudflare/test"), { recursive: true });
  writeFileSync(join(root, test), source(test));
  const suite = source(protocol);
  writeFileSync(join(root, protocol), suite);
  writeFileSync(
    join(root, "kv-adapter.ts"),
    `
    import * as Effect from "effect/Effect";
    import {retryableKey} from "@distilled.cloud/core/category";
    import {Credentials} from "./packages/cloudflare/src/credentials.ts";
    import * as errors from "./packages/cloudflare/src/errors.ts";
    import {NamespaceNotFound,InvalidObjectIdentifier,KeyNotFound} from "./packages/cloudflare/src/services/kv.ts";
    import {bindNamespace} from "./kv.ts";
    export {NamespaceNotFound, KeyNotFound};
    export const getNamespace=bindNamespace(Effect.flatten(Credentials), {...errors, NamespaceNotFound,InvalidObjectIdentifier},retryableKey);
  `,
  );
  writeFileSync(join(root, "vitest.config.ts"), source("vitest.config.ts"));
  for (const file of ["transport.ts", "secrets.ts", "kv.ts", "check-native.ts"])
    copyFileSync(join(import.meta.dir, file), join(root, file));
  writeFileSync(
    join(root, "blood.config.ts"),
    `
 import upstream from "./vitest.config.ts";
 import {resolve} from "node:path";
 export default {
    ...upstream,
    resolve: { ...upstream.resolve, alias: [
      { find: "../src/services/kv.ts", replacement: resolve("kv-adapter.ts") },
      { find: "../src/unstable-services/secrets_store.ts", replacement: resolve("secrets.ts") },
    ] },
    test: { ...upstream.test, setupFiles: [resolve("check-native.ts")] },
 };
 `,
  );
  for (const config of ["vitest", "blood"] as const) {
    console.log(config === "vitest" ? "Reference SDK" : "Native Blood SDK");
    execFileSync("node", vitestArgs(root, config), { cwd: root, stdio: "inherit", timeout: 60000 });
  }
  const hits = readFileSync(join(root, "kv.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((s) => JSON.parse(s));
  ok(
    new Set(hits).size >= 31,
    "fewer distinct protocol tests reached Blood than at the audited pin",
  );
  console.log(new Set(hits).size, "distinct protocol tests made", hits.length, "native KV calls");
  const traces = readFileSync(join(root, "native.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Trace);
  ok(traces.length >= 7, "fewer pagination traces than at the audited pin");
  return traces;
}
