import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { fetchHttp } from "./native-http.ts";
import { cache } from "./upstream.ts";
import { blood, demo, load, render, writePackage } from "./generate.ts";

const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR };
if (process.argv.includes("--anonymous")) {
  if (process.argv.includes("--live") || process.argv.includes("--wrangler"))
    throw Error("Use --anonymous on its own");
  const dir = mkdtempSync(join(cache, "anonymous-"));
  try {
    const selected = render([
      { model: load("cloudflare", "accounts.stable"), pick: ["listAccounts"] },
    ]);
    writePackage(dir, selected, "sdk", "blood");
    copyFileSync(
      join(import.meta.dir, "../examples/cloudflare/anonymous.blood"),
      join(dir, "main.blood"),
    );
    fetchHttp(dir, blood);
    execFileSync(blood, ["build", "sdk.main", "-o", "client"], { cwd: dir, env, stdio: "inherit" });
    execFileSync(join(dir, "client"), [], {
      cwd: dir,
      env: { PATH: "" },
      stdio: "inherit",
      timeout: 90000,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(0);
}
const cwd = demo();
execFileSync(blood, ["test"], { cwd: join(cwd, "../fixtures"), stdio: "inherit", env });
for (const cmd of ["check", "lint", "build"])
  execFileSync(blood, [cmd], { cwd, stdio: "inherit", env });
if (process.argv.includes("--live")) {
  let token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token && process.argv.includes("--wrangler")) {
    const res = Bun.spawnSync([process.env.WRANGLER_BIN ?? "wrangler", "auth", "token", "--json"], {
      env: { ...env, WRANGLER_SEND_METRICS: "false" },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (res.exitCode !== 0) throw Error("Wrangler login unavailable");
    try {
      token = JSON.parse(res.stdout.toString()).token;
    } catch {
      throw Error("Unexpected Wrangler output");
    }
  }
  if (!token || typeof token !== "string" || /[\r\n]/.test(token))
    throw Error("Provide CLOUDFLARE_API_TOKEN or use --wrangler with an existing Wrangler login");
  const res = Bun.spawnSync([join(cwd, "sdk")], {
    cwd,
    env: { PATH: "/nonexistent", CLOUDFLARE_API_TOKEN: token },
    stdout: "inherit",
    stderr: "ignore",
  });
  if (res.exitCode !== 0)
    throw Error("The Cloudflare read-only demo failed. Check token scope and connectivity.");
} else console.log("Offline checks passed. No Cloudflare credentials used.");
