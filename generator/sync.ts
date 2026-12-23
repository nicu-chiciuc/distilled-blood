// Reconcile the whole catalog at a single immutable revision before publishing
// any generated packages. Selections never replace a complete release.
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { checkPackage } from "./check.ts";
import { publish } from "./extract.ts";
import { blood, generate } from "./generate.ts";
import { generateGraphql } from "./graphql.ts";
import { nativeSync } from "./native-sync.ts";
import { git } from "./upstream.ts";

const root = resolve(import.meta.dir, "..");
const lockPath = join(root, "sdk.lock.json");
const json = (file: string, value: unknown) =>
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");

// Replay runs against the staged revision. Keep its compiler evidence even
// when the protocol runner throws and the staging directory is removed.
export async function finishSnapshot(
  tmp: string,
  dest: string,
  summary: {
    check: boolean;
    smithy?: { failedModules: number };
    graphql: { provider: string; checked?: boolean }[];
  },
  replay?: () => Promise<unknown>,
) {
  const out = join(tmp, "out");
  const failure = dest + "-failure.json";
  const checks = () => JSON.parse(readFileSync(join(out, "all-checks.json"), "utf8"));
  if (summary.smithy?.failedModules || summary.graphql.some((c) => c.checked === false)) {
    json(failure, {
      ...summary,
      stage: "compiler",
      failed: summary.smithy
        ? checks().modules.filter((m: { checked?: boolean }) => m.checked === false)
        : [],
    });
    throw Error("Compiler checks failed. See " + failure);
  }
  if (replay) {
    try {
      json(join(out, "protocol.json"), await replay());
    } catch (error) {
      json(failure, {
        ...summary,
        stage: "protocol",
        error: error instanceof Error ? error.message : String(error),
        checks: summary.smithy ? checks() : undefined,
      });
      throw Error("Protocol checks failed. See " + failure, { cause: error });
    }
  }
  publish(tmp, dest);
  if (summary.check) rmSync(failure, { force: true });
}

export async function sync(args: string[]) {
  const accept = args.includes("--accept"),
    locked = args.includes("--release");
  if (locked && (args.includes("--latest") || args.includes("--ref")))
    throw Error("Choose one revision");
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  const replay = accept || args.includes("--protocol");
  const flags = args.filter((a) => !["--release", "--accept", "--protocol"].includes(a));
  if (locked) flags.push("--ref", lock.revision);
  const selection = flags.filter((a, i) => !a.startsWith("--") && flags[i - 1] !== "--ref").sort();
  if (accept && (selection.length || !flags.includes("--check") || !flags.includes("--latest")))
    throw Error("--accept requires a complete --latest --check run");
  if (replay && (selection.length || !flags.includes("--check")))
    throw Error("--protocol requires a complete --check run");
  const { repo, revision, models, check, providers, graphql } = await nativeSync(flags);
  const version = JSON.parse(git(repo, "show", revision + ":packages/core/package.json")).version;
  if (locked && lock.version !== version) throw Error("Release lock and tag disagree");
  const namespace = selection.length ? "selections" : "native";
  const base = join(root, "generated", namespace);
  const suffix = selection.length
    ? "-" + createHash("sha256").update(selection.join("\0")).digest("hex").slice(0, 12)
    : "";
  const name = revision + suffix;
  const dest = join(base, name);
  mkdirSync(base, { recursive: true });
  const tmp = mkdtempSync(join(base, "stage-"));
  const out = join(tmp, "out");
  mkdirSync(out);
  try {
    const clients = generateGraphql(repo, out, revision, graphql);
    const graph = [];
    for (const client of clients) {
      const result = check ? await checkPackage(join(out, "graphql", client.package), blood) : {};
      graph.push({ ...client, ...result });
    }
    const totals = providers.length
      ? await generate(["--all", ...(check ? ["--check"] : [])], {
          models,
          repo,
          revision,
          out,
          providers,
        })
      : undefined;
    const summary = { revision, version, selection, check, smithy: totals, graphql: graph };
    json(join(out, "summary.json"), summary);
    await finishSnapshot(
      tmp,
      dest,
      summary,
      replay
        ? async () => {
            const { protocol } = await import("./protocol.ts");
            return protocol(revision);
          }
        : undefined,
    );
    if (accept) json(lockPath, { version, revision });
    console.log(
      dest,
      "GraphQL roots",
      clients.reduce((n, c) => n + c.emitted, 0),
    );
    return dest;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (import.meta.main) await sync(process.argv.slice(2));
