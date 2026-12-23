import { generateModal, modalOperations, modalWorkspace } from "./grpc.ts";
import { repository } from "./snapshot.ts";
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
import { publish } from "./extract.ts";
import { checkPackage } from "./check.ts";
import { Shapes } from "./decode.ts";
import { structCode, structRuntime } from "./struct.ts";
import {
  coreFiles,
  bloodFiles,
  curlFiles,
  writeHttp,
  fetchHttp,
  type Backend,
} from "./native-http.ts";
import { snake, wireProvider } from "./model.ts";
import { CborCodecs } from "./aws-cbor.ts";
import { QueryCodecs } from "./aws-query.ts";
import { emit } from "./emit.ts";
import { defaultClient } from "./endpoint.ts";
import { Unsupported, type Model } from "./model.ts";
import { cache, revision } from "./upstream.ts";

const root = resolve(import.meta.dir, "..");
const synced = join(cache, "native", revision, "models");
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

export function render(modules: { model: Model; pick?: string[] }[], sha = revision) {
  const runtime = [
    ...coreFiles,
    "errors.blood",
    ...(modules.some((m) => ["azure", "microsoft-graph"].includes(m.model.provider))
      ? ["paging.blood"]
      : []),
    "datetime.blood",
    ...(modules.some((m) => wireProvider(m.model.provider) === "google") ? ["google.blood"] : []),
    ...(modules.some((m) => m.model.provider === "tencentcloud") ? ["tencent.blood"] : []),
    ...(modules.some((m) => m.model.provider === "aws") ? ["aws-json.blood"] : []),
  ];
  const names = new Set([
    "json_object_offsets",
    "json_property",
    "json_present",
    "json_required",
    "json_optional",
    "json_write",
    "json_write_some",
    ...[
      ...runtime,
      ...bloodFiles,
      ...curlFiles,
      "multipart.blood",
      "form.blood",
      ...(runtime.includes("aws-json.blood")
        ? ["aws-query.blood", "aws-public.blood", "aws-cbor.blood"]
        : []),
    ]
      .filter((f) => f.endsWith(".blood"))
      .flatMap((f) =>
        Array.from(
          read(join(root, "packages/core", f)).matchAll(
            /^(?:pub|priv) (?:extern )?(?:struct|enum|fn|service|layer) (?:r#)?(\w+)/gm,
          ),
          (m) => m[1],
        ),
      ),
  ]);
  const shapes = new Shapes(names),
    blocks: string[] = [];
  const operations = [] as {
    source: string;
    name: string;
    fn?: string;
    documents?: string[];
    unmatched?: string[];
    skipped?: string;
  }[];
  const endpoints = new Map<string, string>();
  const codecs: string[] = [];
  for (const [index, { model, pick }] of modules.entries()) {
    const query = new QueryCodecs(model, shapes, index);
    const cbor = new CborCodecs(model, shapes, index);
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
      shapes.begin();
      query.begin();
      cbor.begin();
      try {
        const { code, fn, unmatched, endpoint } = emit(
          model,
          op,
          shapes,
          names.has(snake(op.name)),
          query,
          cbor,
        );
        const declared = Array.from(
          code.matchAll(/^pub (?:struct|enum|fn) (?:r#)?(\w+)/gm),
          (m) => m[1],
        );
        if (declared.some((name) => names.has(name)) || new Set(declared).size !== declared.length)
          throw new Unsupported("name collision");
        if (endpoint) {
          if (
            endpoints.has(endpoint.type)
              ? endpoints.get(endpoint.type) !== endpoint.code
              : names.has(endpoint.type) || declared.includes(endpoint.type)
          )
            throw new Unsupported("conflicting endpoint definitions");
          endpoints.set(endpoint.type, endpoint.code);
          names.add(endpoint.type);
        }
        for (const name of declared) names.add(name);
        query.commit();
        cbor.commit();
        blocks.push(code);
        operations.push({
          ...ref,
          fn,
          ...(shapes.documents.size ? { documents: [...shapes.documents] } : {}),
          ...(unmatched.length ? { unmatched } : {}),
        });
      } catch (e) {
        shapes.rollback();
        if (!(e instanceof Unsupported) || pick) throw e;
        operations.push({ ...ref, skipped: e.message });
      }
    }
    for (const [file, code] of [
      ["aws-query.blood", query.code()],
      ["aws-cbor.blood", cbor.code()],
    ]) {
      if (!code) continue;
      if (!runtime.includes(file)) runtime.push(file);
      codecs.push(code);
    }
  }
  if (blocks.some((b) => /aws_xml_(send|download)\(/.test(b))) {
    if (!runtime.includes("aws-query.blood")) runtime.push("aws-query.blood");
    runtime.push("aws-xml.blood");
  }
  if (blocks.some((b) => /aws_rest_(upload|download)\(/.test(b))) runtime.push("aws-payload.blood");
  if (runtime.includes("aws-query.blood") || blocks.some((b) => /aws_public_(rpc|rest)\(/.test(b)))
    runtime.push("aws-public.blood");
  if (blocks.some((b) => b.includes("http_date("))) runtime.push("http-date.blood");
  if (endpoints.has("GoogleMediaClient")) runtime.push("google-media.blood");
  if (endpoints.size) runtime.push("endpoints.blood");
  if (endpoints.has("LinkedInClient")) runtime.push("linkedin.blood");
  if (endpoints.has("UnifiClient")) runtime.push("unifi.blood");
  const clients = new Map<string, string>();
  for (const { model } of modules) {
    const client = defaultClient(model);
    if (!client || names.has(client.name)) continue;
    if (clients.has(client.name) && clients.get(client.name) !== client.url)
      throw Error("Conflicting service endpoints for " + client.name);
    clients.set(client.name, client.url);
  }
  for (const [name, url] of clients)
    blocks.unshift(`/// Bearer client for ${url}. Pass the token without a prefix.
pub fn ${name}(token: str) -> Client {
    Client { base_url: "${url}", authorization: "Bearer $token" }
}`);
  blocks.unshift(...endpoints.values(), ...codecs);
  const multipart =
    endpoints.has("GoogleMediaClient") || blocks.some((b) => b.includes("multipart_body(parts,"));
  if (multipart) runtime.push("multipart.blood");
  if (
    multipart ||
    endpoints.has("LinkedInClient") ||
    runtime.includes("aws-query.blood") ||
    blocks.some((b) => /\b(?:form_body|form_query|dotted_query)\(/.test(b))
  )
    runtime.push("form.blood");
  return {
    operations,
    runtime,
    revision: sha,
    source:
      "// Generated from Distilled " +
      sha +
      ".\nnamespace sdk\n\n" +
      structRuntime +
      "\n" +
      structCode("UnitObject", []) +
      "\n\n" +
      shapes.code() +
      "\n\n" +
      blocks.join("\n\n") +
      "\n",
  };
}

export function writePackage(
  dir: string,
  result: ReturnType<typeof render>,
  mode: "demo" | "fixtures" | "sdk" = "sdk",
  backend: Backend = mode === "sdk" ? "core" : "curl",
) {
  mkdirSync(dir, { recursive: true });
  for (const f of result.runtime) copyFileSync(join(root, "packages/core", f), join(dir, f));
  writeHttp(dir, backend, mode === "demo", result.runtime);
  writeFileSync(join(dir, "api.blood"), result.source);
  json(join(dir, "operations.json"), { revision: result.revision, operations: result.operations });
  if (mode === "demo")
    copyFileSync(join(root, "examples/cloudflare/main.blood"), join(dir, "main.blood"));
  if (mode === "fixtures") {
    copyFileSync(join(root, "packages/core/test.blood"), join(dir, "transport_test.blood"));
    copyFileSync(join(root, "examples/cloudflare/demo_test.blood"), join(dir, "demo_test.blood"));
  }
}

export function load(
  provider: string,
  key: string,
  base = existsSync(join(synced, provider)) ? synced : models,
  sha = revision,
): Model {
  const m = JSON.parse(read(join(base, provider, key + ".json")));
  if (m.revision !== sha || m.provider !== provider || m.resource + "." + m.tier !== key)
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

// Split large packages at operation boundaries only. Each part independently
// contains all reachable types. An operation is never split or truncated.
export function parts(
  model: Model,
  sha = revision,
  bytes = 12 * 1024 * 1024,
): ReturnType<typeof render>[] {
  const result = render([{ model }], sha);
  if (result.source.length <= bytes || model.operations.length <= 1) return [result];
  const half = Math.ceil(model.operations.length / 2);
  return [model.operations.slice(0, half), model.operations.slice(half)].flatMap((operations) =>
    parts({ ...model, operations }, sha, bytes),
  );
}

export async function generate(
  args: string[],
  options?: { models: string; revision: string; out: string; providers: string[]; repo?: string },
) {
  const base = options?.models ?? (existsSync(synced) ? synced : models),
    sha = options?.revision ?? revision;
  const target = options?.out ?? out;
  if (args[0] === "--demo") {
    console.log(demo());
    return;
  }
  if (args[0] === "--select") {
    const check = args.includes("--check");
    const release = args.includes("--release");
    const ref = args.indexOf("--ref");
    if (ref >= 0 && (release || !/^[0-9a-f]{40}$/.test(args[ref + 1] ?? "")))
      throw Error("Choose --release or --ref <synced commit SHA>");
    const selectedSha = release
      ? JSON.parse(read(join(root, "sdk.lock.json"))).revision
      : ref >= 0
        ? args[ref + 1]
        : sha;
    const [, provider, ...specs] = args.filter(
      (a, index) =>
        a !== "--workspace" &&
        a !== "--curl" &&
        a !== "--check" &&
        a !== "--release" &&
        a !== "--ref" &&
        (ref < 0 || index !== ref + 1),
    );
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
    // Modal exports one linked protobuf schema. A selection narrows the
    // operation index while retaining the generated message graph and client.
    if (provider === "modal") {
      const member = args.includes("--workspace");
      if (args.includes("--curl")) throw Error("Modal uses Blood gRPC over HTTP/2");
      const parent = join(out, "selection", selectedSha);
      mkdirSync(parent, { recursive: true });
      const staging = mkdtempSync(join(parent, ".build-")),
        dir = join(staging, "out");
      try {
        const source = join(out, "native", selectedSha, "sdk", "modal");
        let methods: Map<string, string>;
        if (existsSync(join(source, "grpc.json"))) {
          mkdirSync(dir);
          for (const file of readdirSync(source).filter(
            (f) => f.endsWith(".blood") || f === "package.lock" || f === "grpc.json",
          ))
            copyFileSync(join(source, file), join(dir, file));
          const index = JSON.parse(read(join(dir, "grpc.json")));
          if (index.revision !== selectedSha) throw Error("Mismatched Modal schema");
          methods = new Map(Object.entries(index.methods));
        } else methods = generateModal(repository, selectedSha, blood, dir);
        const operations = [...picks].flatMap(([k, p]) =>
          modalOperations(
            load(provider, k, join(cache, "native", selectedSha, "models"), selectedSha),
            methods,
            p,
          ),
        );
        json(join(dir, "operations.json"), { revision: selectedSha, operations });
        if (member) {
          writeFileSync(join(dir, "package.blood"), modalWorkspace().member);
          rmSync(join(dir, "package.lock"));
        } else fetchHttp(dir, blood);
        if (check) {
          const verdict = await checkPackage(dir, blood, member ? "modal" : false);
          if (!verdict.checked) throw Error(verdict.error);
        }
        publish(staging, join(parent, provider));
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
      console.log(join(parent, provider));
      return;
    }
    const result = render(
      [...picks].map(([key, names]) => ({
        model: load(
          provider,
          key,
          selectedSha === revision ? undefined : join(cache, "native", selectedSha, "models"),
          selectedSha,
        ),
        pick: [...names],
      })),
      selectedSha,
    );
    const parent = join(out, "selection", selectedSha);
    mkdirSync(parent, { recursive: true });
    const dir = join(parent, provider);
    const staging = mkdtempSync(join(parent, ".build-"));
    try {
      if (args.includes("--workspace") && args.includes("--curl"))
        throw Error("Choose either --workspace or --curl");
      const backend = args.includes("--curl")
        ? "curl"
        : args.includes("--workspace")
          ? "workspace"
          : "blood";
      writePackage(join(staging, "out"), result, "sdk", backend);
      if (existsSync(join(staging, "out", "package.lock"))) fetchHttp(join(staging, "out"), blood);
      if (check) {
        const verdict = await checkPackage(join(staging, "out"), blood, backend === "workspace");
        if (!verdict.checked) throw Error(verdict.error);
      }
      publish(staging, dir);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    console.log(dir);
    return;
  }
  const check = args.includes("--check");
  const known = readdirSync(base, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const all = args.includes("--all");
  if (all && !options && !existsSync(join(cache, "native", revision, "coverage.json")))
    throw Error("Run sync --all before generating the full catalog");
  const selectors = all
    ? (options?.providers ?? known)
    : [...new Set(args.filter((a) => a !== "--check"))];
  if (!selectors.length)
    throw Error("Choose a provider, provider/resource.stable, --all or --demo");
  const jobs = selectors.flatMap((selector) => {
    const [provider, key, ...extra] = selector.split("/");
    if (!known.includes(provider) || extra.length) throw Error("Unknown target " + selector);
    const files = readdirSync(join(base, provider))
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
    documents: number;
    unmatched: number;
    checked?: boolean;
    packages?: { name: string; checked?: boolean; hash?: string; error?: string }[];
  }[] = [];
  const grpcJobs = jobs.filter((j) => j.provider === "modal");
  if (grpcJobs.length) {
    const sdk = join(target, "sdk");
    mkdirSync(sdk, { recursive: true });
    const tmp = mkdtempSync(join(sdk, ".grpc-")),
      dir = join(tmp, "out");
    try {
      const methods = generateModal(options?.repo ?? repository, sha, blood, dir);
      const verdict = check ? await checkPackage(dir, blood) : undefined;
      if (verdict && !verdict.checked) throw Error("Modal gRPC: " + verdict.error);
      for (const { provider, key } of grpcJobs) {
        const operations = modalOperations(load(provider, key, base, sha), methods).map((op) => ({
          ...op,
          package: "..",
        }));
        mkdirSync(join(dir, key));
        json(join(dir, key, "operations.json"), { revision: sha, operations });
        rows.push({
          provider,
          key,
          count: operations.length,
          emitted: operations.length,
          documents: 0,
          unmatched: 0,
          checked: verdict?.checked,
          packages: [{ name: "..", ...verdict }],
        });
      }
      publish(tmp, join(sdk, "modal"));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const { provider, key } = jobs[next++];
      if (provider === "modal") continue;
      const packages = parts(load(provider, key, base, sha), sha);
      const dir = join(target, "sdk", provider, key);
      const records = packages.map((pkg, i) => ({
        name: packages.length === 1 ? "." : "part-" + String(i + 1).padStart(3, "0"),
        pkg,
      }));
      const operations = records.flatMap(({ name, pkg }) =>
        pkg.operations.map((op) => (name === "." ? op : { ...op, package: name })),
      );
      mkdirSync(join(target, "sdk", provider), { recursive: true });
      const tmp = mkdtempSync(join(target, "sdk", provider, ".build-"));
      try {
        for (const { name, pkg } of records) writePackage(join(tmp, "out", name), pkg);
        if (packages.length > 1)
          json(join(tmp, "out", "operations.json"), { revision: sha, operations });
        publish(tmp, dir);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
      const results = [];
      for (const { name, pkg } of records) {
        if (!pkg.operations.some((o) => o.fn)) continue;
        const verdict = check ? await checkPackage(join(dir, name), blood) : undefined;
        if (verdict && !verdict.checked)
          console.error(provider, key, name, verdict.error?.slice(0, 440));
        results.push({ name, ...verdict });
      }
      const emitted = operations.filter((o) => o.fn).length;
      rows.push({
        provider,
        key,
        count: operations.length,
        emitted,
        documents: operations.filter((o) => o.documents).length,
        unmatched: operations.filter((o) => o.unmatched).length,
        packages: results,
        checked: check && emitted ? results.every((r) => r.checked) : undefined,
      });
      if (check && rows.length % 200 === 0)
        console.log("Checked through", rows.length, "of", jobs.length);
    }
  }
  const concurrency = Number(process.env.BLOOD_JOBS ?? 3);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16)
    throw Error("BLOOD_JOBS must be 1..16");
  await Promise.all(Array.from({ length: check ? concurrency : 1 }, worker));
  const totals = {
    modules: rows.length,
    operations: rows.reduce((n, r) => n + r.count, 0),
    emitted: rows.reduce((n, r) => n + r.emitted, 0),
    documents: rows.reduce((n, r) => n + r.documents, 0),
    unmatched: rows.reduce((n, r) => n + r.unmatched, 0),
    checked: rows.reduce((n, r) => n + (r.checked ? r.emitted : 0), 0),
    failedModules: rows.filter((r) => r.checked === false).length,
  };
  const report = join(
    target,
    all && check ? "all-checks.json" : all ? "all.json" : check ? "checks.json" : "generation.json",
  );
  rows.sort((a, b) => (a.provider + "/" + a.key).localeCompare(b.provider + "/" + b.key));
  json(report, { revision: sha, totals, modules: rows });
  console.log(report, totals);
  if (totals.failedModules) process.exitCode = 1;
  return totals;
}
if (import.meta.main) await generate(process.argv.slice(2));
