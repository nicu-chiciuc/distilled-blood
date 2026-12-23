import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
export const out = join(root, "generated/next");
const caps = "[.Clock, .Fs, .Net, .Process, .Random, .Scheduler]";

export function workspace(dir: string, services: string[]) {
  const providers = [...new Set(services.map((s) => s.split(".")[0]))];
  const libs = ["sdk", ...providers, ...services];
  const members = [...libs, "app", "replay"];
  const deps = (name: string) =>
    name === "sdk"
      ? ["http", "schedule"]
      : name === "app" || name === "replay"
        ? libs
        : providers.includes(name)
          ? ["sdk"]
          : ["sdk", name.split(".")[0]];
  for (const name of members) {
    const folder = join(dir, name);
    mkdirSync(folder, { recursive: true });
    const dep = deps(name).map((d) => {
      const source = d === "http" || d === "schedule" ? "source: .Blood, " : "";
      return `Dep { name: "${d}", ${source}caps: ${d === "schedule" ? "[.Clock]" : caps} }`;
    });
    writeFileSync(
      join(folder, "package.blood"),
      `Package { name: "${name}", deps: [${dep.join(", ")}] }\n`,
    );
  }
  writeFileSync(
    join(dir, "workspace.blood"),
    `Workspace {
    members: ${JSON.stringify(members)}
    grants: [
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
`,
  );
  copyFileSync(join(root, "next/package.lock"), join(dir, "package.lock"));
  for (const file of ["runtime", "json", "blood_http", "form", "aws-json"])
    copyFileSync(join(root, "packages/core", file + ".blood"), join(dir, "sdk", file + ".blood"));
  for (const file of [
    "sdk/policy",
    "cloudflare/pagination",
    ...providers.map((p) => p + "/protocol"),
  ])
    copyFileSync(join(root, "next", file + ".blood"), join(dir, file + ".blood"));
}
