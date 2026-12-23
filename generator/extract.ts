import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkOperations } from "./upstream-worker";
import { download, type Provider } from "./upstream";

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
