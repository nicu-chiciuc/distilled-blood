import {
  existsSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  writeFileSync,
  copyFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { emit } from "./emit.ts";
import { Unsupported, type Model } from "./model.ts";
import { cache, revision } from "./upstream.ts";

const root = resolve(import.meta.dir, "..");
const models = join(cache, "models");
const out = join(root, "generated");
const read = (file: string) => readFileSync(file, "utf8");
const json = (file: string, data: unknown) =>
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
export const blood = process.env.BLOOD_BIN
  ? resolve(process.env.BLOOD_BIN)
  : existsSync(join(cache, "blood/blood"))
    ? join(cache, "blood/blood")
    : "blood";
const sample: Record<string, string[]> = {
  "accounts.stable": ["listAccounts"],
  "zones.stable": ["listZones"],
  "r2.stable": ["listBuckets", "getBucket", "createBucket"],
  "workers.stable": ["listLegacyScripts"],
};

export function render(modules: { model: Model; pick?: string[] }[]) {
  const names = new Set<string>([
      "send",
      "escape",
      "valid_target",
      "valid_origin",
      "validate_request",
      "invoke",
      "config_quote",
      "config_text",
      "response",
      "append_query_param",
      "add_member",
      "error_code",
      "succeeded",
      "envelope",
    ]),
    blocks: string[] = [];
  const operations = [] as {
    source: string;
    name: string;
    fn?: string;
    omitted?: string[];
    fallbacks?: string[];
    skipped?: string;
  }[];
  for (const { model, pick } of modules) {
    if (pick)
      for (const name of pick)
        if (!model.operations.some((op) => op.name === name))
          throw Error("Missing operation " + name);
    for (const op of model.operations) {
      if (pick && !pick.includes(op.name)) continue;
      const ref = {
        source: model.provider + "/" + model.resource + "." + model.tier,
        name: op.name,
      };
      try {
        let generated = emit(model, op);
        if (names.has(generated.fn)) generated = emit(model, op, true);
        const { code, fn, omitted, fallbacks } = generated;
        const declared = Array.from(
          code.matchAll(/^pub (?:struct|enum|fn) (?:r#)?(\w+)/gm),
          (m) => m[1],
        );
        if (declared.some((name) => names.has(name)) || new Set(declared).size !== declared.length)
          throw new Unsupported("name collision");
        for (const name of declared) names.add(name);
        blocks.push(code);
        operations.push({
          ...ref,
          fn,
          ...(omitted.length ? { omitted } : {}),
          ...(fallbacks.length ? { fallbacks } : {}),
        });
      } catch (e) {
        if (!(e instanceof Unsupported) || pick) throw e;
        operations.push({ ...ref, skipped: e.message });
      }
    }
  }
  return {
    operations,
    source:
      "// Generated from Distilled " +
      revision +
      ".\nnamespace sdk\n\n" +
      blocks.join("\n\n") +
      "\n",
  };
}

function writePackage(
  dir: string,
  result: ReturnType<typeof render>,
  mode: "demo" | "fixtures" | "sdk" = "sdk",
) {
  mkdirSync(dir, { recursive: true });
  for (const f of ["json.blood", "runtime.blood"])
    copyFileSync(join(root, "runtime", f), join(dir, f));
  writeFileSync(
    join(dir, "package.blood"),
    mode === "demo" ? 'Package { name: "sdk", entry: "sdk.main" }\n' : 'Package { name: "sdk" }\n',
  );
  writeFileSync(join(dir, "api.blood"), result.source);
  json(join(dir, "operations.json"), { revision, operations: result.operations });
  if (mode === "demo")
    copyFileSync(join(root, "examples/cloudflare/main.blood"), join(dir, "main.blood"));
  if (mode === "fixtures") {
    copyFileSync(join(root, "runtime/test.blood"), join(dir, "transport_test.blood"));
    copyFileSync(join(root, "examples/cloudflare/demo_test.blood"), join(dir, "demo_test.blood"));
  }
}

function load(provider: string, key: string): Model {
  const m = JSON.parse(read(join(models, provider, key + ".json")));
  if (m.revision !== revision || m.provider !== provider || m.resource + "." + m.tier !== key)
    throw Error("Mismatched model " + key + "; run extraction again");
  return m;
}

export function demo() {
  const fixtures = Object.entries(sample).map(([key, pick]) => ({
    model: load("cloudflare", key),
    pick,
  }));
  const reads = fixtures.map(({ model, pick }) => ({
    model,
    pick: pick.filter((n) => n.startsWith("list")),
  }));
  for (const { model, pick } of reads)
    for (const op of model.operations) {
      if (pick.includes(op.name) && op.method !== "GET")
        throw Error("Live example must only include GET operations");
    }
  writePackage(join(out, "fixtures"), render(fixtures), "fixtures");
  const dir = join(out, "demo");
  writePackage(dir, render(reads), "demo");
  return dir;
}

export async function generate(args: string[]) {
  if (args[0] === "--demo") {
    console.log(demo());
    return;
  }
  if (args[0] === "--select") {
    const [, provider, ...specs] = args;
    if (!/^[a-z0-9-]+$/.test(provider ?? "") || !specs.length)
      throw Error("Use --select provider resource.stable#operation ...");
    const picks = new Map<string, Set<string>>();
    for (const spec of specs) {
      const match = /^([a-zA-Z0-9_.-]+\.(?:stable|unstable))#([a-zA-Z0-9_$]+)$/.exec(spec);
      if (!match) throw Error("Expected resource.stable#operation: " + spec);
      const [, key, name] = match;
      if (!picks.has(key)) picks.set(key, new Set());
      picks.get(key)!.add(name);
    }
    const result = render(
      [...picks].map(([key, names]) => ({ model: load(provider, key), pick: [...names] })),
    );
    const dir = join(out, "selection", provider);
    writePackage(dir, result);
    console.log(dir);
    return;
  }
  const check = args.includes("--check");
  const known = readdirSync(models, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const all = args.includes("--all");
  const selectors = all ? known : [...new Set(args.filter((a) => a !== "--check"))];
  if (!selectors.length)
    throw Error("Choose a provider, provider/resource.stable, --all or --demo");
  const jobs = selectors.flatMap((selector) => {
    const [provider, key, ...extra] = selector.split("/");
    if (!known.includes(provider) || extra.length) throw Error("Unknown target " + selector);
    const files = readdirSync(join(models, provider))
      .filter((f) => f.endsWith(".json") && (!key || key + ".json" === f))
      .sort();
    if (!files.length) throw Error("No models for " + selector);
    return files.map((file) => ({ provider, key: file.slice(0, -5) }));
  });
  if (new Set(jobs.map((j) => j.provider + "/" + j.key)).size !== jobs.length)
    throw Error("Overlapping selectors");
  const rows: {
    provider: string;
    key: string;
    count: number;
    emitted: number;
    partial: number;
    checked?: boolean;
  }[] = [];
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const { provider, key } = jobs[next++];
      const result = render([{ model: load(provider, key) }]);
      const dir = join(out, "sdk", provider, key);
      writePackage(dir, result);
      const row = {
        provider,
        key,
        count: result.operations.length,
        emitted: result.operations.filter((o) => o.fn).length,
        partial: result.operations.filter((o) => o.fallbacks || o.omitted).length,
        checked: undefined as boolean | undefined,
      };
      rows.push(row);
      if (check && row.emitted) {
        const tmp = mkdtempSync(join(cache, "check-"));
        try {
          for (const f of ["json.blood", "runtime.blood", "api.blood", "package.blood"])
            copyFileSync(join(dir, f), join(tmp, f));
          const proc = Bun.spawn([blood, "check"], { cwd: tmp, stdout: "pipe", stderr: "pipe" });
          const [exit, stdout, stderr] = await Promise.all([
            proc.exited,
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
          ]);
          row.checked = exit === 0;
          if (exit !== 0) console.error(provider, key, (stdout + stderr).slice(0, 500));
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
      }
    }
  }
  await Promise.all(Array.from({ length: check ? 3 : 1 }, worker));
  const totals = {
    modules: rows.length,
    operations: rows.reduce((n, r) => n + r.count, 0),
    emitted: rows.reduce((n, r) => n + r.emitted, 0),
    partial: rows.reduce((n, r) => n + r.partial, 0),
    checked: rows.reduce((n, r) => n + (r.checked ? r.emitted : 0), 0),
    failedModules: rows.filter((r) => r.checked === false).length,
  };
  const report = join(
    out,
    all && check ? "all-checks.json" : all ? "all.json" : check ? "checks.json" : "generation.json",
  );
  json(report, { revision, totals, modules: rows });
  console.log(report, totals);
  if (totals.failedModules) process.exitCode = 1;
}
if (import.meta.main) await generate(process.argv.slice(2));
