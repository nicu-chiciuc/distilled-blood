// Converters are upstream programs. Run them only at our pin or when the
// caller explicitly trusts the requested tag/commit. The produced SDK never
// executes a converter at request time.
import { createHash } from "node:crypto";
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { checkCached, convert, publish } from "./extract.ts";
import { commit, latest, repository } from "./snapshot.ts";
import { cache, catalog, git, revision as pinned, type Provider } from "./upstream.ts";
import { converterPaths, servicePaths } from "./upstream-worker.ts";

type Source = "converted" | "reused" | "cached";
type Entry = ReturnType<typeof checkCached> & { name: string; source: Source };
type Options = { repo?: string; root?: string; seed?: string };

// Match the whole SDK catalog in one pass. A new service directory cannot
// silently disappear because we didn't know which generator owned it.
export function declarations(repo: string, revision: string, providers: Provider[]) {
  const owners = new Map<string, string>();
  const result = new Map<string, string[]>();
  for (const p of providers) {
    if (!p.smithy) {
      if (!p.graphql) throw Error("Unknown generator " + p.name);
      continue;
    }
    result.set(p.name, []);
    for (const dir of servicePaths(p)) {
      if (owners.has(dir)) throw Error("Conflicting service directory " + dir);
      owners.set(dir, p.name);
    }
  }
  if (!result.size) return result;
  const lines = git(
    repo,
    "grep",
    "-o",
    "-E",
    "^export const [[:alnum:]_$]+: API\\.[[:alpha:]]+<",
    revision,
    "--",
    "packages/*/src/*.ts",
  );
  for (const line of lines.trim().split("\n")) {
    const match =
      /^[a-f0-9]+:(packages\/.+\/(?:unstable-)?services)\/([\w.-]+)\.ts:export const ([\w$]+): API\.(\w*OperationMethod)</.exec(
        line,
      );
    if (!match) throw Error("Unrecognized service export " + line);
    const [, dir, name, op, kind] = match;
    const owner = owners.get(dir);
    if (!owner) throw Error("No Smithy generator for " + dir);
    result
      .get(owner)!
      .push(
        name +
          (dir.endsWith("/unstable-services") ? ".unstable" : ".stable") +
          "#" +
          op +
          ":" +
          kind,
      );
  }
  for (const [provider, entries] of result)
    if (!entries.length) throw Error("No SDK declarations for " + provider);
  return result;
}

// A provider can be carried forward only when all of its converter inputs,
// operation modules, mirror pin and our extraction toolchain still match.
function converterKeys(repo: string, revision: string) {
  const tree = new Map<string, string>();
  for (const line of git(repo, "ls-tree", "-r", "-t", revision, "packages").split("\n")) {
    if (!line) continue;
    const [object, path] = line.split("\t");
    if (object.startsWith("120000 ")) throw Error("Unexpected symlink in upstream SDK " + path);
    tree.set(path, object);
  }
  const extractor = createHash("sha256").update(Bun.version);
  for (const file of [
    "native-sync.ts",
    "extract.ts",
    "upstream.ts",
    "upstream-worker.ts",
    "../bun.lock",
  ]) {
    extractor.update(readFileSync(join(import.meta.dir, file)));
  }
  const version = extractor.digest("hex");
  return (p: Provider) => {
    const files = [...converterPaths(p), ...servicePaths(p)].map((path) => [path, tree.get(path)]);
    return createHash("sha256")
      .update(JSON.stringify([version, p.name, p.mirror, files]))
      .digest("hex");
  };
}

function digest(dir: string) {
  const hash = createHash("sha256");
  for (const name of readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    hash
      .update(name)
      .update("\0")
      .update(readFileSync(join(dir, name)));
  }
  return hash.digest("hex");
}

const stamp = (dir: string) => join(dir, ".extract.lock");

function valid(dir: string, key: string) {
  const path = stamp(dir);
  if (!existsSync(path)) return false;
  const [saved, checksum] = readFileSync(path, "utf8").split("\n");
  return saved === key && checksum === digest(dir);
}

function reuse(src: string, dest: string, prior: string, revision: string) {
  mkdirSync(dest);
  for (const file of readdirSync(src).filter((f) => f.endsWith(".json"))) {
    const from = join(src, file),
      to = join(dest, file);
    if (prior === revision) copyFileSync(from, to, constants.COPYFILE_FICLONE);
    else {
      const model = JSON.parse(readFileSync(from, "utf8"));
      if (model.revision !== prior) throw Error("Mismatched cached revision for " + file);
      model.revision = revision;
      writeFileSync(to, JSON.stringify(model) + "\n");
    }
  }
}

export async function nativeSync(args: string[], options: Options = {}) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      latest: { type: "boolean" },
      ref: { type: "string" },
      check: { type: "boolean" },
      "trust-converters": { type: "boolean" },
      all: { type: "boolean" },
      refresh: { type: "boolean" },
    },
  });
  if (values.latest && values.ref) throw Error("Use --latest or --ref");
  if (values.all && positionals.length) throw Error("Use --all or provider names");
  const repo = options.repo ?? repository;
  const root = options.root ?? join(cache, "native");
  const seed = options.seed ?? join(cache, "models");
  const release = values.latest ? await latest() : undefined;
  const revision = commit(values.ref ?? (release ? "v" + release : pinned), repo);
  if (
    release &&
    JSON.parse(git(repo, "show", revision + ":packages/core/package.json")).version !== release
  )
    throw Error("Release tag and npm version disagree");
  const all = catalog(repo, revision, true);
  if (!all.length) throw Error("No upstream generators found");
  for (const name of positionals)
    if (!all.some((p) => p.name === name)) throw Error("Unknown provider " + name);
  const chosen = all.filter((p) => !positionals.length || positionals.includes(p.name));
  const providers = chosen.filter((p) => p.smithy).map((p) => p.name);
  const graphql = chosen.filter((p) => p.graphql).map((p) => p.name);
  const expected = declarations(repo, revision, all);
  const keyFor = converterKeys(repo, revision);
  const workspace = join(root, revision);
  const models = join(workspace, "models");
  mkdirSync(models, { recursive: true });
  mkdirSync(join(workspace, "logs"), { recursive: true });
  const old = readdirSync(root).filter((x) => /^[a-f0-9]{40}$/.test(x) && x !== revision);
  async function load(p: Provider): Promise<Entry> {
    const name = p.name;
    const key = keyFor(p);
    const dest = join(models, name);
    const inspect = (dir: string) => checkCached(p, dir, revision, expected.get(name)!);
    if (!values.refresh && valid(dest, key)) return { name, source: "cached", ...inspect(dest) };
    const tmp = mkdtempSync(join(workspace, ".extract-" + name + "-"));
    const out = join(tmp, "out");
    try {
      let source: Source = "converted";
      if (!values.refresh) {
        const prior = old.find((sha) => valid(join(root, sha, "models", name), key));
        const legacy = join(seed, name);
        if (prior) {
          reuse(join(root, prior, "models", name), out, prior, revision);
          source = "reused";
        } else if (revision === pinned && !existsSync(stamp(dest)) && existsSync(legacy)) {
          // The pre-sync cache is trusted only for its exact built-in pin.
          // Validate its SDK identity before accepting any files from it.
          reuse(legacy, out, pinned, revision);
          source = "reused";
        }
      }
      if (source === "converted") {
        if (revision !== pinned && !values["trust-converters"])
          throw Error(
            "Revision " +
              revision +
              " needs upstream converter execution. Review the revision and pass --trust-converters to allow this.",
          );
        await convert(repo, revision, p, tmp, join(workspace, "logs", name + ".log"));
      }
      const stats = inspect(out);
      writeFileSync(stamp(out), key + "\n" + digest(out) + "\n");
      publish(tmp, dest);
      return { name, source, ...stats };
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  const queue = chosen.filter((p) => p.smithy);
  const summary = new Map<string, Entry>();
  let failure: Error | undefined;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (queue.length && !failure) {
        const p = queue.shift()!;
        try {
          summary.set(p.name, await load(p));
        } catch (e) {
          failure ??= new Error(p.name + ": " + (e instanceof Error ? e.message : String(e)));
        }
      }
    }),
  );
  if (failure) throw failure;
  const entries = providers.map((name) => summary.get(name)!);
  const operations = entries.reduce((sum, p) => sum + p.operations, 0);
  const converted = entries.filter((p) => p.source === "converted").length;
  writeFileSync(
    join(workspace, positionals.length ? "selection.json" : "coverage.json"),
    JSON.stringify({ revision, providers: entries, operations, graphql }, null, 2) + "\n",
  );
  console.log(
    revision,
    operations,
    "Smithy operations matched,",
    providers.length,
    "generators,",
    converted,
    "converted,",
    graphql.length,
    "GraphQL clients",
  );
  return { repo, revision, models, check: !!values.check, providers, graphql };
}

if (import.meta.main) await nativeSync(process.argv.slice(2));
