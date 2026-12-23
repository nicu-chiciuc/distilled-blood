import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Inventory } from "./inventory.ts";
import { releaseRoot } from "./snapshot.ts";
import { revision } from "./upstream.ts";
import lock from "../sdk.lock.json";

const read = (root: string, name: string) =>
  JSON.parse(readFileSync(join(root, name + ".json"), "utf8"));
const count = (n: number) => n.toLocaleString("en-US");
const lines = [
  "# Distilled compatibility",
  "",
  "Generated from the upstream TypeScript services and GraphQL clients. A runtime export match checks names and callable shapes. The Blood check covers the largest module in each service tree and every GraphQL package. Neither check measures live API parity.",
  "",
  "SDK calls use an explicit Bun host running the matching Distilled code. GraphQL calls use Blood’s HTTP transport. The standalone Smithy generator has a separate coverage report.",
  "",
];
for (const sha of new Set([lock.revision, revision])) {
  const root = join(releaseRoot, sha);
  const s = read(root, "summary"),
    checks = read(root, "checks"),
    audited = read(root, "exports");
  const inventory: Inventory = read(root, "inventory");
  if (
    [s, checks, audited, inventory].some((r) => r.revision !== sha) ||
    checks.failed ||
    audited.problems.length ||
    audited.modules !== inventory.modules.length
  )
    throw Error("Missing or failed checks for " + sha);
  const streamed = inventory.modules
    .flatMap((m) => m.names)
    .filter((n) => n.endsWith(":StreamingOperationMethod")).length;
  const roots = s.graphql.reduce((n: number, p: { emitted: number }) => n + p.emitted, 0);
  lines.push(
    "## [" +
      (sha === lock.revision ? "v" + lock.version : "Development snapshot") +
      " · " +
      sha.slice(0, 10) +
      "](https://github.com/alchemy-run/distilled/tree/" +
      sha +
      ")",
    "",
    "- " +
      s.generators +
      " root generators represented. Distilled ships some services in separate packages and some packages have multiple API trees.",
    "- " +
      count(s.sdk.emitted) +
      " Blood bindings from " +
      count(s.sdk.declarations) +
      " declarations. All " +
      count(audited.modules) +
      " service modules matched SDK runtime exports. " +
      streamed +
      " methods read a bounded prefix of an event stream.",
    "- " +
      count(s.sdk.partial) +
      " bindings have at least one reported fallback. Common cases include deep object graphs, unions, binary values and objects too wide for Blood’s JSON derive.",
    "- " +
      count(checks.checked) +
      " SDK bindings and " +
      count(checks.graphql) +
      " of " +
      count(roots) +
      " GraphQL root fields passed Blood checks in " +
      checks.modules +
      " packages.",
    "",
    "| GraphQL provider | Queries | Mutations | Generated |",
    "| --- | ---: | ---: | ---: |",
  );
  for (const g of s.graphql)
    lines.push("| " + [g.provider, g.queries, g.mutations, g.emitted].join(" | ") + " |");
  lines.push("");
}
writeFileSync(resolve(import.meta.dir, "../COMPATIBILITY.md"), lines.join("\n"));
