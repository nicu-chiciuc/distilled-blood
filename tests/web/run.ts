// A typed SDK over real connections, against a server that misbehaves.
//
//   bun tests/web/run.ts
import { execFileSync, spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { blood } from "../../src/blood.ts";
import { cache } from "../../src/distilled.ts";

const binary = join(cache, "web-test");
const repo = resolve(import.meta.dirname, "../..");
execFileSync(blood, ["build", "web_test.main", "-o", binary], { cwd: repo, stdio: "inherit" });

const run = (base: string) =>
  new Promise<string>((done) => {
    const child = spawn(binary, [], {
      env: { RESEND_API_KEY: "key", RESEND_API_BASE_URL: base },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("close", () => done(out.trim()));
  });

const domain = {
  id: "1",
  name: "example.com",
  status: "verified",
  created_at: "now",
  region: "eu",
  capabilities: { sending: "enabled", receiving: "disabled" },
};
const good = JSON.stringify({ object: "list", has_more: false, data: [domain] });
type Handler = (request: IncomingMessage, response: ServerResponse, attempt: number) => void;
const json = (response: ServerResponse, status: number, text: string) =>
  response.writeHead(status, { "content-type": "application/json" }).end(text);

let failed = 0;
async function check(name: string, handler: Handler, expected: RegExp, attempts: number) {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url} ${request.headers.authorization}`);
    handler(request, response, seen.length);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const out = await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  server.closeAllConnections();
  server.close();
  const right = seen.every((line) => line === "GET /domains?limit=2 Bearer key");
  report(
    name,
    expected.test(out) && seen.length === attempts && right,
    `${out} after ${seen.length} attempts ${right ? "" : seen}`,
  );
}
function report(name: string, ok: boolean, detail: string) {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}: ${detail}`);
}

await check("an answer", (_, r) => json(r, 200, good), /^domains: example.com$/, 1);
await check(
  "a dropped connection",
  (q, r, n) => (n === 1 ? q.socket.destroy() : json(r, 200, good)),
  /^domains: example.com$/,
  2,
);
await check(
  "a busy server",
  (_, r, n) => json(r, n < 3 ? 503 : 200, n < 3 ? '{"message":"busy"}' : good),
  /^domains: example.com$/,
  3,
);
await check(
  "a declared error",
  (_, r) => json(r, 400, '{"name":"validation_error","message":"API key is invalid"}'),
  /^bad key: API key is invalid$/,
  1,
);
await check(
  "an answer of the wrong type",
  (_, r) => json(r, 200, '{"data":"none"}'),
  /^failed: 200 .* at [a-z_]+$/,
  1,
);
const refusedOut = await run("http://127.0.0.1:9");
report("nothing listening", /^no answer: .*(refused|Connect)/i.test(refusedOut), refusedOut);
const unknownOut = await run("http://nowhere.invalid");
report("an unknown host", /^no answer: .*(Dns|host)/i.test(unknownOut), unknownOut);
process.exit(failed ? 1 : 0);
