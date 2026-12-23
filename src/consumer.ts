// Compile an independent package that depends on the generated SDK by path.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { blood, load, render, writePackage } from "./generate.ts";
import { cache } from "./upstream.ts";

function verify() {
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
    writePackage(join(workspace, "sdk"), result, "sdk", "core");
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
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

if (import.meta.main) verify();
