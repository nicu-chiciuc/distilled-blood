import { equal, ok } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { blood, cloudflareApp, sdkBranch, sdkUrl } from "../generator/generate.ts";
import operations from "./vitest/operations.json";

const root = resolve(import.meta.dir, "..");

// Give Blood a real Git dependency at the candidate source, even before
// changes are committed. Only Blood source and manifests go into this repo.
function snapshot(dir: string) {
  const cwd = join(dir, "source");
  mkdirSync(cwd);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        ...args,
      ],
      { cwd, encoding: "utf8" },
    );
  git("init", "-q", "--initial-branch=" + sdkBranch);
  copyFileSync(join(root, "workspace.blood"), join(cwd, "workspace.blood"));
  for (const path of new Bun.Glob("{packages,examples,tests}/**/*.blood").scanSync({ cwd: root })) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    copyFileSync(join(root, path), join(cwd, path));
  }
  git("add", "-f", ".");
  git("commit", "-q", "--no-gpg-sign", "-m", "Candidate SDK");
  return { url: pathToFileURL(cwd).href, commit: git("rev-parse", "HEAD").trim() };
}

export function buildConsumers(dir: string) {
  const { url, commit } = snapshot(dir);
  function install(name: string, source: string, manifest: string, expected: number) {
    const cwd = join(dir, name);
    mkdirSync(cwd);
    for (const path of new Bun.Glob("*.blood").scanSync({ cwd: join(root, source) })) {
      if (path !== "package.blood") copyFileSync(join(root, source, path), join(cwd, path));
    }
    writeFileSync(join(cwd, "package.blood"), manifest);
    const run = (...args: string[]) =>
      execFileSync(blood, args, {
        cwd,
        encoding: "utf8",
        timeout: 120000,
        // Only the local test repository uses file:// for transitive dependencies.
        env: { ...process.env, BLOOD_PKG_ALLOW_LOCAL: "1" },
      });
    run("pkg", "lock");
    const lock = readFileSync(join(cwd, "package.lock"), "utf8");
    equal(
      lock.split(`commit: "${commit}"`).length - 1,
      expected,
      "Wrong SDK revision or dependency count",
    );
    ok(!lock.includes(sdkUrl), "Test loaded the published SDK");
    run("pkg", "fetch", "--frozen");
    return run;
  }

  // Copy the exact starter, changing only the Git origin. No workspace members.
  const manifest = readFileSync(join(root, "examples/kv/package.blood"), "utf8");
  ok(manifest.includes(sdkUrl));
  const lifecycle = install(
    "lifecycle",
    "tests/live",
    cloudflareApp("kv_live", new Map([["cloudflare.kv", operations.GetNamespace.folder]]), url),
    3,
  );
  lifecycle("build", "-o", join(dir, "kv-life"), "kv_live.main");
  const starter = install("demo", "examples/kv", manifest.replace(sdkUrl, url), 3);
  starter("check");
  starter("lint");
  const docs = starter(
    "show",
    "--docs",
    "cloudflare.kv.get_namespace",
    "cloudflare.kv.list_namespaces",
    "cloudflare.kv.get_key",
    "cloudflare.kv.put_key",
    "cloudflare.kv.list_keys",
  );
  ok(
    docs.includes("GetNamespaceError.NamespaceNotFound") &&
      docs.includes("list_namespaces_items") &&
      docs.includes("list_keys_items") &&
      docs.includes("GetKeyError.KeyNotFound") &&
      docs.includes("PutKeyError.InvalidExpirationTtl"),
    "Missing installed API documentation",
  );
  equal(starter("run").trim(), "events");
  const binary = join(dir, "kv-demo");
  starter("build", "-o", binary, "kv_demo.main");
  const env = { PATH: "/nonexistent" };
  equal(execFileSync(binary, [], { env, encoding: "utf8" }).trim(), "events");
  const invalid = spawnSync(binary, ["--live", "fixture", ""], {
    env: { ...env, CLOUDFLARE_API_TOKEN: "fake-do-not-print" },
    encoding: "utf8",
    timeout: 5000,
  });
  equal(invalid.status, 2);
  equal(invalid.stderr.trim(), "Provide a nonempty namespace_id.");
  equal(invalid.stdout, "");
  console.log("Standalone Cloudflare KV example installed from Git and ran offline");

  // Run Distilled's assertions against clients installed the same way.
  const packages = new Map(
    Object.values(operations).map(({ namespace, folder }) => [namespace, folder]),
  );
  const replay = install(
    "consumer",
    "tests/replay",
    cloudflareApp("replay", packages, url),
    packages.size + 2,
  );
  replay("build", "-o", join(dir, "replay"), "replay.main");
}
