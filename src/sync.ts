import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { smoke } from "./smoke.ts";
import { auditBlood, auditExports } from "./audit.ts";
import { generateGraphql } from "./graphql.ts";
import { inventory, delta, totals, type Inventory } from "./inventory.ts";
import { commit, latest, releaseRoot, repository, unpack } from "./snapshot.ts";
import { catalog, git, cache } from "./upstream.ts";

const lock = join(import.meta.dir, "../sdk.lock.json");
const json = (file: string, data: unknown) =>
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function generatorId() {
  const files = [
    "bindings.ts",
    "contracts.ts",
    "graphql.ts",
    "inventory.ts",
    "model.ts",
    "snapshot.ts",
    "upstream.ts",
    "sync.ts",
    "../runtime/distilled.blood",
    "../runtime/graphql.blood",
    "../runtime/runtime.blood",
    "../runtime/json.blood",
    "../bun.lock",
  ];
  return digest(Buffer.concat(files.map((f) => readFileSync(join(import.meta.dir, f)))));
}

export function complete(root: string, rev: string) {
  const sdk: Inventory = JSON.parse(readFileSync(join(root, "inventory.json"), "utf8"));
  if (sdk.revision !== rev) throw Error("Unexpected inventory revision");
  // Count directly in Git as well. An absent or empty extracted module
  // must not disappear from both sides of the runtime export audit.
  const declared = git(
    repository,
    "grep",
    "-c",
    "-E",
    "^export const [[:alnum:]_$]+: API\\.[[:alpha:]]*OperationMethod<",
    rev,
    "--",
    "packages/*/src/*.ts",
  );
  const captured = new Map(sdk.modules.map((m) => [m.path, m.names.length]));
  for (const row of declared.trim().split("\n")) {
    const [, file, count] = row.split(":");
    const key = file.slice("packages/".length, -3);
    if (captured.get(key) !== Number(count)) throw Error("Operation count mismatch for " + file);
    captured.delete(key);
  }
  if (captured.size) throw Error("New SDK export format in " + captured.keys().next().value);
  const graphql = generateGraphql(repository, root, rev);
  const names = new Set(sdk.modules.map((m) => m.path.split("/")[0]));
  const providers = catalog(repository, rev);
  for (const p of providers) {
    if ((p.smithy || !p.graphql) && !names.has(p.name))
      throw Error("No SDK for generator " + p.name);
  }
  const summary = {
    revision: rev,
    generator: generatorId(),
    generators: providers.length,
    sdk: totals(sdk),
    graphql: graphql.map(({ provider, package: pkg, queries, mutations, emitted, fallbacks }) => ({
      provider,
      package: pkg,
      queries,
      mutations,
      emitted,
      fallbacks,
    })),
  };
  json(join(root, "summary.json"), summary);
  return summary;
}

function readInventory(root: string) {
  const sdk: Inventory = JSON.parse(readFileSync(join(root, "inventory.json"), "utf8"));
  for (const f of Array.from(
    new Bun.Glob("graphql/*/operations.json").scanSync({ cwd: root }),
  ).sort()) {
    const raw = readFileSync(join(root, f));
    const { operations, provider, source, revision } = JSON.parse(raw.toString());
    if (revision !== sdk.revision) throw Error("GraphQL version mismatch");
    sdk.modules.push({
      path: provider + "/" + source,
      hash: digest(readFileSync(join(root, "packages", provider, source))),
      names: operations
        .map((o: { field: string; operation: string }) => o.field + ":" + o.operation)
        .sort(),
      skipped: 0,
      partial: 0,
    });
  }
  return sdk;
}

async function materialize(rev: string) {
  const fingerprint = generatorId();
  const root = join(releaseRoot, rev);
  const file = join(root, "summary.json");
  if (existsSync(file)) {
    const cached = JSON.parse(readFileSync(file, "utf8"));
    if (cached.generator === generatorId() && cached.revision === rev) return root;
  }
  commit(rev);
  const temp = mkdtempSync(join(releaseRoot, ".stage-"));
  try {
    await unpack(repository, rev, temp);
    inventory(temp, rev);
    if (complete(temp, rev).generator !== fingerprint)
      throw Error("Generator changed during sync. Run again.");
    const old = temp + "-previous";
    if (existsSync(root)) renameSync(root, old);
    try {
      renameSync(temp, root);
    } catch (e) {
      if (existsSync(old)) renameSync(old, root);
      throw e;
    }
    rmSync(old, { recursive: true, force: true });
    return root;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function sync(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      latest: { type: "boolean" },
      ref: { type: "string" },
      check: { type: "boolean" },
      accept: { type: "boolean" },
    },
  });
  if (values.latest && values.ref) throw Error("Choose --latest or --ref");
  if (values.accept && !values.latest)
    throw Error("Only a published --latest release can be accepted");
  const previous = JSON.parse(readFileSync(lock, "utf8"));
  const version = values.latest ? await latest() : previous.version;
  mkdirSync(cache, { recursive: true });
  mkdirSync(releaseRoot, { recursive: true });
  const revision = commit(values.ref ?? (values.latest ? "v" + version : previous.revision));
  if (
    !values.ref &&
    JSON.parse(git(repository, "show", revision + ":packages/core/package.json")).version !==
      version
  )
    throw Error("Release tag and npm version disagree");
  if (!values.ref && version === previous.version && revision !== previous.revision)
    throw Error("The same version resolved to a different commit");
  const baseline = await materialize(previous.revision);
  const candidate = revision === previous.revision ? baseline : await materialize(revision);
  const summary = JSON.parse(readFileSync(join(candidate, "summary.json"), "utf8"));
  const changes = delta(readInventory(baseline), readInventory(candidate));
  json(join(candidate, "changes.json"), changes);
  console.log(
    candidate,
    summary.sdk,
    summary.generators,
    "root generators,",
    summary.graphql.reduce((n: number, p: { emitted: number }) => n + p.emitted, 0),
    "GraphQL roots",
  );
  console.log(
    changes.added.length,
    "added,",
    changes.removed.length,
    "removed,",
    changes.changedModules.length,
    "modified modules",
  );
  if (values.check || values.accept) {
    await auditExports(candidate);
    await smoke(candidate);
    await auditBlood(candidate);
  }
  if (values.accept && revision !== previous.revision) {
    const tmp = lock + "." + process.pid;
    json(tmp, { version, revision });
    renameSync(tmp, lock);
    console.log("Updated local release pin to", version);
  }
}

if (import.meta.main) await sync(process.argv.slice(2));
