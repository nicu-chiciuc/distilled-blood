import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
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

export function commit(ref: string, repo = repository) {
  if (!/^(?:[a-f0-9]{40}|v\d+\.\d+\.\d+(?:-[\w.-]+)?)$/.test(ref))
    throw Error("Expected a release tag or full commit SHA");
  if (!existsSync(repo) && !process.env.DISTILLED_REPO && repo === repository)
    execFileSync("git", ["init", "--bare", repo]);
  const id = ref.startsWith("v") ? "refs/tags/" + ref : ref;
  const resolveCommit = () => {
    const sha = git(repo, "rev-parse", "--verify", "--quiet", id + "^{commit}").trim();
    if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("Invalid git revision " + ref);
    return sha;
  };
  try {
    return resolveCommit();
  } catch {
    if (process.env.DISTILLED_REPO || repo !== repository)
      throw Error("Missing revision in DISTILLED_REPO: " + ref);
    const target = ref.startsWith("v") ? id + ":" + id : ref;
    git(repo, "fetch", "--no-tags", "--depth=1", remote, target);
    return resolveCommit();
  }
}

// Read the generated TS SDKs exactly as shipped in git. Never run upstream
// installation hooks or converters to produce a compatibility snapshot.
export async function unpack(
  repo: string,
  revision: string,
  root: string,
  packages?: readonly string[],
) {
  if (packages && (!packages.length || packages.some((name) => !/^[\w-]+$/.test(name))))
    throw Error("Expected SDK package names");
  const dirs = packages?.map((name) => "packages/" + name);
  const tree = git(repo, "ls-tree", "-r", revision, "--", ...(dirs ?? ["packages"]));
  if (/^120000 .*\tpackages\/[^/]+\/(?:src\/|package\.json)/m.test(tree))
    throw Error("Symlink in upstream SDK sources");
  mkdirSync(root, { recursive: true });
  const paths = (dirs ?? ["packages/*"]).flatMap((dir) => [dir + "/src/*", dir + "/package.json"]);
  // Avoid piping two child descriptors through Bun. Its test runner can
  // exhaust the descriptor range needed to forward the archive to tar.
  const archive = resolve(root, ".sdk-" + crypto.randomUUID() + ".tar");
  try {
    const run = async (args: string[]) => {
      const proc = Bun.spawn(args, { stderr: "inherit", stdout: "ignore" });
      if (await proc.exited) throw Error("SDK extraction failed in " + args[0]);
    };
    await run(["git", "-C", repo, "archive", "--output=" + archive, revision, "--", ...paths]);
    await run(["tar", "-xf", archive, "-C", root]);
  } finally {
    rmSync(archive, { force: true });
  }
  const modules = join(root, "node_modules/@distilled.cloud");
  mkdirSync(modules, { recursive: true });
  for (const dir of readdirSync(join(root, "packages"))) {
    const file = join(root, "packages", dir, "package.json");
    if (!existsSync(file)) continue;
    const { name } = JSON.parse(readFileSync(file, "utf8"));
    const pkg = /^@distilled\.cloud\/([\w-]+)$/.exec(name)?.[1];
    if (pkg) symlinkSync("../../packages/" + dir, join(modules, pkg));
  }
}
