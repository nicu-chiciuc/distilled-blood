import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { equal } from "node:assert/strict";
import { git } from "../../generator/upstream.ts";
import { repository } from "../../generator/snapshot.ts";

export const trusted = "ebc61927b9e227464cc09bad4ed161171bae63ed";
export type Trace = {
  input: { accountId: string; storeId: string; perPage?: number };
  exchanges: { path: string; status: number; body: string }[];
  names: string[];
};

export function paginationSuite(root: string): Trace[] {
  const source = (name: string) => git(repository, "show", trusted + ":" + name);
  const test = "packages/cloudflare/test/pagination.test.ts";
  mkdirSync(join(root, "packages/cloudflare/test"), { recursive: true });
  writeFileSync(join(root, test), source(test));
  writeFileSync(join(root, "vitest.config.ts"), source("vitest.config.ts"));
  for (const file of ["transport.ts", "secrets.ts"])
    copyFileSync(join(import.meta.dir, file), join(root, file));
  writeFileSync(
    join(root, "blood.config.ts"),
    `
 import upstream from "./vitest.config.ts";
 import {resolve} from "node:path";
 export default {
    ...upstream,
    resolve:{...upstream.resolve,alias:[{find:"../src/unstable-services/secrets_store.ts",replacement:resolve("secrets.ts")}]},
 };
 `,
  );
  for (const config of ["vitest", "blood"]) {
    console.log(config === "vitest" ? "Reference SDK" : "Native Blood SDK");
    execFileSync(
      "node",
      [
        join(import.meta.dir, "../../node_modules/vitest/vitest.mjs"),
        "run",
        "--config",
        config + ".config.ts",
        test,
      ],
      { cwd: root, stdio: "inherit", timeout: 60000 },
    );
  }
  const traces = readFileSync(join(root, "native.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Trace);
  equal(traces.length, 7, "every upstream test must drive the native SDK");
  return traces;
}
