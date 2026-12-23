import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { blood, demo } from "./generate.ts";

const cwd = demo();
const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR };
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
    env: { PATH: "/usr/bin:/bin", CLOUDFLARE_API_TOKEN: token },
    stdout: "inherit",
    stderr: "ignore",
  });
  if (res.exitCode !== 0)
    throw Error("The Cloudflare read-only demo failed. Check token scope and connectivity.");
} else console.log("Offline checks passed. No Cloudflare credentials used.");
