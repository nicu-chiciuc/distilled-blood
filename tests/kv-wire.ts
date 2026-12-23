// Run the same native program as the optional live test. The loopback server
// compares its real HTTP requests to pinned Distilled's encoder. It has no
// access to provider credentials. Replies are synthetic and exercise Blood's
// typed results, including bytes that cannot round-trip through UTF-8.
import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { join } from "node:path";
import { Effect, Redacted, Result } from "effect";
import * as HttpRequest from "effect/http/HttpClientRequest";

async function parts(req: Request) {
  const form = await req.formData();
  const value = form.get("value"),
    metadata = form.get("metadata");
  ok(value instanceof Blob && typeof metadata === "string");
  return {
    keys: [...form.keys()].sort(),
    value: [...new Uint8Array(await value.arrayBuffer())],
    metadata: JSON.parse(metadata),
  };
}

async function compare(native: Request, reference: Request) {
  equal(native.method, reference.method);
  const a = new URL(native.url),
    b = new URL(reference.url);
  equal(b.origin, "https://api.cloudflare.com");
  equal("/client/v4" + a.pathname, b.pathname);
  deepStrictEqual([...a.searchParams].sort(), [...b.searchParams].sort());
  equal(native.headers.get("authorization"), reference.headers.get("authorization"));
  const type = reference.headers.get("content-type")?.split(";")[0];
  if (type === "multipart/form-data") {
    deepStrictEqual(await parts(native), await parts(reference));
  } else if (type === "application/json") {
    equal(native.headers.get("content-type")?.split(";")[0], type);
    deepStrictEqual(await native.json(), await reference.json());
  } else {
    equal(await reference.text(), "");
    equal(await native.text(), "");
  }
}

export async function kvWire(bin: string, ref: string) {
  const root = join(ref, "packages/cloudflare/src");
  const kv = await import(join(root, "services/kv.ts"));
  const { fromApiToken } = await import(join(root, "credentials.ts"));
  const { encodeRequest } = await import(join(ref, "packages/core/src/api.ts"));
  const credentials = fromApiToken({ apiToken: Redacted.make("fixture-ci") });
  const accountId = "fixture",
    namespaceId = "test",
    title = "distilled-blood-test-ci";
  const ns = { accountId, namespaceId };
  const key = { ...ns, keyName: "probe/a+%?" };
  const metadata = { owner: "blood", flag: false };
  const data = new Uint8Array([0, 1, 255, 195, 169, 13, 10]);
  const batch = Array.from({ length: 11 }, (_, i) => ({
    key: "b" + i,
    value: "value-" + i,
    metadata,
  }));
  const limit = 10,
    prefix = "b",
    cursor = "a/b+%=";
  const response = (result: unknown, result_info?: unknown) =>
    Response.json({ success: true, result, result_info });
  const listed = batch.map(({ key: name, metadata }) => ({ name, metadata }));
  const plan: [string, object, Response][] = [
    ["createNamespace", { accountId, title }, response({ id: namespaceId, title })],
    ["getNamespace", ns, response({ id: namespaceId, title })],
    [
      "updateNamespace",
      { ...ns, title: title + "-renamed" },
      response({ id: namespaceId, title: title + "-renamed" }),
    ],
    ["listNamespaces", { accountId, perPage: 5 }, response([{ id: namespaceId, title }])],
    ["putKey", { ...key, value: new Blob([data]), metadata, expirationTtl: 600 }, response(null)],
    [
      "getKey",
      key,
      new Response(data, {
        headers: { expiration: "1700000000", "content-type": "application/octet-stream" },
      }),
    ],
    ["getMetadata", key, response(metadata)],
    ["bulkPutKeys", { ...ns, body: batch }, response({ successful_key_count: 11 })],
    [
      "bulkGetKeys",
      { ...ns, keys: ["b1", "b2", "missing"] },
      response({ values: { b1: "value-1", b2: "value-2", missing: null } }),
    ],
    [
      "bulkGetKeys",
      { ...ns, keys: ["b2", "missing"], withMetadata: true },
      response({ values: { b2: { value: "value-2", metadata }, missing: null } }),
    ],
    ["listKeys", { ...ns, limit, prefix }, response(listed.slice(0, 10), { cursor })],
    ["listKeys", { ...ns, limit, prefix, cursor }, response(listed.slice(10))],
    ["deleteKey", key, response(null)],
    [
      "bulkDeleteKeys",
      { ...ns, body: batch.map((x) => x.key) },
      response({ successful_key_count: 11 }),
    ],
    ["deleteNamespace", ns, response(null)],
  ];
  let count = 0;
  let failure: Error | undefined;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (failure) return new Response(null, { status: 500 });
      const step = plan[count];
      try {
        ok(step, "Unexpected extra call");
        const [name, input, reply] = step;
        const request = await Effect.runPromise(
          encodeRequest(kv[name], input).pipe(
            Effect.provide(credentials),
          ) as Effect.Effect<HttpRequest.HttpClientRequest>,
        );
        await compare(req, Result.getOrThrow(HttpRequest.toWebResult(request)));
        count++;
        return reply;
      } catch (cause) {
        failure = new Error("KV request mismatch at " + step?.[0], { cause });
        return new Response(null, { status: 500 });
      }
    },
  });
  try {
    const proc = Bun.spawn([bin, "--temporary-namespace", "ci"], {
      env: {
        CLOUDFLARE_ACCOUNT_ID: accountId,
        DISTILLED_KV_LOOPBACK_PORT: String(server.port),
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 30000,
    });
    const [code, out, err] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    if (failure) throw failure;
    equal(code, 0, err + " after " + count + " requests");
    equal(count, plan.length);
    ok(out.includes("KV lifecycle passed."));
    console.log(
      "Matched",
      count,
      "native HTTP requests to Distilled across",
      new Set(plan.map(([name]) => name)).size,
      "KV operations",
    );
  } finally {
    await server.stop(true);
  }
}
