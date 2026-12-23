import { expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { httpFiles, httpPackage } from "../generator/native-http.ts";
import { cache } from "../generator/upstream.ts";
const blood = resolve(process.env.BLOOD_BIN ?? join(cache, "blood/blood"));

// Bun is the loopback fixture server. The separate Blood program runs with
// no PATH, application home, SDK source, external HTTP process or real token.
const probe = String.raw`namespace sdk
pub fn main() -> u8 needs { std.sys.Env } {
    let .Some(origin) = std.sys.Env.var("TEST_ORIGIN") else { return 1 }
    provide { LibHttp, NativeHttp } {
        let client = Client { base_url: origin.clone(), authorization: "Bearer fixture" }
        let headers: Vec<Header> = [
            Header { name: "Content-Type", value: "application/x-amz-json-1.0" },
            Header { name: "X-Amz-Target", value: "DynamoDB_20120810.ListTables" },
            Header { name: "X-Empty", value: "" }
        ]
        let body = "{\"name\":\"caf\u{00E9}\"}\n"
        let .Ok(result) = (try send_headers(client, "POST", "/a%2Fb?q=x%20y", body, headers)) else { return 2 }
        if result.status != 409 || result.body != "\u{00E9}chec\n" { return 3 }
        if response_header(result, "X-Ms-Error-Code") != .Some("AlreadyExists") { return 11 }
        let .Ok(redirect) = (try send(client, "GET", "/redirect", "")) else { return 4 }
        if redirect.status != 302 { return 5 }
        let .Ok(head) = (try send(client, "HEAD", "/head", "")) else { return 6 }
        if head.status != 200 || !head.body.is_empty() { return 7 }
        let .Err(.InvalidResponse) = (try send(client, "GET", "/invalid", "")) else { return 8 }
        let .Err(.ResponseTooLarge) = (try send(client, "GET", "/large", "")) else { return 9 }
        let .Err(.InvalidRequest) = (try send(client, "GET", "/../secret", "")) else { return 10 }
        let .Ok(empty) = (try send(client, "POST", "/empty", "")) else { return 12 }
        if empty.status != 204 || !empty.body.is_empty() { return 13 }
        let payload: Vec<u8> = [0, 254, 255, 0]
        let .Ok((meta, echoed)) = (try download(client, "PUT", "/bytes?mode=echo", payload, [
            Header { name: "Content-Type", value: "application/octet-stream" }
        ])) else { return 14 }
        if meta.status != 200 || echoed != payload { return 15 }
    }
    0
}
`;

test.skipIf(!existsSync(blood))(
  "native Blood sends exact requests and limits the response",
  async () => {
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "native-http-test-"));
    try {
      for (const file of httpFiles)
        copyFileSync(resolve(import.meta.dir, "../packages/core", file), join(dir, file));
      writeFileSync(join(dir, "main.blood"), probe);
      writeFileSync(join(dir, "package.blood"), httpPackage(true));
      const result = Bun.spawnSync([blood, "build"], {
        cwd: dir,
        stdout: "inherit",
        stderr: "inherit",
      });
      expect(result.exitCode).toBe(0);
      const received: string[] = [];
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(req) {
          const url = new URL(req.url);
          received.push(req.method + " " + url.pathname + url.search);
          if (url.pathname === "/api/a%2Fb") {
            received.push(
              req.headers.get("authorization") ?? "missing",
              req.headers.get("content-type") ?? "missing",
              req.headers.get("x-amz-target") ?? "missing",
              req.headers.get("x-empty") ?? "missing",
              await req.text(),
            );
            return new Response("échec\n", {
              status: 409,
              headers: { "x-ms-error-code": "AlreadyExists" },
            });
          }
          if (url.pathname === "/api/redirect")
            return new Response(null, { status: 302, headers: { Location: "/blocked" } });
          if (url.pathname === "/api/head") return new Response("ignore");
          if (url.pathname === "/api/invalid") return new Response(Uint8Array.of(0xff));
          if (url.pathname === "/api/large") return new Response(new Uint8Array(16777217));
          if (url.pathname === "/api/bytes") {
            const data = await req.bytes();
            received.push(req.headers.get("content-type") ?? "missing", data.join(","));
            return new Response(data);
          }
          if (url.pathname === "/api/empty") {
            received.push(req.headers.get("content-length") ?? "missing");
            return new Response(null, { status: 204 });
          }
          return new Response(null, { status: 400 });
        },
      });
      try {
        const child = Bun.spawn([join(dir, "sdk")], {
          cwd: dir,
          env: {
            TEST_ORIGIN: server.url.href + "api/",
            PATH: "",
            http_proxy: "http://127.0.0.1:1",
          },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [status, out, err] = await Promise.all([
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);
        expect(status, out + err).toBe(0);
        expect(received).toEqual([
          "POST /api/a%2Fb?q=x%20y",
          "Bearer fixture",
          "application/x-amz-json-1.0",
          "DynamoDB_20120810.ListTables",
          "",
          '{"name":"café"}\n',
          "GET /api/redirect",
          "HEAD /api/head",
          "GET /api/invalid",
          "GET /api/large",
          "POST /api/empty",
          "0",
          "PUT /api/bytes?mode=echo",
          "application/octet-stream",
          "0,254,255,0",
        ]);
      } finally {
        server.stop(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120000,
);
