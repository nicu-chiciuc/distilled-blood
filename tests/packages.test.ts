import { test, expect } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  cpSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
  symlinkSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { install, serviceLocation } from "../generator/packages.ts";
import { blood } from "../generator/generate.ts";
import { cache, revision } from "../generator/upstream.ts";

const root = resolve(import.meta.dir, "..");
const read = (file: string) => readFileSync(file, "utf8");

test("service names separate stable, unstable, reserved names and split packages", () => {
  expect(serviceLocation("cloudflare", "r2.stable", ".")).toEqual({
    name: "cloudflare.r2",
    dir: "cloudflare/src/services/r2",
  });
  expect(serviceLocation("clickhouse-cloud", "service.unstable", ".")).toEqual({
    name: "clickhouse_cloud.unstable._service",
    dir: "clickhouse-cloud/src/unstable-services/service",
  });
  expect(serviceLocation("stripe", "stripe.stable", "part-002").name).toBe(
    "stripe.stripe.part_002",
  );
  expect(() => serviceLocation("core", "a.stable", ".")).toThrow();
  expect(() => serviceLocation("aws", "../b.stable", ".")).toThrow();
  expect(() => serviceLocation("aws", "s3.stable", "..")).toThrow();
});

test("package refresh preserves local files, checks drift and removes stale generated files", () => {
  mkdirSync(cache, { recursive: true });
  const tmp = mkdtempSync(join(cache, "layout-test-"));
  const dest = join(tmp, "packages"),
    stage = join(tmp, "stage");
  try {
    mkdirSync(stage);
    mkdirSync(dest);
    writeFileSync(join(dest, "local"), "keep");
    writeFileSync(join(stage, "first"), "old");
    install(stage, dest, revision, false);
    writeFileSync(join(stage, "first"), "old");
    install(stage, dest, revision, true);
    writeFileSync(join(stage, "second"), "new");
    expect(() => install(stage, dest, revision, true)).toThrow("differ");
    expect(existsSync(join(dest, "second"))).toBe(false);
    rmSync(join(stage, "first"));
    writeFileSync(join(dest, "first"), "custom");
    expect(() => install(stage, dest, revision, false)).toThrow("Local changes");
    expect(existsSync(join(dest, "second"))).toBe(false);
    writeFileSync(join(dest, "first"), "old");
    install(stage, dest, revision, false);
    expect(existsSync(join(dest, "first"))).toBe(false);
    expect(read(join(dest, "local"))).toBe("keep");
    expect(read(join(dest, "second"))).toBe("new");
    symlinkSync(tmp, join(dest, "alias"));
    mkdirSync(join(stage, "alias"));
    writeFileSync(join(stage, "alias", "outside"), "bad");
    expect(() => install(stage, dest, revision, false)).toThrow("Unexpected link");
    expect(existsSync(join(tmp, "outside"))).toBe(false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("an independent Blood app imports two service packages by Git path", async () => {
  mkdirSync(cache, { recursive: true });
  const tmp = mkdtempSync(join(cache, "git-import-"));
  const repo = join(tmp, "repo"),
    app = join(tmp, "app");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  const run = async (...args: string[]) => {
    // Keep compiler output out of Bun's test-runner pipes.
    const output = join(tmp, "stdout"),
      error = join(tmp, "stderr");
    const proc = Bun.spawn([blood, ...args], {
      cwd: app,
      stdout: Bun.file(output),
      stderr: Bun.file(error),
    });
    if (await proc.exited) throw Error(read(error) + read(output));
    return read(output);
  };
  try {
    for (const service of ["r2", "zones"]) {
      const path = "packages/cloudflare/src/services/" + service;
      cpSync(join(root, path), join(repo, path), {
        recursive: true,
        filter: (p) => !p.endsWith("/.blood"),
      });
    }
    git("init", "-q", "-b", "main");
    git("config", "uploadpack.allowFilter", "true");
    git("add", "packages");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "SDK fixture",
    );
    mkdirSync(app);
    for (const file of ["package.blood", "main.blood", "bucket_tests.blood"]) {
      const input = read(join(root, "examples/installed", file));
      writeFileSync(
        join(app, file),
        input.replace(
          "https://github.com/nicu-chiciuc/distilled-blood.git",
          pathToFileURL(repo).href,
        ),
      );
    }
    await run("pkg", "lock");
    await run(
      "pkg",
      "add",
      pathToFileURL(repo).href,
      "--branch",
      "main",
      "--name",
      "cloudflare.zones",
      "--path",
      "packages/cloudflare/src/services/zones",
      "--caps",
      "Clock,Fs,Net,Process,Random,Scheduler",
    );
    await run("pkg", "fetch");
    for (const name of ["cloudflare.r2", "cloudflare.zones"]) {
      const why = JSON.parse(await run("pkg", "why", name, "--json"));
      expect(why.chains.some((c: { nodes: string[] }) => c.nodes.join("/") === "app/" + name)).toBe(
        true,
      );
      const installed = join(app, ".blood/pkgs", why.source.hash.replace(/^blake3:/, ""));
      for (const file of ["LICENSE", "NOTICE"]) {
        expect(read(join(installed, file))).toBe(read(join(root, file)));
      }
    }
    writeFileSync(
      join(app, "zones_tests.blood"),
      'namespace app\n\ntest "zones in the same app" {\n    let request = cloudflare.zones.GetZoneRequest { zone_id: "example" }\n    assert cloudflare.zones.prepare_get_zone(request)?.path == "/zones/example"\n}\n',
    );
    const result = JSON.parse(await run("test", "--engine", "native", "--json"));
    expect(result.ok).toBe(true);
    expect(result.passed).toBe(3);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}, 150000);
