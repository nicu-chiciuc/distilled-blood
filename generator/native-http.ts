import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const runtime = resolve(import.meta.dir, "../packages/core");
export const coreFiles = ["runtime.blood", "json.blood"];
export const bloodFiles = ["blood_http.blood"];
export const curlFiles = ["curl.blood", "native_http.c"];
export type Backend = "workspace" | "blood" | "curl" | "core";

const grants = `    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] }
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
`;

function codecDeps(files: string[]) {
  return ["cbor", "xml"].filter((dep) =>
    files.includes(dep === "xml" ? "aws-query.blood" : "aws-cbor.blood"),
  );
}

// Packages for these codecs have no dependencies or grants. Keep one
// compiler-produced lock per dependency and merge in package-name order.
function dependencyLock(http: boolean, codecs: string[]) {
  const names = [...codecs, ...(http ? ["package"] : [])].sort();
  const locks = names.map((name) => readFileSync(join(runtime, name + ".lock")));
  if (locks.length === 1) return locks[0];
  const deps = locks.map((lock) => {
    const match = /^Lock \{\n  deps: \[\n([\s\S]+)  \]\n\}\n?$/.exec(lock.toString());
    if (!match) throw Error("Invalid Blood lock format");
    return match[1];
  });
  return Buffer.from("Lock {\n  deps: [\n" + deps.join("") + "  ]\n}\n");
}

// Only the root manifest owns authority grants. Verify a workspace selection
// as the actual SDK member with the exact lock used by the standalone build.
export function httpWorkspace(files: string[] = []) {
  return {
    manifest: `Workspace {
    members: ["sdk"]
${grants}}
`,
    lock: dependencyLock(true, codecDeps(files)),
  };
}

export function writeHttp(
  dir: string,
  backend: Backend,
  entry = false,
  runtimeFiles: string[] = [],
) {
  const files = backend === "core" ? [] : backend === "curl" ? curlFiles : bloodFiles;
  for (const name of files) copyFileSync(join(runtime, name), join(dir, name));
  const { manifest, lock } = httpPackageFiles(backend, runtimeFiles, "sdk", entry);
  writeFileSync(join(dir, "package.blood"), manifest);
  if (lock) writeFileSync(join(dir, "package.lock"), lock);
}

export function httpPackageFiles(
  backend: Backend,
  runtimeFiles: string[],
  name: string,
  entry = false,
) {
  const codecs = codecDeps(runtimeFiles);
  const lock =
    backend === "blood" || (codecs.length && backend !== "workspace")
      ? dependencyLock(backend === "blood", codecs)
      : undefined;
  const dep = codecs.map((name) => `Dep { name: "${name}", source: .Blood }`).join(", ");
  const manifest =
    backend === "curl"
      ? httpPackage(entry, dep)
      : backend === "core"
        ? dep
          ? `Package { name: "sdk", deps: [${dep}] }\n`
          : 'Package { name: "sdk" }\n'
        : `Package {
    name: "${name}",
    ${entry ? 'entry: "sdk.main",\n    ' : ""}deps: [${dep ? dep + ", " : ""}Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }]
${backend === "blood" ? grants : ""}}
`;
  return { manifest, lock };
}

export function fetchHttp(dir: string, blood: string) {
  execFileSync(blood, ["pkg", "fetch"], { cwd: dir, stdio: "pipe" });
}

// Blood builds the fixed-ABI adapter into the executable and links system libcurl.
export const httpFiles = [...coreFiles, ...curlFiles];

export function httpPackage(entry = false, dep = ""): string {
  return `Package {
    name: "sdk",
    ${entry ? 'entry: "sdk.main",\n    ' : ""}${dep ? `deps: [${dep}],\n    ` : ""}ffi: Ffi {
        symbols: ["sdk_http_*"],
        common: Link { c_sources: ["native_http.c"], libs: ["curl"] }
    }
}
`;
}
