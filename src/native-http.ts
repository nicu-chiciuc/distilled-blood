import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const runtime = resolve(import.meta.dir, "../runtime");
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

// Only the root manifest owns authority grants. Verify a workspace selection
// as the actual SDK member with the exact lock used by the standalone build.
export function httpWorkspace() {
  return {
    manifest: `Workspace {
    members: ["sdk"]
${grants}}
`,
    lock: readFileSync(join(runtime, "package.lock")),
  };
}

export function writeHttp(dir: string, backend: Backend, entry = false) {
  const files = backend === "core" ? [] : backend === "curl" ? curlFiles : bloodFiles;
  for (const name of files) copyFileSync(join(runtime, name), join(dir, name));
  if (backend === "blood") copyFileSync(join(runtime, "package.lock"), join(dir, "package.lock"));
  const manifest =
    backend === "curl"
      ? httpPackage(entry)
      : backend === "core"
        ? 'Package { name: "sdk" }\n'
        : `Package {
    name: "sdk",
    ${entry ? 'entry: "sdk.main",\n    ' : ""}deps: [Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }]
${backend === "blood" ? grants : ""}}
`;
  writeFileSync(join(dir, "package.blood"), manifest);
}

export function fetchHttp(dir: string, blood: string) {
  execFileSync(blood, ["pkg", "fetch"], { cwd: dir, stdio: "pipe" });
}

// Blood builds the fixed-ABI adapter into the executable and links system libcurl.
export const httpFiles = [...coreFiles, ...curlFiles];

export function httpPackage(entry = false): string {
  return `Package {
    name: "sdk",
    ${entry ? 'entry: "sdk.main",\n    ' : ""}ffi: Ffi {
        symbols: ["sdk_http_*"],
        common: Link { c_sources: ["native_http.c"], libs: ["curl"] }
    }
}
`;
}
