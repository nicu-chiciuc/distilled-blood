// Write Blood declarations from Distilled's published source.
//
//   bun src/generate.ts [sdk ...]
import { readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { emit } from "./emit.ts";
import { operations } from "./operations.ts";

const sdks = resolve(import.meta.dirname, "../sdks");
for (const sdk of process.argv.length > 2 ? process.argv.slice(2) : readdirSync(sdks)) {
  const { operations: published } = await operations(sdk);
  for (const { namespace, api, data, refused } of emit(sdk, published)) {
    const service = namespace.split(".")[1]?.replace("r#", "") ?? "api";
    writeFileSync(join(sdks, sdk, service + ".blood"), api);
    writeFileSync(join(sdks, sdk, service + "_operations.blood"), data);
    for (const { name, why } of refused) console.log(`${sdk}: left out ${name} (${why})`);
  }
  for (const path of new Set(published.flatMap((o) => o.silent)))
    console.log(`${sdk}: whole or decimal unknown, declared as f64: ${path}`);
}
