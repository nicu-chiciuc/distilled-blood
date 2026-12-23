import { existsSync, mkdirSync, renameSync, rmSync, readFileSync } from "node:fs";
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
  // Some packages publish several independent SDKs under src/<subpath>.
  nested?: { package: string; path: string };
};

export function git(repo: string, ...args: string[]) {
  const { stdout, stderr, exitCode } = Bun.spawnSync(["git", "-C", repo, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (exitCode !== 0) {
    const message = stderr.toString().trim() || "git " + args[0] + " failed";
    throw Object.assign(Error(message), { status: exitCode });
  }
  if (stdout.length || !["rev-parse", "grep", "ls-tree", "show"].includes(args[0]))
    return stdout.toString();
  // Bun 1.3 sometimes returns a successful empty pipe when many descriptors
  // are open (including during bun test discovery). Retry read-only commands
  // against a regular file so a missing stream cannot truncate the catalog.
  mkdirSync(cache, { recursive: true });
  const path = join(cache, ".git-output-" + crypto.randomUUID());
  try {
    const retry = Bun.spawnSync(["git", "-C", repo, ...args], {
      stdout: Bun.file(path),
      stderr: "pipe",
    });
    if (retry.exitCode !== 0) throw Error("git " + args[0] + " retry failed");
    return readFileSync(path, "utf8");
  } finally {
    rmSync(path, { force: true });
  }
}

function generators(repo: string, revision: string, needle: string) {
  try {
    return new Set(
      git(repo, "grep", "-l", "-F", needle, revision, "--", "packages/*/scripts/*.ts")
        .trim()
        .split("\n")
        .map((line) => line.slice(revision.length + 1)),
    );
  } catch (e) {
    if ((e as { status?: number }).status === 1) return new Set<string>();
    throw e;
  }
}

// Inspect immutable git objects only. The user's checkout may be on a different branch.
export function catalog(repo: string, revision: string = pinned, nested = false): Provider[] {
  const providers = new Map<string, Provider>();
  const generate = generators(repo, revision, "runGeneratorCli(");
  const graphql = generators(repo, revision, "generateGraphQLClient(");
  for (const entry of git(repo, "ls-tree", "-r", revision, "packages").split("\n")) {
    const match = /^(\d+) \w+ (\w+)\tpackages\/([\w-]+)\/(.+)$/.exec(entry);
    if (!match) continue;
    const [, mode, hash, name, path] = match;
    let p = providers.get(name);
    if (!p) {
      p = {
        name,
        smithy: generate.has("packages/" + name + "/scripts/generate.ts"),
        graphql: [...graphql].some((file) => file.startsWith("packages/" + name + "/scripts/")),
        files: [],
      };
      providers.set(name, p);
    }
    if (mode === "160000" && /^specs\/spec-mirror-[\w-]+$/.test(path)) {
      if (p.mirror && (p.smithy || p.graphql)) throw Error("Multiple spec mirrors for " + name);
      p.mirror = { name: path.slice(6), pin: hash };
    }
    p.files.push(path);
  }
  const result = Array.from(providers.values()).filter(
    (p) => p.graphql || p.files.includes("scripts/generate.ts"),
  );
  if (nested) {
    const used = new Set(result.map((p) => p.name));
    for (const file of generate) {
      const m = /^packages\/([\w-]+)\/scripts\/([\w-]+(?:\/[\w-]+)*)\/generate\.ts$/.exec(file);
      if (!m) {
        if (!/^packages\/[\w-]+\/scripts\/generate\.ts$/.test(file))
          throw Error("Unknown converter location " + file);
        continue;
      }
      const [, pkg, path] = m;
      const parent = providers.get(pkg)!;
      const name = pkg + "-" + path.replaceAll("/", "-");
      if (used.has(name)) throw Error("Duplicate provider name " + name);
      used.add(name);
      result.push({
        ...parent,
        name,
        smithy: true,
        graphql: false,
        nested: { package: pkg, path },
      });
    }
  }
  return result;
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
  const temp = dest + "." + crypto.randomUUID() + ".tmp";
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
