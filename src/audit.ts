import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { blood } from "./generate.ts";
import { cache } from "./upstream.ts";
import type { Inventory } from "./inventory.ts";
import { releaseRoot } from "./snapshot.ts";

function read(root: string): Inventory {
  return JSON.parse(readFileSync(join(root, "inventory.json"), "utf8"));
}
async function exportsOf(root: string, paths: string[]) {
  const problems: string[] = [];
  for (const path of paths) {
    const { operations } = JSON.parse(
      readFileSync(join(root, "blood", path, "operations.json"), "utf8"),
    );
    try {
      const service = await import(join(root, "packages", path + ".ts"));
      const actual = new Set(
        Object.keys(service).filter((k) => {
          const v = service[k];
          return typeof v === "function" && "input" in v && "output" in v;
        }),
      );
      for (const { name } of operations)
        if (!actual.delete(name)) problems.push(path + "#" + name + " missing");
      for (const extra of actual) problems.push(path + "#" + extra + " undeclared");
    } catch (e) {
      problems.push(path + " " + String(e).split("\n")[0].slice(0, 160));
    }
  }
  console.log(JSON.stringify(problems));
}

async function pooled<T>(queue: T[], worker: (v: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (i < queue.length) await worker(queue[i++]);
    }),
  );
}

// Imports execute upstream JavaScript. This is a separate, explicit opt-in
// step for trusted revisions. No operation is invoked.
export async function auditExports(root: string) {
  const { modules, revision } = read(root);
  const problems: string[] = [];
  const chunks = Array.from({ length: Math.ceil(modules.length / 50) }, (_, i) =>
    modules.slice(i * 50, (i + 1) * 50).map((m) => m.path),
  );
  await pooled(chunks, async (paths) => {
    const sub = Bun.spawn(
      [process.execPath, "--no-env-file", import.meta.path, "--child", root, ...paths],
      {
        env: { PATH: process.env.PATH, HOME: root },
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [status, out, err] = await Promise.all([
      sub.exited,
      new Response(sub.stdout).text(),
      new Response(sub.stderr).text(),
    ]);
    if (status) throw Error("SDK import worker failed: " + err.slice(-300));
    problems.push(...JSON.parse(out));
  });
  problems.sort();
  writeFileSync(
    join(root, "exports.json"),
    JSON.stringify({ revision, modules: modules.length, problems }, null, 2) + "\n",
  );
  console.log(modules.length, "modules inspected,", problems.length, "SDK export mismatches");
  if (problems.length) throw Error(problems.slice(0, 5).join("\n"));
}

export async function auditBlood(root: string, all = false) {
  const { modules, revision } = read(root);
  const seen = new Set<string>();
  const targets = modules
    .slice()
    .sort((a, b) => b.names.length - a.names.length)
    .filter((m) => {
      const key = m.path.split(/\/(?:unstable-)?services\//)[0];
      if (!all && seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((m) => ({ name: "blood/" + m.path, count: m.names.length - m.skipped }));
  for (const path of new Bun.Glob("graphql/*/operations.json").scanSync({ cwd: root })) {
    const { operations } = JSON.parse(readFileSync(join(root, path), "utf8"));
    targets.push({ name: path.split("/").slice(0, -1).join("/"), count: operations.length });
  }
  const failures: Record<string, string> = {};
  let checked = 0,
    queries = 0;
  await pooled(targets, async ({ name, count }) => {
    const tmp = mkdtempSync(join(cache, "audit-"));
    try {
      const path = join(root, name);
      for (const file of new Bun.Glob("*.blood").scanSync({ cwd: path }))
        copyFileSync(join(path, file), join(tmp, file));
      const sub = Bun.spawn([blood, "check"], { cwd: tmp, stdout: "pipe", stderr: "pipe" });
      const [exit, stdout, stderr] = await Promise.all([
        sub.exited,
        new Response(sub.stdout).text(),
        new Response(sub.stderr).text(),
      ]);
      if (exit) {
        failures[name] = (stdout + stderr).slice(0, 1000);
        console.error(name, failures[name].slice(0, 150));
      } else if (name.startsWith("graphql/")) queries += count;
      else checked += count;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
  const stats = {
    revision,
    checked,
    graphql: queries,
    failed: Object.keys(failures).length,
    modules: targets.length,
  };
  console.log(stats);
  writeFileSync(
    join(root, "checks.json"),
    JSON.stringify({ ...stats, targets, failures }, null, 2) + "\n",
  );
  if (stats.failed) throw Error("Blood refused generated packages");
}

if (import.meta.main) {
  const [cmd, dir, ...rest] = process.argv.slice(2);
  const root = dir
    ? resolve(dir)
    : join(
        releaseRoot,
        JSON.parse(readFileSync(join(import.meta.dir, "../sdk.lock.json"), "utf8")).revision,
      );
  if (cmd === "--child") await exportsOf(root, rest);
  else if (cmd === "--exports") await auditExports(root);
  else if (cmd === "--blood" || cmd === "--all") await auditBlood(root, cmd === "--all");
  else throw Error("Choose --exports, --blood or --all");
}
