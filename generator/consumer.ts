// Compile an independent package that depends on the generated SDK by path.
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { blood, load, render, writePackage } from "./generate.ts";
import { cache } from "./upstream.ts";
import { fetchHttp } from "./native-http.ts";

function verify(destination?: string) {
  const target = destination && resolve(destination);
  if (target && existsSync(target))
    throw Error("Choose a new directory. Already exists: " + target);
  const example = resolve(import.meta.dir, "../examples/consumer");
  const result = render([{ model: load("cloudflare", "r2.stable"), pick: ["getBucket"] }]);
  const workspace = mkdtempSync(join(cache, "consumer-"));
  const cwd = join(workspace, "app");
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    BLOOD_NO_VERDICT_CACHE: "1",
  };
  try {
    cpSync(example, workspace, { recursive: true });
    writePackage(join(workspace, "sdk"), result, "sdk", "workspace");
    copyFileSync(
      join(import.meta.dir, "../packages/core/package.lock"),
      join(workspace, "package.lock"),
    );
    fetchHttp(cwd, blood);
    // Blood 0.0.19 resolves public workspace symbols even without a declared
    // dependency. Verify the package graph independently of the successful build.
    const why = JSON.parse(
      execFileSync(blood, ["pkg", "why", "sdk", "--json"], { cwd, env, encoding: "utf8" }),
    );
    if (
      !why.ok ||
      why.source.kind !== "workspace" ||
      why.source.path !== "sdk" ||
      !why.chains.some(
        (chain: { test_only: boolean; nodes: string[] }) =>
          !chain.test_only && chain.nodes.join("/") === "app/sdk",
      )
    )
      throw Error("Missing direct app dependency on sdk");
    execFileSync(blood, ["check"], { cwd, env, stdio: "inherit" });
    const verdict = JSON.parse(
      execFileSync(blood, ["test", "--engine", "native", "--json"], { cwd, env, encoding: "utf8" }),
    );
    if (!verdict.ok || verdict.executed !== 2 || verdict.passed !== 2)
      throw Error("Incomplete consumer tests: " + JSON.stringify(verdict));
    const binary = join(workspace, "consumer");
    execFileSync(blood, ["build", "-o", binary], { cwd, env, stdio: "inherit" });
    const output = execFileSync(binary, { cwd, env: { PATH: "/nonexistent" }, encoding: "utf8" });
    if (output !== "media in weur\nBucket missing\n") throw Error("Unexpected output: " + output);
    process.stdout.write(output);
    if (target) {
      mkdirSync(target);
      // Copy sources only. No compiler database, linked binaries or absolute
      // paths from the temporary verification workspace belong in the example.
      cpSync(example, target, { recursive: true, force: false, errorOnExist: true });
      copyFileSync(join(workspace, "package.lock"), join(target, "package.lock"));
      writePackage(join(target, "sdk"), result, "sdk", "workspace");
      console.log("Blood workspace ready. Run blood run from", join(target, "app"));
    }
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (!args.length) verify();
  else if (args.length === 2 && args[0] === "--out" && args[1]) verify(args[1]);
  else throw Error("Expected --out <new workspace directory>");
}
