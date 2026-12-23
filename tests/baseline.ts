// Optional local comparison. Build two frozen packages as published, adding only
// the consumers. The baseline does not participate in builds, CI or generation.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { blood } from "../generator/generate.ts";

const baseline = "b3bc7f883c49864d371bc35748d922f36c93091b";

export function buildBaseline(dir: string) {
  const root = join(dir, "baseline");
  mkdirSync(root);
  const archive = join(dir, "baseline.tar");
  const services = ["zones", "r2"];
  const folder = "packages/cloudflare/src/services/";
  execFileSync(
    "git",
    ["archive", "--output=" + archive, baseline, "--", ...services.map((s) => folder + s)],
    { cwd: import.meta.dir + "/.." },
  );
  execFileSync("tar", ["-xf", archive, "-C", root]);
  for (const service of services) {
    const cwd = join(root, folder, service);
    copyFileSync(join(import.meta.dir, "baseline", service + ".blood"), join(cwd, "probe.blood"));
    execFileSync(blood, ["pkg", "fetch", "--frozen"], { cwd, timeout: 120000 });
    execFileSync(blood, ["build", "-o", join(root, service), "cloudflare." + service + ".main"], {
      cwd,
      timeout: 120000,
    });
  }
  // Same synthetic response as the current native test "sensitive outputs
  // require explicit access and redact JSON". Only a boolean leaves the process.
  const input =
    JSON.stringify({
      success: true,
      result: {
        secretAccessKey: "private-key",
        accessKeyId: "private-id",
        sessionToken: "private-token",
      },
    }) + "\n";
  const outcome = execFileSync(join(root, "r2"), [], {
    input,
    encoding: "utf8",
    env: {},
    timeout: 5000,
  }).trim();
  console.log(baseline.slice(0, 8), "R2 JSON", outcome);
  return join(root, "zones");
}
