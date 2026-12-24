// The Blood compiler this repository is checked with.
//
//   bun src/blood.ts check
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { cache } from "./distilled.ts";

export const version = "0.0.22";
export const blood = process.env.BLOOD_BIN ?? join(cache, "blood-" + version, "blood");

if (import.meta.main)
  process.exit(spawnSync(blood, process.argv.slice(2), { stdio: "inherit" }).status ?? 1);
