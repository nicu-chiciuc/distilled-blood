import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { revision } from "./upstream.ts";
import type { GraphqlStats } from "./graphql.ts";

type Row = {
  provider: string;
  key: string;
  count: number;
  emitted: number;
  documents: number;
  unmatched: number;
  checked?: boolean;
};
type Client = GraphqlStats & { checked: boolean };
type Operation = {
  fn?: string;
  name: string;
  skipped?: string;
  documents?: string[];
  unmatched?: string[];
};
const root = resolve(import.meta.dir, "..");
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const number = (n: number) => n.toLocaleString("en-US");
const lock = read(join(root, "sdk.lock.json"));

function behavior(dir: string, sha: string) {
  const path = join(dir, "protocol.json");
  if (!existsSync(path)) return ["The upstream protocol suite was not run for this snapshot.", ""];
  const data: Awaited<ReturnType<typeof import("./protocol.ts").protocol>> = read(path);
  if (
    data.revision !== sha ||
    !data.nativeErrors ||
    !data.upstream.length ||
    !data.smithy.passed.length
  )
    throw Error("Incomplete protocol results for " + sha);
  const requests = data.smithy.passed.filter((k) => k.includes("/Request/")).length;
  return [
    "## Offline protocol checks",
    "",
    `A separate Blood app passed ${data.upstream.length} Google and Cloudflare tests from [Distilled ${data.fixtures.slice(0, 10)}](https://github.com/alchemy-run/distilled/tree/${data.fixtures}). It also passed ${data.googleUrls.length} Google URL checks and native error checks. No live credentials were used.`,
    "",
    `Using the same generator on the pinned Smithy test services, ${requests} AWS Query and EC2 Query request comparisons and ${data.smithy.passed.length - requests} response comparisons passed. ${Object.keys(data.smithy.skipped).length} operation cases were skipped. These scenarios exercise shared protocol code and do not measure how many production operations work.`,
    "",
  ];
}

export function report(sha: string, release: boolean) {
  const dir = join(root, "generated", "native", sha);
  const summary = read(join(dir, "summary.json"));
  const checks = read(join(dir, "all-checks.json"));
  const graph: Client[] = summary.graphql;
  if (
    !summary.check ||
    summary.selection.length ||
    checks.revision !== sha ||
    summary.revision !== sha ||
    checks.totals.failedModules ||
    graph.some((c) => !c.checked) ||
    (release && summary.version !== lock.version)
  )
    throw Error("Expected a complete, checked snapshot at " + sha);
  const groups = new Map<string, number[]>(),
    reasons = new Map<string, number>();
  const totals = [0, 0, 0, 0, 0, 0];
  const skipped = [["Provider", "Module", "Operation", "First reason", "Detail"]];
  for (const r of checks.modules as Row[]) {
    const manifest = read(join(dir, "sdk", r.provider, r.key, "operations.json"));
    const ops: Operation[] = manifest.operations;
    if (
      manifest.revision !== sha ||
      r.count !== ops.length ||
      ops.filter((o) => o.fn).length !== r.emitted ||
      (r.emitted && !r.checked)
    )
      throw Error("Inconsistent package " + r.provider + " " + r.key);
    for (const o of ops) {
      if (!!o.fn === !!o.skipped) throw Error("Ambiguous operation status for " + o.name);
      if (o.skipped) {
        const why = o.skipped.split(":")[0];
        skipped.push([r.provider, r.key, o.name, why, o.skipped]);
        reasons.set(why, (reasons.get(why) ?? 0) + 1);
      }
    }
    const counts = [
      r.count,
      r.emitted,
      r.count - r.emitted,
      r.documents,
      r.unmatched,
      r.checked ? r.emitted : 0,
    ];
    const group = groups.get(r.provider) ?? totals.map(() => 0);
    counts.forEach((v, i) => {
      group[i] += v;
      totals[i] += v;
    });
    groups.set(r.provider, group);
  }
  if (totals[0] !== summary.smithy.operations || totals[5] !== summary.smithy.checked)
    throw Error("Snapshot totals disagree");
  const roots = graph.reduce((sum, g) => sum + g.emitted, 0);
  const lines = [
    release ? "# Published Distilled release" : "# Distilled development snapshot",
    "",
    "Generated from [Distilled " +
      (release ? "v" + summary.version : sha.slice(0, 10)) +
      "](https://github.com/alchemy-run/distilled/tree/" +
      sha +
      ").",
    "",
    "Blood 0.0.19 checked " +
      number(totals[5]) +
      " of " +
      number(totals[0]) +
      " ordinary SDK operations (" +
      ((totals[5] * 100) / totals[0]).toFixed(2) +
      "%) plus " +
      number(roots) +
      " GraphQL roots. The source scan matched " +
      number(checks.modules.length) +
      " service modules from " +
      groups.size +
      " Smithy generators. A compiler check establishes that the generated code type-checks. It does not test the remote service, credentials or exact wire behavior.",
    "",
    ...behavior(dir, sha),
    "## Service operations",
    "",
    "Each SDK declaration appears once. Skipped operations have a reason in their manifest and no function. Open data counts operations referencing a Smithy Document or additional properties. Unmatched counts operations with at least one unhandled error rule. Both columns overlap the emitted total. A custom response decoder may still reject data outside its schema. See the project guide for protocol restrictions.",
    "",
    ...(groups.has("modal")
      ? [
          "Modal uses one shared Blood gRPC package. Each counted method has a matching Distilled RPC path. The package exposes native Protobuf types and gRPC status errors. Additional methods in the schema mirror are excluded.",
          "",
        ]
      : []),
    "| Generator | Matched | Emitted | Skipped | Open data | Unmatched | Checked |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...[["**All**", totals] as const, ...groups].map(
      ([p, n]) => "| " + p + " | " + n.map(number).join(" | ") + " |",
    ),
    "",
    "## First reason for each skipped operation",
    "",
    "| Reason | Operations |",
    "| --- | ---: |",
    ...[...reasons]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([r, n]) => "| " + r.replaceAll("|", "\\|") + " | " + number(n) + " |"),
    "",
    "## GraphQL",
    "",
    "Composite results require a caller-provided selection and result type. Unknown inputs count schema paths explicitly declared unknown upstream. Unknown outputs count scalar roots declared unknown. These figures are separate from service operations.",
    "",
    "| Client | Queries | Mutations | Selections | Unknown inputs | Unknown outputs | Checked |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...graph.map(
      (g) =>
        "| " +
        g.package +
        " | " +
        [g.queries, g.mutations, g.dynamicSelections, g.dynamicInputs, g.dynamicOutputs, g.emitted]
          .map(number)
          .join(" | ") +
        " |",
    ),
    "",
  ];
  // Keep a filterable operation list with the verified snapshot. Preserve
  // the detailed diagnostic even when the table groups by reason.
  const cell = (text: string) => {
    const safe = /^[=+@\-\t\r]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  writeFileSync(
    join(dir, "skipped.csv"),
    skipped.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n",
  );
  writeFileSync(join(root, release ? "COMPATIBILITY.md" : "COVERAGE.md"), lines.join("\n"));
  console.log(lines[4]);
}
if (import.meta.main) {
  if (!process.argv.includes("--release")) report(revision, false);
  if (process.argv.includes("--release") || process.argv.includes("--both"))
    report(lock.revision, true);
}
