import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { revision, cache } from "./upstream.ts";

interface Row {
  provider: string;
  key: string;
  count: number;
  emitted: number;
  partial: number;
  checked?: boolean;
}
interface Provider {
  name: string;
  status: string;
  operations?: number;
  reason?: string;
}
const root = resolve(import.meta.dir, "..");
function report<T>(path: string): T {
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (value.revision !== revision) throw Error("Stale report at " + path);
  return value;
}
const { providers } = report<{ providers: Provider[] }>(join(cache, "coverage.json"));
const { modules } = report<{ modules: Row[] }>(join(root, "generated", "all.json"));
const { modules: verified } = report<{ modules: Row[] }>(join(root, "generated", "checks.json"));
const checked = new Map(
  verified.filter((v) => v.checked).map((v) => [v.provider + "/" + v.key, v.emitted]),
);
const lines = [
  "# Standalone Smithy generator coverage",
  "",
  "Distilled [" +
    revision.slice(0, 10) +
    "](https://github.com/alchemy-run/distilled/tree/" +
    revision +
    ") · Blood 0.0.19",
  "",
  "Each row covers a root generator. Matched counts compare operation names, modules, stability and method kinds. Generated counts include partial bindings. Partial means the generator reported an omitted optional member or a JSON fallback. This flag cannot detect every protocol difference. Checked counts include only emitted functions in modules that passed the selected Blood checks. A zero in Checked can mean the module was outside the verification run.",
  "",
  "These figures do not measure live API compatibility. For GraphQL, nested APIs and SDK-backed clients including AWS and Tencent Cloud, see the [compatibility report](COMPATIBILITY.md).",
  "",
  "| Provider | Matched | Generated | Partial | Checked |",
  "| --- | ---: | ---: | ---: | ---: |",
];
const totals = [0, 0, 0, 0];
for (const p of providers) {
  if (p.status !== "matched") {
    lines.push(
      "| " +
        p.name +
        " | " +
        (p.reason === "GraphQL only" ? "GraphQL only" : "unavailable") +
        " | — | — | — |",
    );
    continue;
  }
  const rows = modules.filter((m) => m.provider === p.name);
  const sum = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
  const row = [
    sum((r) => r.count),
    sum((r) => r.emitted),
    sum((r) => r.partial),
    sum((r) => checked.get(r.provider + "/" + r.key) ?? 0),
  ];
  if (row[0] !== p.operations) throw Error("Generation incomplete for " + p.name);
  row.forEach((n, i) => (totals[i] += n));
  lines.push("| " + p.name + " | " + row.join(" | ") + " |");
}
lines.splice(10, 0, "| **Total** | " + totals.join(" | ") + " |");
writeFileSync(join(root, "COVERAGE.md"), lines.join("\n") + "\n");
console.log(lines[10]);
