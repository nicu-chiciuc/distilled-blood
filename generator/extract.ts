import {
  existsSync,
  readdirSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { checkOperations, reference } from "./upstream-worker";
import { cache, catalog, download, revision, type Provider } from "./upstream";

// Compare a cached catalog with the reference SDKs without fetching or executing upstream code.
export function checkCached(p: Provider, dest: string, revision: string, expected: string[]) {
  const actual: string[] = [];
  let unstable = 0;
  const files = readdirSync(dest).filter((f) => f.endsWith(".json"));
  for (const f of files) {
    const model = JSON.parse(readFileSync(join(dest, f), "utf8"));
    const key = model.resource + "." + model.tier;
    if (model.revision !== revision || model.provider !== p.name || key + ".json" !== f)
      throw new Error("Unexpected module " + f);
    for (const op of model.operations) {
      if (!op.uri || !op.method || !model.shapes[op.id])
        throw new Error("Incomplete operation " + op.id);
      actual.push(key + "#" + op.name + ":" + op.kind);
    }
    if (model.tier === "unstable") unstable += model.operations.length;
  }
  checkOperations(actual, expected);
  return { operations: actual.length, unstable, modules: files.length };
}

export async function convert(
  repo: string,
  revision: string,
  p: Provider,
  tmp: string,
  log: string,
) {
  await download(p, 96 * 1024 * 1024);
  writeFileSync(join(tmp, "provider.json"), JSON.stringify(p));
  const stdout = join(tmp, "stdout.log");
  const stderr = join(tmp, "stderr.log");
  const proc = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      join(import.meta.dir, "upstream-worker.ts"),
      repo,
      tmp,
      revision,
    ],
    {
      cwd: resolve(import.meta.dir, ".."),
      stdout: Bun.file(stdout),
      stderr: Bun.file(stderr),
      env: { PATH: process.env.PATH, HOME: tmp },
    },
  );
  const exit = await proc.exited;
  const out = readFileSync(stdout, "utf8");
  const err = readFileSync(stderr, "utf8");
  writeFileSync(log, out + err);
  if (exit !== 0 || !existsSync(join(tmp, "result.json")))
    throw new Error(
      (err || out)
        .trim()
        .split("\n")
        .find((l) => /^(error:|E[A-Z]+:)/.test(l))
        ?.slice(0, 230) ?? "Generator exited " + exit,
    );
  const stats = JSON.parse(readFileSync(join(tmp, "result.json"), "utf8"));
  return stats;
}

export function publish(tmp: string, dest: string) {
  if (existsSync(dest)) renameSync(dest, join(tmp, "old"));
  try {
    renameSync(join(tmp, "out"), dest);
  } catch (error) {
    if (existsSync(join(tmp, "old"))) renameSync(join(tmp, "old"), dest);
    throw error;
  }
}

if (import.meta.main) {
  const [repository, ...args] = process.argv.slice(2);
  if (!repository || !args.length)
    throw new Error(
      "Usage: bun generator/extract.ts <distilled-repo> <provider...|--all|--catalog|--verify>",
    );
  const repo = resolve(repository);
  const entries = catalog(repo);
  if (args.length > 1 && args.some((a) => a.startsWith("--")))
    throw new Error("Choose one mode or pass a list of providers");
  const verify = args[0] === "--verify";
  const all = args[0] === "--all" || verify;
  mkdirSync(join(cache, "models"), { recursive: true });
  mkdirSync(join(cache, "logs"), { recursive: true });
  const inventory = entries.map(({ files, ...p }) => p);
  writeFileSync(
    join(cache, "catalog.json"),
    JSON.stringify({ revision, providers: inventory }, null, 2) + "\n",
  );
  if (args[0] === "--catalog") {
    console.table(entries.map((p) => ({ name: p.name, smithy: p.smithy, graphql: p.graphql })));
    process.exit(0);
  }
  const chosen = all ? entries : entries.filter((p) => args.includes(p.name));
  for (const name of args)
    if (!all && !chosen.some((p) => p.name === name)) throw new Error("Unknown generator " + name);
  const outcomes: Record<
    string,
    | { status: "matched"; modules: number; operations: number; unstable: number }
    | { status: "unsupported" | "failed"; reason: string }
  > = {};
  let failed = 0;
  async function extract(p: Provider) {
    const tmp = mkdtempSync(join(cache, ".upstream-" + p.name + "-"));
    const dest = join(cache, "models", p.name);
    const log = join(cache, "logs", p.name + ".log");
    try {
      if (verify) {
        const stats = checkCached(p, dest, revision, reference(repo, p));
        outcomes[p.name] = { status: "matched", ...stats };
        console.log(p.name, stats.operations, "operations", stats.modules, "modules");
        return;
      }
      const stats = await convert(repo, revision, p, tmp, log);
      publish(tmp, dest);
      outcomes[p.name] = { status: "matched", ...stats };
      console.log(p.name, stats.operations, "operations", stats.modules, "modules");
    } catch (e) {
      failed++;
      const message = (e instanceof Error ? e.message : String(e)).replaceAll(tmp, "<temporary>");
      outcomes[p.name] = { status: "failed", reason: message };
      console.error(p.name, message);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  const queue = chosen.slice();
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (queue.length) {
        const p = queue.shift()!;
        if (p.smithy) await extract(p);
        else {
          if (!all) failed++;
          console.warn(p.name, "unsupported GraphQL generator");
          outcomes[p.name] = { status: "unsupported", reason: "GraphQL only" };
        }
      }
    }),
  );
  const providers = chosen.map((p) => ({ name: p.name, ...outcomes[p.name] }));
  writeFileSync(
    join(cache, all ? "coverage.json" : "last-extract.json"),
    JSON.stringify({ revision, providers }, null, 2) + "\n",
  );
  const matched = Object.values(outcomes).filter((x) => x.status === "matched").length;
  const unsupported = Object.values(outcomes).filter((x) => x.status === "unsupported").length;
  console.log(
    matched,
    "matched,",
    unsupported,
    "unsupported,",
    chosen.length - matched - unsupported,
    "failed",
  );
  if (failed) process.exitCode = 1;
}
