import { modalWorkspace } from "./grpc.ts";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fetchHttp, httpWorkspace } from "./native-http.ts";
import { cache } from "./upstream.ts";

const checks = join(cache, "checks");
const binaries = new Map<string, { identity: string; digest: string }>();

// Avoid hashing the 40 MB compiler for every module. A binary replacement
// during the same run must invalidate its digest too.
function compilerDigest(path: string) {
  const stat = statSync(path, { bigint: true });
  const identity = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
  const saved = binaries.get(path);
  if (saved?.identity === identity) return saved.digest;
  const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
  binaries.set(path, { identity, digest });
  return digest;
}

type Result = { checked: boolean; hash: string; error?: string };

export async function checkPackage(
  dir: string,
  blood: string,
  workspaceMember: boolean | "modal" = false,
): Promise<Result> {
  const member = workspaceMember === "modal" ? "modal" : "sdk";
  let hash = "";
  let tmp: string | undefined;
  try {
    const compiler = Bun.which(blood);
    if (!compiler) throw Error("Blood compiler not found: " + blood);
    const binary = compilerDigest(compiler);
    const key = createHash("sha256").update("blood check --json v1\0").update(binary);
    const files = readdirSync(dir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() && (entry.name === "package.lock" || /\.(blood|c)$/.test(entry.name)),
      )
      .map((entry) => entry.name)
      .sort();
    if (!files.includes("package.blood")) throw Error("Missing package.blood");
    // Hash and compile the same bytes, even if the caller updates its tree.
    const inputs = files.map((name) => {
      return {
        name: workspaceMember ? join(member, name) : name,
        bytes: readFileSync(join(dir, name)),
      };
    });
    if (workspaceMember) {
      const workspace = workspaceMember === "modal" ? modalWorkspace() : httpWorkspace(files);
      inputs.push(
        { name: "workspace.blood", bytes: Buffer.from(workspace.manifest) },
        { name: "package.lock", bytes: workspace.lock },
      );
    }
    for (const { name, bytes } of inputs)
      key.update(name).update("\0").update(String(bytes.length)).update("\0").update(bytes);
    hash = key.digest("hex");
    const marker = join(checks, hash);
    if (existsSync(marker) && readFileSync(marker, "utf8") === hash) return { checked: true, hash };

    mkdirSync(checks, { recursive: true });
    tmp = mkdtempSync(join(checks, "run-"));
    if (workspaceMember) mkdirSync(join(tmp, member));
    for (const { name, bytes } of inputs) writeFileSync(join(tmp, name), bytes);
    if (workspaceMember || files.includes("package.lock")) fetchHttp(tmp, compiler);
    const stdout = join(tmp, "result.json"),
      stderr = join(tmp, "stderr.log");
    const proc = Bun.spawn([compiler, "check", "--json"], {
      cwd: tmp,
      stdout: Bun.file(stdout),
      stderr: Bun.file(stderr),
    });
    const exit = await proc.exited;
    const output = readFileSync(stdout, "utf8").trim();
    const errors = readFileSync(stderr, "utf8").trim();
    let report;
    try {
      report = JSON.parse(output);
    } catch {
      throw Error(errors || output || "No Blood check result (exit " + exit + ")");
    }
    if (exit !== 0 || report?.stage !== "check" || report.ok !== true || !(report.defs > 0)) {
      throw Error(
        report?.diagnostics?.join("\n") ||
          errors ||
          "Blood check did not confirm any definitions (exit " + exit + ")",
      );
    }
    if (compilerDigest(compiler) !== binary) throw Error("Blood compiler changed during check");
    const success = join(tmp, "success");
    writeFileSync(success, hash);
    renameSync(success, marker);
    return { checked: true, hash };
  } catch (e) {
    return {
      checked: false,
      hash,
      error: (e instanceof Error ? e.message : String(e)).slice(0, 2000),
    };
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}
