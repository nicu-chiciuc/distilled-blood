import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type ServerHttp2Stream } from "node:http2";
import { join, resolve } from "node:path";
import { blood, load } from "../generator/generate.ts";
import { grpcClient, modalOperations, modalWorkspace } from "../generator/grpc.ts";
import { fetchHttp } from "../generator/native-http.ts";
import { cache, revision } from "../generator/upstream.ts";

const root = resolve(import.meta.dir, "..");
const sdk = join(root, "generated/native", revision, "sdk/modal");
test("unrecognised bproto output cannot silently produce an empty SDK", () => {
  expect(() => grpcClient("", "")).toThrow("Unexpected bproto");
});

test.skipIf(!process.env.DISTILLED_REAL_MODELS || !existsSync(blood))(
  "Modal's generated Blood client sends gRPC frames, switches credentials and receives status trailers over HTTP/2",
  async () => {
    const dir = mkdtempSync(join(cache, "grpc-test-"));
    const server = createServer();
    const calls: { headers: IncomingHttpHeaders; data: Buffer }[] = [];
    try {
      const index = JSON.parse(readFileSync(join(sdk, "grpc.json"), "utf8"));
      expect(index.revision).toBe(revision);
      const model = load("modal", "app.stable");
      expect(() => modalOperations(model, new Map())).toThrow("No matching gRPC");
      const ops = modalOperations(
        model,
        new Map(Object.entries(index.methods)),
        new Set(["appCountLogs"]),
      );
      expect(ops[0].fn).toBe("modal.client.ModalClientClient.app_count_logs_with");
      cpSync(join(root, "examples/modal"), dir, { recursive: true });
      const member = join(dir, "modal");
      cpSync(sdk, member, { recursive: true, filter: (f) => f === sdk || f.endsWith(".blood") });
      writeFileSync(join(member, "package.blood"), modalWorkspace().member);
      const cwd = join(dir, "app"),
        bin = join(dir, "client");
      fetchHttp(cwd, blood);
      execFileSync(blood, ["build", "app.main", "-o", bin], { cwd });
      server.on("stream", (stream: ServerHttp2Stream, headers: IncomingHttpHeaders) => {
        const data: Buffer[] = [];
        stream.on("data", (chunk) => data.push(Buffer.from(chunk)));
        stream.on("end", () => {
          calls.push({ headers, data: Buffer.concat(data) });
          const reject = calls.length === 2;
          stream.respond(
            { ":status": 200, "content-type": "application/grpc" },
            { waitForTrailers: true },
          );
          stream.on("wantTrailers", () =>
            stream.sendTrailers({ "grpc-status": reject ? "16" : "0" }),
          );
          // Uncompressed frame carrying app_id="a", buckets=[{stdout_logs:7}].
          stream.end(
            reject ? Buffer.alloc(0) : Buffer.from([0, 0, 0, 0, 7, 10, 1, 97, 18, 2, 16, 7]),
          );
        });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw Error("Missing loopback address");
      const app = Bun.spawn([bin], {
        cwd,
        env: { PATH: "", TEST_PORT: String(address.port) },
        stderr: "pipe",
      });
      const timeout = setTimeout(() => app.kill(), 18000);
      try {
        expect(await app.exited, await new Response(app.stderr).text()).toBe(0);
      } finally {
        clearTimeout(timeout);
      }
      expect(calls).toHaveLength(2);
      for (const [i, call] of calls.entries()) {
        expect(call.headers[":path"]).toBe(ops[0].path);
        expect(call.headers[":method"]).toBe("POST");
        expect(call.headers["x-modal-client-version"]).toBe("1.6.3");
        expect(call.data).toEqual(Buffer.from([0, 0, 0, 0, 3, 10, 1, 97 + i]));
      }
      expect(calls[0].headers["x-modal-token-id"]).toBe("test-id");
      expect(calls[0].headers["x-modal-token-secret"]).toBe("test-secret");
      expect(calls[0].headers.authorization).toBeUndefined();
      expect(calls[1].headers.authorization).toBe("Bearer test-bearer");
      expect(calls[1].headers["x-modal-token-secret"]).toBeUndefined();
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
