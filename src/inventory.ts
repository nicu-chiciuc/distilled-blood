import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { servicePath, writeBindings } from "./bindings.ts";

export interface Inventory {
  revision: string;
  modules: Array<{ path: string; hash: string; names: string[]; partial: number; skipped: number }>;
}

export function inventory(root: string, revision: string) {
  const modules: Inventory["modules"] = [];
  const base = join(root, "packages");
  const files = Array.from(new Bun.Glob("**/*.ts").scanSync({ cwd: base })).sort();
  for (const file of files) {
    const path = file.slice(0, -3);
    if (!servicePath.test(path)) {
      if (
        /^export const [\w$]+:\s*API\.\w*OperationMethod</m.test(
          readFileSync(join(base, file), "utf8"),
        )
      )
        throw Error("Unrecognized module location " + file);
      continue;
    }
    const ops = writeBindings(root, revision, path);
    if (!ops.length) continue;
    modules.push({
      path,
      hash: createHash("sha256")
        .update(readFileSync(join(base, file)))
        .digest("hex"),
      names: ops.map((o) => o.name + ":" + o.kind).sort(),
      partial: ops.filter((o) => o.fallbacks.length && "fn" in o).length,
      skipped: ops.filter((o) => "skipped" in o).length,
    });
    if (modules.length % 500 === 0) console.log(modules.length, "service modules generated");
  }
  if (!modules.length) throw Error("No Distilled operation declarations found");
  const report = { revision, modules };
  writeFileSync(join(root, "inventory.json"), JSON.stringify(report) + "\n");
  return report;
}

export function totals({ modules }: Inventory) {
  const declarations = modules.reduce((sum, m) => sum + m.names.length, 0);
  const skipped = modules.reduce((sum, m) => sum + m.skipped, 0);
  return {
    packages: new Set(modules.map((m) => m.path.split("/")[0])).size,
    modules: modules.length,
    declarations,
    emitted: declarations - skipped,
    skipped,
    partial: modules.reduce((sum, m) => sum + m.partial, 0),
  };
}

export function delta(before: Inventory, after: Inventory) {
  const keys = (catalog: Inventory) =>
    new Set(catalog.modules.flatMap((m) => m.names.map((n) => m.path + "#" + n)));
  const old = keys(before),
    next = keys(after);
  const hashes = new Map(before.modules.map((m) => [m.path, m.hash]));
  return {
    from: before.revision,
    to: after.revision,
    added: [...next].filter((k) => !old.has(k)),
    removed: [...old].filter((k) => !next.has(k)),
    changedModules: after.modules
      .filter((m) => hashes.has(m.path) && hashes.get(m.path) !== m.hash)
      .map((m) => m.path),
  };
}
