// Install the Blood compiler next to the other downloads. Nothing goes on PATH.
//
//   bun src/setup.ts
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { blood, version } from "./blood.ts";
import { cache } from "./distilled.ts";

/** From the release's own list of files. */
const sha256: Record<string, string> = {
  "darwin-arm64": "c25990eff1787df0a1be04a66173f5f46c32d0c9c90766ec3b28a70d6f17d5c4",
  "linux-arm64": "2a40114ff137097ea3910351f8859762712af567d5d4387ccf92ed15071da468",
  "linux-x64": "f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b",
};

if (!existsSync(blood)) {
  const machine = process.platform + "-" + process.arch;
  if (!sha256[machine]) throw Error("Blood has no release for " + machine);
  const file = `blood-${version}-${machine.replace("darwin", "macos").replace("x64", "x86_64")}.tar.gz`;
  mkdirSync(cache, { recursive: true });
  const partial = mkdtempSync(join(cache, "setup-"));
  try {
    const archive = join(partial, file);
    const url = `https://github.com/anomalyco/blood/releases/download/v${version}/${file}`;
    execFileSync("curl", ["-fsSL", "--retry", "2", url, "-o", archive]);
    const found = createHash("sha256").update(readFileSync(archive)).digest("hex");
    if (found !== sha256[machine]) throw Error("The download is not the release: " + found);
    const into = join(partial, "blood");
    mkdirSync(into);
    execFileSync("tar", ["-xzf", archive, "-C", into]);
    renameSync(into, dirname(blood));
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
}
// The HTTP client, at the version package.lock names.
const repo = resolve(import.meta.dirname, "..");
execFileSync(blood, ["pkg", "fetch"], { cwd: repo, stdio: "inherit" });
console.log(execFileSync(blood, ["--version"], { encoding: "utf8" }).trim());
