import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { nativeSync } from "../generator/native-sync.ts";
import { unpack } from "../generator/snapshot.ts";
import { cache, git } from "../generator/upstream.ts";

const method = "export const read: API.OperationMethod<Read, Output> = API.makeOperation();\n";

// A small, local Distilled repository exercises the real archive + converter
// subprocess without network access or a dependency on the user's caches.
function fixture() {
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "sync-test-"));
  const repo = join(dir, "upstream");
  const root = join(dir, "models");
  mkdirSync(repo);
  git(repo, "init", "--quiet");
  const write = (file: string, source: string) => {
    const path = join(repo, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  };
  const commit = () => {
    git(repo, "add", "--all");
    git(
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "-qm",
      "fixture",
    );
    return git(repo, "rev-parse", "HEAD").trim();
  };
  const dev = "packages/dev/src/codegen/";
  write("packages/dev/package.json", "{}");
  write(
    dev + "cli.ts",
    "export function runGeneratorCli() {throw Error('CLI should be replaced')}",
  );
  write(dev + "models.ts", "export const collectModels = (fn) => fn();");
  write(dev + "stability.ts", "export const splitByStability = (stable) => ({stable});");
  write(dev + "operations.ts", "export const inheritServiceErrors = () => {};");
  write(
    dev + "members.ts",
    "export const STREAM_WHEN_TRAIT='a#stream', streamsOutput = () => false;",
  );
  write(dev + "pagination.ts", "export const mergePaginated = () => {};");
  write(
    dev + "generator.ts",
    `
    export function generateService(model, config) {
      config.operation({op:{id:"test#Read",def:model.shapes["test#Read"]},exportName:"read"});
    }`,
  );
  write("packages/core/src/index.ts", "export {}");
  write("packages/core/package.json", "{}");
  function provider(name: string, uri: string, nested = false) {
    const pkg = "packages/" + name;
    const sub = nested ? "v2/" : "";
    const parent = nested ? "../.." : "..";
    write(pkg + "/package.json", "{}");
    write(pkg + "/src/" + sub + "services/api.ts", method);
    write(
      pkg + "/scripts/" + sub + "generate.ts",
      `
      import {resolve} from "node:path";
      import {runGeneratorCli} from "${parent}/../dev/src/codegen/cli.ts";
      const root=resolve(import.meta.dir,"${parent}");
      const shapes={"test#Read":{type:"operation",__input:"smithy.api#Unit",__output:"smithy.api#Unit",traits:{"smithy.api#http":{method:"GET",uri:${JSON.stringify(uri)}}}}};
      runGeneratorCli({root, spec:()=>({}), convert:()=>new Map([[resolve(root,".generated-specs/api.json"),JSON.stringify({shapes})]])});
    `,
    );
  }
  provider("widgets", "/widgets");
  const sync = (revision: string, ...flags: string[]) =>
    nativeSync(["--ref", revision, ...flags], { repo, root, seed: join(dir, "empty") });
  const report = (sha: string) =>
    JSON.parse(readFileSync(join(root, sha, "coverage.json"), "utf8"));
  const model = (sha: string) => join(root, sha, "models/widgets/api.stable.json");
  return {
    repo,
    root,
    write,
    commit,
    sync,
    provider,
    report,
    model,
    cleanup: () => rmSync(dir, { force: true, recursive: true }),
  };
}

test("extracts a tagged release only with consent and reuses matching provider inputs across commits", async () => {
  const f = fixture();
  try {
    f.provider("peers", "/peers");
    f.provider("peers", "/v2/peers", true);
    f.write("packages/graph/scripts/generate.ts", "generateGraphQLClient();");
    const first = f.commit();
    git(f.repo, "tag", "v1.2.3", first);
    await expect(f.sync("v1.2.3")).rejects.toThrow("--trust-converters");
    const result = await f.sync("v1.2.3", "--trust-converters", "--check");
    expect(result).toMatchObject({
      revision: first,
      providers: ["peers", "widgets", "peers-v2"],
      graphql: ["graph"],
      check: true,
    });
    expect(f.report(first).operations).toBe(3);
    await f.sync(first);
    expect(f.report(first).providers.map((p: any) => p.source)).toEqual([
      "cached",
      "cached",
      "cached",
    ]);
    f.provider("widgets", "/v2/widgets");
    const second = f.commit();
    await expect(f.sync(second, "widgets")).rejects.toThrow("--trust-converters");
    await f.sync(second, "--trust-converters");
    expect(f.report(second).providers.map((p: any) => p.source)).toEqual([
      "reused",
      "converted",
      "reused",
    ]);
    expect(JSON.parse(readFileSync(f.model(second), "utf8")).operations[0].uri).toBe("/v2/widgets");
    expect(JSON.parse(readFileSync(f.model(first), "utf8")).operations[0].uri).toBe("/widgets");
    f.write("README.md", "same converter inputs");
    const third = f.commit();
    await f.sync(third);
    expect(JSON.parse(readFileSync(f.model(third), "utf8")).revision).toBe(third);
    expect(f.report(third).providers.map((p: any) => p.source)).toEqual([
      "reused",
      "reused",
      "reused",
    ]);
  } finally {
    f.cleanup();
  }
}, 30000);

test("a modified cache, different SDK or changed shared converter cannot pass as a hit", async () => {
  const f = fixture();
  try {
    const first = f.commit();
    await f.sync(first, "--trust-converters");
    writeFileSync(f.model(first), readFileSync(f.model(first), "utf8").replace("/widgets", "/bad"));
    await expect(f.sync(first)).rejects.toThrow("--trust-converters");
    await f.sync(first, "--trust-converters");
    f.write("packages/dev/src/codegen/models.ts", "export const collectModels = fn => fn();");
    const next = f.commit();
    await expect(f.sync(next)).rejects.toThrow("--trust-converters");
    f.write(
      "packages/widgets/src/services/api.ts",
      method + method.replace("read:", "unexpected:"),
    );
    const broken = f.commit();
    await expect(f.sync(broken, "--trust-converters")).rejects.toThrow("SDK mismatch");
    expect(existsSync(f.model(broken))).toBe(false);
    expect(existsSync(f.model(first))).toBe(true);
    f.write("packages/extra/src/services/tasks.ts", method);
    await expect(f.sync(f.commit(), "widgets")).rejects.toThrow("No Smithy generator");
  } finally {
    f.cleanup();
  }
}, 30000);

test("rejects unsafe or ambiguous release selections before fetching", async () => {
  await expect(nativeSync(["--ref", "main"])).rejects.toThrow("release tag");
  await expect(nativeSync(["--latest", "--ref", "v1.2.3"])).rejects.toThrow("--latest or --ref");
  await expect(nativeSync(["--all", "widgets"])).rejects.toThrow("--all or provider");
});

test("the offline fixture archive can limit extraction to selected SDK sources", async () => {
  const f = fixture();
  try {
    f.provider("other", "/other");
    f.write("packages/widgets/package.json", JSON.stringify({ name: "@distilled.cloud/widgets" }));
    const revision = f.commit();
    await unpack(f.repo, revision, f.root, ["widgets"]);
    expect(
      readFileSync(
        join(f.root, "node_modules/@distilled.cloud/widgets/src/services/api.ts"),
        "utf8",
      ),
    ).toBe(method);
    expect(existsSync(join(f.root, "packages/other"))).toBe(false);
    expect(existsSync(join(f.root, "packages/widgets/scripts"))).toBe(false);
    await expect(unpack(f.repo, revision, f.root, ["../other"])).rejects.toThrow("package names");
  } finally {
    f.cleanup();
  }
}, 30000);
