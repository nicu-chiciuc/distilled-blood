// Install a checksum-pinned compiler next to generated data. Nothing goes on PATH.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cache } from "./upstream.ts";
import { blood, selection } from "./generate.ts";
import { nativeSync } from "./native-sync.ts";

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
// Blood 0.0.19 needs a local workspace receipt before --frozen can
// validate official package paths on a fresh machine. Reject lock drift.
const workspace = join(cache, "..");
const lock = join(workspace, "package.lock");
const pinnedLock = readFileSync(lock);
execFileSync(process.env.BLOOD_BIN ? blood : join(cache, "blood/blood"), ["pkg", "fetch"], {
  cwd: join(workspace, "tests/native"),
  stdio: "inherit",
  timeout: 120000,
});
if (!readFileSync(lock).equals(pinnedLock))
  throw Error("Blood dependency lock changed during setup");
const providers = process.argv.slice(2);
const selectedProviders = new Set(Object.keys(selection).map((key) => key.split("/")[0]));
await nativeSync(providers.length ? providers : [...selectedProviders]);
