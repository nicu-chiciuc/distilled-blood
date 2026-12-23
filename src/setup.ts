// Install a checksum-pinned compiler next to generated data. Nothing goes on PATH.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { cache, revision } from "./upstream.ts";
import { blood } from "./generate.ts";

const version = "0.0.19";
const hashes: Record<string, string> = {
  "macos-arm64": "7cbb55dae59d7224e2d1fb1c6a204a4d360105c258f7a8a0e463637ced922128",
  "linux-arm64": "248d179c4d42c238a05ab8508b5de2c9ee32782290532274e8056393e46d1e90",
  "linux-x86_64": "1ed9c1a22f26a5de04901a0cd2ac4e5dc86fc74dc1151231d30cc01f88a1b9c8",
};
function setupBlood() {
  if (!process.env.BLOOD_BIN && !existsSync(join(cache, "blood/blood"))) {
    const platform =
      (process.platform === "darwin" ? "macos" : process.platform) +
      "-" +
      (process.arch === "x64" ? "x86_64" : process.arch);
    if (!hashes[platform]) throw Error("No pinned Blood build for " + platform);
    const tmp = mkdtempSync(join(cache, "tool-"));
    try {
      const file = join(tmp, "archive.tar.gz"),
        tool = join(tmp, "blood");
      const url =
        "https://github.com/anomalyco/blood/releases/download/v" +
        version +
        "/blood-" +
        version +
        "-" +
        platform +
        ".tar.gz";
      execFileSync("curl", ["-q", "-fsSL", "--retry", "2", url, "-o", file]);
      if (createHash("sha256").update(readFileSync(file)).digest("hex") !== hashes[platform])
        throw Error("Blood checksum mismatch");
      mkdirSync(tool);
      execFileSync("tar", ["-xzf", file, "-C", tool]);
      renameSync(tool, join(cache, "blood"));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  const banner = execFileSync(
    process.env.BLOOD_BIN ? blood : join(cache, "blood/blood"),
    ["--version"],
    { encoding: "utf8" },
  );
  if (!banner.startsWith("blood " + version + " ")) throw Error("Expected Blood " + version);
  console.log(banner.trim());
}

mkdirSync(cache, { recursive: true });
setupBlood();
if (process.argv[2] === "--compiler-only") process.exit(0);
const repo = resolve(process.env.DISTILLED_REPO ?? join(cache, "distilled.git"));
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "inherit" });
if (!process.env.DISTILLED_REPO && !existsSync(repo)) {
  execFileSync("git", ["init", "--bare", repo]);
}
try {
  execFileSync("git", ["-C", repo, "cat-file", "-e", revision + "^{commit}"], { stdio: "ignore" });
} catch {
  if (process.env.DISTILLED_REPO) throw Error("Existing checkout does not contain " + revision);
  git("fetch", "--depth=1", "--no-tags", "https://github.com/alchemy-run/distilled.git", revision);
}
const providers = process.argv.slice(2);
execFileSync(
  process.execPath,
  [join(import.meta.dir, "extract.ts"), repo, ...(providers.length ? providers : ["cloudflare"])],
  { stdio: "inherit" },
);
