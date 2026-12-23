import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { cache, git } from "./upstream.ts";

const remote = "https://github.com/alchemy-run/distilled.git";

export const releaseRoot = resolve(import.meta.dir, "../generated/releases");
export const repository = resolve(process.env.DISTILLED_REPO ?? join(cache, "distilled.git"));

export async function latest() {
  const res = await fetch("https://registry.npmjs.org/@distilled.cloud%2fcore/latest", {
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw Error("npm returned " + res.status);
  const { version } = (await res.json()) as { version: string };
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw Error("Invalid published version");
  return version;
}

export function commit(ref: string) {
  if (!/^(?:[a-f0-9]{40}|v\d+\.\d+\.\d+(?:-[\w.-]+)?)$/.test(ref))
    throw Error("Expected a release tag or full commit SHA");
  if (!existsSync(repository) && !process.env.DISTILLED_REPO)
    execFileSync("git", ["init", "--bare", repository]);
  const resolveCommit = (id: string) =>
    git(repository, "rev-parse", "--verify", "--quiet", id + "^{commit}").trim();
  try {
    return resolveCommit(ref);
  } catch {
    if (process.env.DISTILLED_REPO) throw Error("Missing revision in DISTILLED_REPO: " + ref);
    const target = ref.startsWith("v") ? "refs/tags/" + ref + ":refs/tags/" + ref : ref;
    git(repository, "fetch", "--no-tags", "--depth=1", remote, target);
    return resolveCommit(ref);
  }
}

// Read the generated TS SDKs exactly as shipped in git. Never run upstream
// installation hooks or converters to produce a compatibility snapshot.
export async function unpack(repo: string, revision: string, root: string) {
  const tree = git(repo, "ls-tree", "-r", revision, "packages");
  if (/^120000 .*\tpackages\/[^/]+\/(?:src\/|package\.json)/m.test(tree))
    throw Error("Symlink in upstream SDK sources");
  mkdirSync(root, { recursive: true });
  const archive = Bun.spawn(
    ["git", "-C", repo, "archive", revision, "packages/*/src/*", "packages/*/package.json"],
    { stdout: "pipe", stderr: "inherit" },
  );
  const extract = Bun.spawn(["tar", "-xf", "-", "-C", root], {
    stdin: archive.stdout,
    stderr: "inherit",
  });
  if ((await Promise.all([archive.exited, extract.exited])).some(Boolean))
    throw Error("SDK extraction failed");
  const modules = join(root, "node_modules/@distilled.cloud");
  mkdirSync(modules, { recursive: true });
  for (const dir of readdirSync(join(root, "packages"))) {
    const file = join(root, "packages", dir, "package.json");
    if (!existsSync(file)) continue;
    const { name } = JSON.parse(readFileSync(file, "utf8"));
    const pkg = /^@distilled\.cloud\/([\w-]+)$/.exec(name)?.[1];
    if (pkg) symlinkSync("../../packages/" + dir, join(modules, pkg));
  }
  writeFileSync(
    join(root, "host.ts"),
    'import { serve } from "../../../src/bridge.ts"\nawait serve(import.meta.dir)\n',
  );
}
