// Project a complete compiler-checked Distilled snapshot into installable Blood packages.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { checkPackage } from "./check.ts";
import { blood } from "./generate.ts";
import { snake } from "./model.ts";
import { httpPackageFiles } from "./native-http.ts";
import { revision } from "./upstream.ts";

const root = resolve(import.meta.dir, "..");
const read = (file: string) => readFileSync(file, "utf8");
const json = (file: string) => JSON.parse(read(file));
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const keywords = new Set(
  "_ namespace priv fn struct enum const test requires ensures view mut move let if else match loop for recur continue while return break region self true false assert fail try provide scope fork all race quote race_ok with_timeout dyn buf simd is as in where from needs fails catch extern service layer bundle default trait impl type linear defer copy errdefer shareable pub prop".split(
    " ",
  ),
);

function identifier(raw: string) {
  const value = snake(raw);
  if (!value) throw Error("Empty package component " + raw);
  return /^[0-9]/.test(value) || keywords.has(value) ? "_" + value : value;
}

export function serviceLocation(provider: string, key: string, part: string) {
  const match = /^([\w-]+)\.(stable|unstable)$/.exec(key);
  if (!/^[\w-]+$/.test(provider) || provider === "core" || !match || !/^(\.|part-\d+)$/.test(part))
    throw Error("Invalid service path " + [provider, key, part].join("/"));
  const [, service, tier] = match;
  const unstable = tier === "unstable";
  const dir = join(provider, "src", unstable ? "unstable-services" : "services", service, part);
  const name = [
    identifier(provider),
    ...(unstable ? ["unstable"] : []),
    identifier(service),
    ...(part === "." ? [] : [identifier(part)]),
  ].join(".");
  if (name.length > 128) throw Error("Namespace too long " + name);
  return { name, dir };
}

type Verdict = { name: string; checked: boolean; hash: string };
type Row = {
  provider: string;
  key: string;
  count: number;
  emitted: number;
  checked?: boolean;
  packages: Verdict[];
};
type Operation = { name: string; fn?: string; skipped?: string; package?: string };
type Entry = { name: string; dir: string; calls: number; parts?: string[] };
type Provider = { entries: Entry[]; skipped: string[] };

function getProvider(map: Map<string, Provider>, key: string) {
  if (!/^[\w-]+$/.test(key) || key === "core") throw Error("Invalid provider " + key);
  if (!map.has(key)) map.set(key, { entries: [], skipped: [] });
  return map.get(key)!;
}

async function verify(dir: string, verdict: Pick<Verdict, "checked" | "hash">) {
  if (!verdict.checked || !verdict.hash) throw Error("Unchecked service " + dir);
  const result = await checkPackage(dir, blood);
  if (!result.checked || result.hash !== verdict.hash)
    throw Error("Changed source since sync: " + dir);
}

function namespace(source: string, name: string) {
  if (!/^namespace sdk$/m.test(source)) throw Error("Unexpected namespace for " + name);
  return source.replace(/^namespace sdk$/m, "namespace " + name);
}

function emitPackage(from: string, to: string, name: string) {
  // Git dependencies cannot assume adjacent workspace members. Include just
  // this client's runtime modules under its namespace, with one HTTP layer.
  const files = readdirSync(from)
    .filter(
      (f) =>
        f.endsWith(".blood") && !["api.blood", "package.blood", "blood_http.blood"].includes(f),
    )
    .sort();
  const runtime = [...files, "blood_http.blood"].map((file) => {
    const data = read(join(root, "packages/core", file));
    if (file !== "blood_http.blood" && data !== read(join(from, file)))
      throw Error("Stale runtime " + file + " in " + from);
    if (!/^namespace sdk$/m.test(data)) throw Error("Missing namespace in " + file);
    return "// " + file + "\n" + data.replace(/^namespace sdk$/m, "").trim();
  });
  const { manifest, lock } = httpPackageFiles("blood", files, name);
  mkdirSync(to, { recursive: true });
  writeFileSync(join(to, "api.blood"), namespace(read(join(from, "api.blood")), name));
  writeFileSync(
    join(to, "runtime.blood"),
    "// Generated from packages/core. Edit the original files there.\nnamespace " +
      name +
      "\n\n" +
      runtime.join("\n\n") +
      "\n",
  );
  writeFileSync(join(to, "package.blood"), manifest);
  writeFileSync(join(to, "package.lock"), lock!);
}

async function assemble(snapshot: string, sha: string, out: string) {
  const summary = json(join(snapshot, "summary.json"));
  const checks = json(join(snapshot, "all-checks.json"));
  if (
    summary.revision !== sha ||
    checks.revision !== sha ||
    !summary.check ||
    summary.selection.length ||
    checks.totals.failedModules ||
    checks.totals.modules !== checks.modules.length ||
    checks.totals.checked !== checks.totals.emitted ||
    !checks.totals.emitted ||
    summary.smithy.emitted !== checks.totals.emitted
  )
    throw Error("Run a full sync with --check first");
  const providers = new Map<string, Provider>();
  // Blood fetches only the selected Git subdirectory, excluding the repository root.
  const license = read(join(root, "LICENSE"));
  const notice = read(join(root, "NOTICE"));
  const names = new Set<string>(),
    paths = new Set<string>();
  function add(p: Provider, entry: Entry) {
    const path = entry.dir.toLowerCase();
    if (names.has(entry.name) || paths.has(path))
      throw Error("Duplicate package " + entry.name + " in " + path);
    paths.add(path);
    names.add(entry.name);
    p.entries.push(entry);
  }
  let total = 0;
  for (const row of checks.modules as Row[]) {
    const { provider, key, emitted } = row;
    const target = getProvider(providers, provider);
    serviceLocation(provider, key, ".");
    const from = join(snapshot, "sdk", provider, key);
    const manifest = json(join(from, "operations.json"));
    const ops: Operation[] = manifest.operations;
    if (
      manifest.revision !== sha ||
      ops.length !== row.count ||
      ops.filter((x) => x.fn).length !== emitted ||
      (emitted && !row.checked)
    )
      throw Error("Mismatched operations for " + from);
    for (const op of ops)
      if (!op.fn)
        target.skipped.push(
          "| " +
            key +
            " | " +
            op.name +
            " | " +
            (op.skipped ?? "unsupported").replaceAll("|", "\\|") +
            " |",
        );
    if (!emitted) continue;
    total += emitted;
    if (provider === "modal") {
      // All service modules share a single generated gRPC client.
      if (!target.entries.length) {
        const dir = "modal/src/grpc";
        await verify(join(snapshot, "sdk", provider), row.packages[0]);
        mkdirSync(join(out, dir), { recursive: true });
        for (const file of readdirSync(join(snapshot, "sdk", provider)))
          if (file.endsWith(".blood") || ["package.lock", "grpc.json"].includes(file))
            writeFileSync(
              join(out, dir, file),
              readFileSync(join(snapshot, "sdk", provider, file)),
            );
        add(target, { name: "modal", dir, calls: 0 });
      }
      target.entries[0].calls += emitted;
      continue;
    }
    let count = 0;
    for (const verdict of row.packages) {
      const part = verdict.name;
      const location = serviceLocation(provider, key, part);
      const methods = ops.filter((op) => op.fn && (op.package ?? ".") === part).map((op) => op.fn!);
      if (!methods.length) throw Error("Empty part " + location.dir);
      add(target, {
        ...location,
        calls: methods.length,
        parts: part !== "." ? methods : undefined,
      });
      await verify(join(from, part), verdict);
      emitPackage(join(from, part), join(out, location.dir), location.name);
      count += methods.length;
    }
    if (count !== emitted) throw Error("Missing part " + from);
  }
  if (total !== checks.totals.emitted) throw Error("Incomplete SDK catalog");
  for (const graphql of summary.graphql) {
    const provider = graphql.package;
    const target = getProvider(providers, provider);
    const from = join(snapshot, "graphql", provider);
    const dir = provider + "/src/graphql",
      name = identifier(provider) + ".graphql";
    add(target, { name, dir, calls: graphql.emitted });
    await verify(from, graphql);
    emitPackage(from, join(out, dir), name);
  }
  const intro =
    "Generated from [Distilled " +
    sha.slice(0, 10) +
    "](https://github.com/alchemy-run/distilled/tree/" +
    sha +
    ").";
  const index = [
    "# Blood SDK packages",
    "",
    intro,
    "",
    "Each link opens a provider's package list. Counts include GraphQL roots. See the [installation example](../README.md) for Blood permissions and [core](core/) for the shared runtime sources.",
    "",
    "| Provider | Packages | Calls | Skipped |",
    "| --- | ---: | ---: | ---: |",
  ];
  for (const provider of [...providers.keys()].sort()) {
    const { entries, skipped } = providers.get(provider)!;
    for (const { dir } of entries) {
      writeFileSync(join(out, dir, "LICENSE"), license);
      writeFileSync(join(out, dir, "NOTICE"), notice);
    }
    const calls = entries.reduce((n, e) => n + e.calls, 0);
    index.push(
      "| [" +
        provider +
        "](" +
        provider +
        "/) | " +
        entries.length +
        " | " +
        calls +
        " | " +
        skipped.length +
        " |",
    );
    const lines = [
      "# " + provider,
      "",
      intro,
      "",
      "[Install a service](../../README.md) using its namespace and the Git path below. Each service includes its Blood dependencies in its package manifest.",
      "",
    ];
    if (entries.length) {
      lines.push("| Blood namespace | Git path | Calls |", "| --- | --- | ---: |");
      for (const e of entries)
        lines.push(
          "| [" +
            e.name +
            "](" +
            e.dir.slice(provider.length + 1) +
            "/) | `packages/" +
            e.dir +
            "` | " +
            e.calls +
            " |",
        );
      for (const e of entries) if (e.parts) lines.push("", "## " + e.name, "", e.parts.join(", "));
    } else lines.push("No installable services in this revision.");
    if (skipped.length)
      lines.push(
        "",
        "## Skipped operations",
        "",
        "| Service | Operation | Reason |",
        "| --- | --- | --- |",
        ...skipped,
      );
    mkdirSync(join(out, provider), { recursive: true });
    writeFileSync(join(out, provider, "README.md"), lines.join("\n") + "\n");
  }
  writeFileSync(join(out, "README.md"), index.join("\n") + "\n");
  return {
    packages: names.size,
    providers: providers.size,
    operations: total,
    roots: summary.graphql.reduce((n: number, g: { emitted: number }) => n + g.emitted, 0),
  };
}

// Only replace files from the previous generated inventory. Preserve core,
// local compiler caches and untracked files even when a service disappears.
export function install(staged: string, dest: string, sha: string, check: boolean) {
  const record = join(dest, "catalog.json");
  if (lstatSync(record, { throwIfNoEntry: false })?.isSymbolicLink())
    throw Error("Unexpected link " + record);
  const old: Record<string, string> = existsSync(record) ? json(record).files : {};
  const files: Record<string, string> = {};
  const changes: string[] = [];
  const inventory = readdirSync(staged, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) => join(file.parentPath, file.name).slice(staged.length + 1))
    .sort();
  for (const path of inventory) files[path] = hash(readFileSync(join(staged, path)));
  const manifest = JSON.stringify({ revision: sha, files }, null, 2) + "\n";
  for (const path of new Set([...inventory, ...Object.keys(old)])) {
    if (
      !/^[\w.-]+(?:\/[\w.-]+)*$/.test(path) ||
      path.split("/").some((c) => c === "." || c === "..") ||
      path.startsWith("core/")
    )
      throw Error("Invalid generated path " + path);
    let target = dest;
    for (const part of path.split("/")) {
      target = join(target, part);
      if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error("Unexpected link " + target);
    }
    const actual = existsSync(target) ? hash(readFileSync(target)) : undefined;
    if (actual === files[path]) continue;
    if (actual !== undefined && actual !== old[path]) throw Error("Local changes in " + target);
    changes.push(path);
  }
  if (check) {
    if (changes.length || !existsSync(record) || read(record) !== manifest)
      throw Error("Packages differ. Run bun run packages to refresh.");
    return;
  }
  for (const path of changes) {
    if (!files[path]) rmSync(join(dest, path));
    else {
      mkdirSync(join(dest, path, ".."), { recursive: true });
      renameSync(join(staged, path), join(dest, path));
    }
  }
  if (!existsSync(record) || read(record) !== manifest) writeFileSync(record, manifest);
}

export async function packages(args: string[]) {
  if (args.some((arg) => arg !== "--check" && arg !== "--release"))
    throw Error("Usage: bun run packages [--check] [--release]");
  const sha = args.includes("--release") ? json(join(root, "sdk.lock.json")).revision : revision;
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("Invalid revision");
  const snapshot = join(root, "generated/native", sha);
  if (!existsSync(join(snapshot, "all-checks.json")))
    throw Error("Run a full sync with --check first");
  mkdirSync(join(root, ".cache"), { recursive: true });
  const tmp = mkdtempSync(join(root, ".cache/packages-"));
  try {
    const stats = await assemble(snapshot, sha, tmp);
    install(tmp, join(root, "packages"), sha, args.includes("--check"));
    console.log(stats);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (import.meta.main) await packages(process.argv.slice(2));
