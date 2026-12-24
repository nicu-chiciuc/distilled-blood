// The Distilled source this repository is checked against.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

export const revision = "ebc61927b9e227464cc09bad4ed161171bae63ed";
const downloads = resolve(import.meta.dirname, "../.cache");
mkdirSync(downloads, { recursive: true });
/** The real path: tests/faults links to it from its copies of this repository. */
export const cache = realpathSync(downloads);
/** Where the tests put what they build. Runs side by side need one each. */
export const built = process.env.BUILT ?? join(cache, "built");
mkdirSync(built, { recursive: true });
const remote = "https://github.com/alchemy-run/distilled.git";
const root = join(cache, "distilled", revision);
const repo = join(cache, "distilled.git");

const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args]);
function fetch(url: string, commit: string) {
  if (!existsSync(repo)) execFileSync("git", ["init", "--bare", repo]);
  try {
    git("cat-file", "-e", commit + "^{commit}");
  } catch {
    git("fetch", "--no-tags", "--depth=1", url, commit);
  }
}

/** Put paths of a commit under `into`, unless they are there already. */
function extract(commit: string, url: string, paths: readonly string[], into: string) {
  const absent = paths.filter((path) => !existsSync(join(into, path)));
  if (!absent.length) return;
  fetch(url, commit);
  // Not every package has every path.
  const listed = git("ls-tree", "--name-only", commit, "--", ...absent).toString();
  const found = listed.split("\n").filter(Boolean);
  if (!found.length) return;
  const partial = join(cache, "distilled", ".partial-" + process.pid);
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  const archive = join(partial, "archive.tar");
  git("archive", "--output=" + archive, commit, "--", ...found);
  execFileSync("tar", ["-xf", archive, "-C", partial]);
  for (const path of found) {
    mkdirSync(dirname(join(into, path)), { recursive: true });
    renameSync(join(partial, path), join(into, path));
  }
  rmSync(partial, { recursive: true });
}

function link(name: string) {
  const scope = join(root, "node_modules/@distilled.cloud");
  mkdirSync(scope, { recursive: true });
  if (!existsSync(join(scope, name))) symlinkSync(join(root, "packages", name), join(scope, name));
}

/**
 * Check out some of Distilled's packages, tests included, exactly as published, and the ones
 * they need.
 */
export function checkout(packages: readonly string[]) {
  const names = new Set(packages);
  for (const name of names) {
    const at = "packages/" + name;
    extract(revision, remote, [at + "/src", at + "/test", at + "/package.json"], root);
    link(name);
    const { dependencies = {} } = JSON.parse(readFileSync(join(root, at, "package.json"), "utf8"));
    for (const needed of Object.keys(dependencies))
      if (needed.startsWith("@distilled.cloud/")) names.add(needed.split("/")[1]!);
  }
  return root;
}

/**
 * Check out what Distilled generates a package from: its scripts, its corrections and the
 * API specs, at the commits Distilled itself points to.
 */
export function sources(name: string) {
  checkout(["core", "dev", name]);
  const at = "packages/" + name;
  extract(revision, remote, [at + "/scripts", at + "/patches"], root);
  const modules = git("show", revision + ":.gitmodules").toString();
  const specs = git("ls-tree", revision, "--", at + "/specs/").toString();
  for (const [, commit, path] of specs.matchAll(/^160000 commit (\w+)\t(.+)$/gm)) {
    const url = modules.split("[submodule ").find((m) => m.includes(`path = ${path}\n`));
    const from = url?.match(/url = (\S+)/)?.[1];
    if (!from) throw Error("Distilled does not say where " + path + " comes from");
    extract(commit!, from, ["specs"], join(root, path!));
  }
  return join(root, at);
}

/** The names of Distilled's packages. */
export function packages() {
  fetch(remote, revision);
  const listed = git("ls-tree", "--name-only", revision, "--", "packages/").toString();
  return listed
    .split("\n")
    .filter(Boolean)
    .map((path) => path.slice("packages/".length));
}
