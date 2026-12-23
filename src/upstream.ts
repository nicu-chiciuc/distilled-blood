import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

export const revision = "ebc61927b9e227464cc09bad4ed161171bae63ed";
const pinned = revision;
export const cache = resolve(import.meta.dir, "../.cache");
export type Provider = {
  name: string;
  smithy: boolean;
  graphql: boolean;
  mirror?: { name: string; pin: string };
  files: string[];
};

export function git(repo: string, ...args: string[]) {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}

// Inspect immutable git objects only. The user's checkout may be on a different branch.
export function catalog(repo: string, revision: string = pinned): Provider[] {
  const providers = new Map<string, Provider>();
  const generate = git(
    repo,
    "grep",
    "-l",
    "-F",
    "runGeneratorCli(",
    revision,
    "--",
    "packages/*/scripts/generate.ts",
  );
  const graphql = git(
    repo,
    "grep",
    "-l",
    "-F",
    "generateGraphQLClient(",
    revision,
    "--",
    "packages/*/scripts/*.ts",
  );
  for (const entry of git(repo, "ls-tree", "-r", revision, "packages").split("\n")) {
    const match = /^(\d+) \w+ (\w+)\tpackages\/([\w-]+)\/(.+)$/.exec(entry);
    if (!match) continue;
    const [, mode, hash, name, path] = match;
    let p = providers.get(name);
    if (!p) {
      p = {
        name,
        smithy: generate.includes(":packages/" + name + "/scripts/generate.ts"),
        graphql: graphql.includes(":packages/" + name + "/scripts/"),
        files: [],
      };
      providers.set(name, p);
    }
    if (mode === "160000" && /^specs\/spec-mirror-[\w-]+$/.test(path))
      p.mirror = { name: path.slice(6), pin: hash };
    p.files.push(path);
  }
  return Array.from(providers.values()).filter((p) => p.files.includes("scripts/generate.ts"));
}

export function archivePath(mirror: NonNullable<Provider["mirror"]>) {
  return join(cache, "sources", mirror.name + "-" + mirror.pin + ".tar.gz");
}

export async function download(p: Provider, limit: number) {
  if (!p.mirror) return 0;
  const { name, pin } = p.mirror;
  const dest = archivePath(p.mirror);
  if (existsSync(dest)) return 0;
  if (limit <= 0) throw new Error("Download budget exhausted");
  mkdirSync(join(cache, "sources"), { recursive: true });
  const temp = dest + "." + process.pid + ".tmp";
  const url = "https://codeload.github.com/distilled-mirror/" + name + "/tar.gz/" + pin;
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok || !response.body) throw new Error(name + " HTTP " + response.status);
  let count = 0;
  const sink = Bun.file(temp).writer();
  try {
    for await (const chunk of response.body) {
      count += chunk.byteLength;
      if (count > limit) throw new Error(name + " exceeds download budget");
      sink.write(chunk);
    }
    await sink.end();
    renameSync(temp, dest);
    return count;
  } finally {
    if (existsSync(temp)) {
      await sink.end();
      rmSync(temp);
    }
  }
}
