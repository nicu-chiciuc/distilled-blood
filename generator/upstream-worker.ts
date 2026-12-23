// One process per provider. Converters can exit the process and maintain
// global module state. A failed run never publishes a partial model set.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Operation } from "./model";
import { archivePath, git, revision as pinned, type Provider } from "./upstream";

type Context = {
  op: {
    id: string;
    def: {
      __input: string;
      __output: string;
      traits?: Record<string, any>;
      errors?: Array<{ target: string }>;
    };
  };
  exportName: string;
  pagination?: Operation["pagination"];
};

// Cache keys and extraction must cover exactly the same converter inputs.
export function converterPaths(p: Provider) {
  const pkg = p.nested?.package ?? p.name;
  return [
    ...(p.nested ? ["packages/core/src", "packages/core/package.json"] : []),
    ...(p.name === "aws"
      ? [
          "packages/core/src",
          "packages/core/package.json",
          "packages/s3/src/rules-engine",
          "packages/s3/package.json",
        ]
      : []),
    "packages/dev/src",
    "packages/dev/package.json",
    ...[
      "package.json",
      "scripts",
      "patches",
      "manual-specs",
      "src/api-version.ts",
      "src/protocol.ts",
      ...(p.nested ? ["src/" + p.nested.path + "/errors.ts"] : []),
    ]
      .filter((dir) => p.files.some((f) => f === dir || f.startsWith(dir + "/")))
      .map((dir) => "packages/" + pkg + "/" + dir),
  ];
}
function prepare(repo: string, tmp: string, p: Provider, revision: string) {
  const root = join(tmp, "packages", p.nested?.package ?? p.name);
  const paths = converterPaths(p);
  const files = execFileSync("git", ["-C", repo, "archive", revision, ...paths], {
    maxBuffer: 128 * 1024 * 1024,
  });
  execFileSync("tar", ["-xf", "-", "-C", tmp], { input: files });
  mkdirSync(join(root, "src"), { recursive: true });
  if (p.mirror) {
    const dest = join(root, "specs", p.mirror.name);
    mkdirSync(dest, { recursive: true });
    execFileSync("tar", [
      "-xzf",
      archivePath(p.mirror),
      "-C",
      dest,
      "--strip-components=1",
      p.mirror.name + "-" + p.mirror.pin + "/specs",
    ]);
  }

  // Override the CLI in an isolated copy. This keeps the original provider
  // configuration, patching, naming and pagination validation.
  const dev = join(tmp, "packages/dev");
  mkdirSync(join(tmp, "node_modules/@distilled.cloud"), { recursive: true });
  symlinkSync(dev, join(tmp, "node_modules/@distilled.cloud/dev"));
  if (p.name === "aws" || p.nested)
    symlinkSync(join(tmp, "packages/core"), join(tmp, "node_modules/@distilled.cloud/core"));
  if (p.name === "aws")
    symlinkSync(join(tmp, "packages/s3"), join(tmp, "node_modules/@distilled.cloud/s3"));
  // Bun 1.3 drops statements beginning with declare(...) as TS declarations.
  // Preserve Iceberg's local function calls by renaming this identifier.
  if (p.name === "iceberg") {
    const file = join(root, "scripts/convert.ts");
    writeFileSync(file, readFileSync(file, "utf8").replace(/\bdeclare\b/g, "declareError"));
  }
  const codegen = join(dev, "src/codegen");
  writeFileSync(
    join(codegen, "cli.ts"),
    "export let config; export function runGeneratorCli(options) { config = options }\n",
  );
  return { root, codegen };
}

export function checkOperations(actual: string[], expected: string[]) {
  const got = new Set(actual),
    want = new Set(expected);
  const extra = actual.filter((x) => !want.has(x)),
    missing = expected.filter((x) => !got.has(x));
  if (
    !got.size ||
    got.size !== actual.length ||
    want.size !== expected.length ||
    extra.length ||
    missing.length ||
    actual.length !== expected.length
  ) {
    throw new Error(
      "SDK mismatch: captured " +
        actual.length +
        " vs " +
        expected.length +
        " declared. Extra: " +
        extra.slice(0, 3).join(", ") +
        " Missing: " +
        missing.slice(0, 3).join(", "),
    );
  }
}

export function servicePaths(p: Provider) {
  const root =
    "packages/" + (p.nested?.package ?? p.name) + "/src/" + (p.nested ? p.nested.path + "/" : "");
  const dirs = [root + "services", root + "unstable-services"];
  if (p.name === "aws") dirs.push("packages/s3/src/services");
  return dirs;
}

export function reference(repo: string, p: Provider, revision: string = pinned) {
  const dirs = servicePaths(p);
  const lines = git(
    repo,
    "grep",
    "-E",
    "^export const [[:alnum:]_$]+: API\\.[[:alpha:]]*OperationMethod<",
    revision,
    "--",
    ...dirs,
  );
  return lines
    .trim()
    .split("\n")
    .map((line) => {
      const fields =
        /\/(unstable-)?services\/([^/]+)\.ts:export const ([\w$]+): API\.(\w*OperationMethod)</.exec(
          line,
        );
      assert.ok(fields, "Unexpected declaration: " + line);
      const [, unstable, resource, name, kind] = fields;
      return resource + "." + (unstable ? "unstable" : "stable") + "#" + name + ":" + kind;
    });
}

async function capture(repo: string, tmp: string, p: Provider, revision: string) {
  const { root, codegen } = prepare(repo, tmp, p, revision);
  const { collectModels } = await import(join(codegen, "models.ts"));
  const { splitByStability } = await import(join(codegen, "stability.ts"));
  const { inheritServiceErrors } = await import(join(codegen, "operations.ts"));
  const { generateService } = await import(join(codegen, "generator.ts"));
  const { streamsOutput, STREAM_WHEN_TRAIT } = await import(join(codegen, "members.ts"));
  await import(join(root, "scripts", p.nested?.path ?? "", "generate.ts"));
  const aws = p.name === "aws" ? await import(join(root, "scripts/spec.ts")) : undefined;
  const { mergePaginated } = await import(join(codegen, "pagination.ts"));
  const { config } = await import(join(codegen, "cli.ts"));
  assert.equal(resolve(config.root), root);
  const converted: Map<string, string> = await collectModels(() =>
    config.convert({ resource: "" }),
  );
  const directory = resolve(root, config.smithyDir ?? ".generated-specs");
  for (const path of converted.keys())
    if (dirname(path) !== directory || config.excludeModel?.(basename(path)))
      converted.delete(path);
  if (config.manualSpecsDir) {
    const manual = resolve(root, config.manualSpecsDir);
    if (existsSync(manual))
      for (const file of readdirSync(manual).filter((f) => f.endsWith(".json"))) {
        assert.ok(!converted.has(join(directory, file)), "Duplicate model " + file);
        converted.set(join(manual, file), readFileSync(join(manual, file), "utf8"));
      }
  }
  const expected = reference(repo, p, revision);
  const captured: string[] = [];
  let modules = 0,
    unstable = 0;
  const output = join(tmp, "out");
  mkdirSync(output);
  for (const [path, raw] of converted) {
    const model = JSON.parse(raw);
    converted.delete(path);
    const resource: string =
      config.resourceName?.({ model, file: basename(path) }) ?? basename(path, ".json");
    assert.match(resource, /^[a-zA-Z0-9_.-]+$/);
    config.transformModel?.(model, resource);
    for (const [tier, part] of Object.entries<any>(splitByStability(model))) {
      if (!part) continue;
      inheritServiceErrors(part.shapes);
      const operations: Operation[] = [];
      const key = resource + "." + tier;
      const spec = config.spec(part);
      const [serviceId, service] =
        Object.entries<any>(part.shapes).find(([, s]) => s.type === "service") ?? [];
      const cbor = service?.traits?.["smithy.protocols#rpcv2Cbor"] !== undefined;
      generateService(part, {
        ...spec,
        operation({ op: { id, def }, exportName: name, pagination }: Context) {
          if (aws) {
            name = aws.formatName(id, true);
            pagination = mergePaginated(
              def.traits?.["smithy.api#paginated"],
              service?.traits?.["smithy.api#paginated"],
            );
          }
          const kind = pagination
            ? "PaginatedOperationMethod"
            : // Older releases use StreamingOperationMethod for both streaming
              // modes. Only promote a conditional stream when the release does.
              def.traits?.[STREAM_WHEN_TRAIT] &&
                expected.includes(key + "#" + name + ":StreamableOperationMethod")
              ? "StreamableOperationMethod"
              : streamsOutput(def.traits)
                ? "StreamingOperationMethod"
                : "OperationMethod";
          const action = def.traits?.["com.tencentcloud#action"];
          // AWS RPC v2 CBOR derives its path from the Smithy service and operation names.
          // Tencent API 3.0 and AWS Query/JSON send an action to the service root.
          const http = cbor
            ? {
                method: "POST",
                uri: "/service/" + serviceId!.split("#")[1] + "/operation/" + id.split("#")[1],
              }
            : (def.traits?.["smithy.api#http"] ??
              (aws || action ? { method: "POST", uri: "/" } : undefined));
          if (!http?.method || !http.uri) throw new Error("Missing HTTP binding for " + id);
          captured.push(key + "#" + name + ":" + kind);
          operations.push({
            name,
            id,
            method: http.method,
            uri: http.uri,
            input: def.__input,
            output: def.__output,
            errors: def.errors?.map((e) => e.target) ?? [],
            kind,
            pagination,
          });
          return "";
        },
      });
      if (!operations.length) continue;
      const entry = {
        revision,
        provider: p.name,
        resource,
        tier,
        metadata: part.metadata,
        shapes: part.shapes,
        operations,
      };
      writeFileSync(join(output, key + ".json"), JSON.stringify(entry) + "\n", { flag: "wx" });
      modules++;
      if (tier === "unstable") unstable += operations.length;
    }
  }
  checkOperations(captured, expected);
  writeFileSync(
    join(tmp, "result.json"),
    JSON.stringify({ modules, operations: captured.length, unstable }),
  );
}

if (import.meta.main) {
  const [repo, tmp, revision = pinned] = process.argv.slice(2);
  assert.match(revision, /^[a-f0-9]{40}$/);
  assert.ok(repo && tmp);
  try {
    await capture(
      repo,
      tmp,
      JSON.parse(readFileSync(join(tmp, "provider.json"), "utf8")),
      revision,
    );
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
