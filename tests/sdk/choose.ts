// Choose the operations that tests/sdk/operations.ts runs, from every SDK of Distilled's: a few
// that have every kind of thing all of them have. An SDK can have a protocol of its own. Its
// operations are still data that the engine has to follow.
//
//   node --conditions=bun --max-old-space-size=16000 tests/sdk/choose.ts
//
// Run it when the Distilled revision or tests/sdk/few.ts changes.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Undescribed } from "../../src/describe.ts";
import { checkout, packages } from "../../src/distilled.ts";
import { live } from "../../src/operations.ts";
import { few } from "./few.ts";

// These two are too large to load.
const sdks = packages().filter((name) => !["elasticsearch", "opensearch"].includes(name));
checkout(sdks);
const refused: Record<string, number> = {};
const described = [];
for (const sdk of sdks.filter((name) => name !== "core"))
  for (const operation of await live([sdk])) {
    try {
      const op = operation.describe();
      if (op.types.some((type) => type.bytes)) throw new Undescribed("a download");
      const { method } = op.http as { method: string };
      const bodied = (op.types[op.input] as any).members.some((m: any) =>
        /Body/.test(m.at ?? "Body"),
      );
      if (/GET|HEAD/.test(method) && bodied) throw new Undescribed("a GET that fetch can't send");
      described.push({ ...operation, op });
    } catch (error) {
      if (!(error instanceof Undescribed)) throw error;
      refused[error.message] = (refused[error.message] ?? 0) + 1;
    }
  }
const chosen = few(described, ({ op }) => op).map(({ file, name }) => `${file} ${name}`);
writeFileSync(
  join(dirname(import.meta.filename), "operations.txt"),
  chosen.sort().join("\n") + "\n",
);
console.log(`${chosen.length} of ${described.length} operations, from ${sdks.length - 1} SDKs.`);
console.log("Not described:", refused);
