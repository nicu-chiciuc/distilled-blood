import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  writeFileSync,
  cpSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { blood, load, render, writePackage } from "../generator/generate.ts";
import { checkPackage } from "../generator/check.ts";
import { fetchHttp } from "../generator/native-http.ts";
import { cache, revision } from "../generator/upstream.ts";

const example = resolve(import.meta.dir, "../examples/blood-http");
const haveModels =
  existsSync(join(cache, "native", revision, "models", "cloudflare")) ||
  existsSync(join(cache, "models", "cloudflare"));
const binary = [0, 255, 128, 1];

async function fields(request: Request) {
  // Bun infers File.type from the filename. Check media types on the wire
  // and rely on its independent form parser for the field names and bytes.
  const raw = await request.clone().text();
  const types = Array.from(raw.matchAll(/\r\nContent-Type: ([^\r\n]+)\r\n/g), (m) => m[1]);
  const entries: [string, Bun.FormDataEntryValue][] = [];
  (await request.formData()).forEach((value, key) => entries.push([key, value]));
  const parts = [];
  for (const [name, value] of entries) {
    parts.push(
      typeof value === "string"
        ? [name, value]
        : [name, value.name, types.shift(), [...(await value.bytes())]],
    );
  }
  return parts;
}

test.skipIf(!haveModels || !existsSync(blood))(
  "a separate Blood app uses first-party HTTP for R2 bytes, typed errors, NDJSON and multipart",
  async () => {
    const workspace = mkdtempSync(join(cache, "blood-http-"));
    try {
      cpSync(example, workspace, { recursive: true });
      const sdk = join(workspace, "sdk");
      const result = render(
        [
          ["r2.stable", "getObject"],
          ["cloudforce_one.stable", "createBinaryStorage"],
          ["vectorize.stable", "createDeprecatedIndexInsert"],
          ["ai.stable", "createAiToMarkdown"],
          ["pages.stable", "createDeployment"],
        ].map(([key, name]) => ({ model: load("cloudflare", key), pick: [name] })),
      );
      writePackage(sdk, result, "sdk", "workspace");
      expect(
        readdirSync(sdk).filter((name) => name.endsWith(".c") || name.includes("curl")),
      ).toEqual([]);
      copyFileSync(join(example, "../../packages/core/package.lock"), join(workspace, "package.lock"));
      const cwd = join(workspace, "app");
      fetchHttp(cwd, blood);
      const client = join(workspace, "client");
      execFileSync(blood, ["build", "-o", client], { cwd, stdio: "inherit" });
      if (process.platform === "darwin")
        expect(execFileSync("otool", ["-L", client], { encoding: "utf8" })).not.toContain(
          "libcurl",
        );
      const log: unknown[] = [];
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(req) {
          const path = new URL(req.url).pathname;
          log.push(req.method + " " + path);
          if (req.headers.get("authorization") !== "Bearer fixture")
            return new Response(null, { status: 401 });
          if (path.endsWith("/missing"))
            return Response.json({ success: false, errors: [{ code: 10007 }] }, { status: 404 });
          if (path.includes("/objects/"))
            return new Response(new Uint8Array(binary), { headers: { etag: "tag" } });
          if (path.endsWith("/insert")) {
            log.push(req.headers.get("content-type"), await req.text());
            return Response.json({ success: true, result: { count: 1 } });
          }
          log.push(await fields(req));
          if (path.endsWith("/binary"))
            return Response.json({
              success: true,
              result: {
                content_type: "application/octet-stream",
                md5: "fixture",
                sha1: "fixture",
                sha256: "fixture",
              },
            });
          if (path.endsWith("/tomarkdown")) return Response.json({ success: true, result: [] });
          return Response.json({ success: false, errors: [] }, { status: 418 });
        },
      });
      try {
        const proc = Bun.spawn([client], {
          cwd,
          env: { TEST_ORIGIN: server.url.href, PATH: "" },
          stderr: "pipe",
        });
        const [status, err] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
        expect(status, err + JSON.stringify(log)).toBe(0);
        expect(log).toEqual([
          "GET /accounts/a/r2/buckets/media/objects/file%20ab%2B",
          "GET /accounts/a/r2/buckets/media/objects/missing",
          "POST /accounts/a/cloudforce-one/binary",
          [["a.bin", "a.bin", "application/octet-stream", binary]],
          "POST /accounts/a/vectorize/indexes/v/insert",
          "application/x-ndjson",
          '{"id":1}\n',
          "POST /accounts/a/ai/tomarkdown",
          [
            [
              "doc.txt",
              "doc.txt",
              "text/plain",
              [...new TextEncoder().encode("----distilled-blood-form-0--")],
            ],
            ["photo", "photo", "application/octet-stream", [128, 0]],
          ],
          "POST /accounts/a/pages/projects/p/deployments",
          [
            ["_headers", "_headers", "application/octet-stream", [65]],
            ["branch", "main"],
            ["commit_dirty", "false"],
          ],
        ]);
      } finally {
        server.stop(true);
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  },
  180000,
);

test.skipIf(!existsSync(blood))(
  "workspace checks compile the actual member and invalidate a changed manifest",
  async () => {
    const dir = mkdtempSync(join(cache, "http-member-"));
    try {
      writePackage(dir, render([]), "sdk", "workspace");
      const good = await checkPackage(dir, blood, true);
      expect(good.checked, good.error).toBe(true);
      writeFileSync(
        join(dir, "package.blood"),
        'Package { name: "sdk", deps: [Dep { name: "missing" }] }\n',
      );
      const bad = await checkPackage(dir, blood, true);
      expect(bad.hash).not.toBe(good.hash);
      expect(bad.checked).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120000,
);
