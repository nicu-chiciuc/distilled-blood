// Executes one operation in the SDK snapshot selected by the application.
// The host controls dependencies, credentials and the transport.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Effect, Layer, Redacted, Stream } from "effect";
import * as Fetch from "effect/http/FetchHttpClient";
import type { HttpClient } from "effect/http/HttpClient";

const limit = 16 * 1024 * 1024;
export class BridgeFailure extends Error {
  constructor(readonly status: 2 | 3 | 4 | 5) {
    super(
      [
        "",
        "",
        "Unknown operation",
        "Missing credentials layer",
        "Unsupported SDK value",
        "SDK operation failed",
      ][status],
    );
  }
}

type Dict = Record<string, unknown>;
const tags = new Set(["$bytes", "$bigint", "$date", "$secret", "$object"]);
function object(value: unknown): value is Dict {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Blood omits absent fields before encoding. Preserve explicit nulls.
export function fromWire(v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => fromWire(x));
  if (!object(v)) return v;
  const keys = Object.keys(v);
  const key = keys.length === 1 ? keys[0] : "";
  const x = v[key];
  if (tags.has(key)) {
    if (key === "$date" && typeof x === "string" && Number.isFinite(Date.parse(x)))
      return new Date(x);
    if (key === "$bigint" && typeof x === "string" && /^-?\d+$/.test(x)) return BigInt(x);
    if (key === "$secret") return Redacted.make(fromWire(x));
    if (
      key === "$bytes" &&
      typeof x === "string" &&
      Buffer.from(x, "base64").toString("base64") === x
    )
      return new Uint8Array(Buffer.from(x, "base64"));
    if (key !== "$object" || !object(x)) throw new BridgeFailure(4);
    return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, fromWire(y)]));
  }
  return Object.fromEntries(Object.entries(v).map(([k, y]) => [k, fromWire(y)]));
}

export function toWire(v: unknown): unknown {
  if (v === undefined) return null;
  if (typeof v === "bigint") return { $bigint: String(v) };
  if (typeof v === "number" && !Number.isFinite(v)) throw new BridgeFailure(4);
  if (typeof v === "function" || typeof v === "symbol") throw new BridgeFailure(4);
  if (Array.isArray(v)) return v.map(toWire);
  if (!object(v)) return v;
  if (Redacted.isRedacted(v) || Stream.isStream(v)) throw new BridgeFailure(4);
  if (v instanceof Date) return { $date: v.toISOString() };
  if (v instanceof Uint8Array) return { $bytes: Buffer.from(v).toString("base64") };
  if (![null, Object.prototype].includes(Object.getPrototypeOf(v))) throw new BridgeFailure(4);
  const out = Object.fromEntries(
    Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .map(([k, x]) => [k, toWire(x)]),
  );
  const keys = Object.keys(out);
  return keys.length === 1 && tags.has(keys[0]) ? { $object: out } : out;
}

export interface Binding {
  name: string;
  kind: string;
  input: string;
}
export function lookup(root: string, id: string) {
  const match =
    /^([a-f0-9]{40})\/([\w-]+\/src\/(?:[\w.-]+\/)*(?:unstable-)?services\/[\w.-]+)\#([\w$]+)$/.exec(
      id,
    );
  if (!match || match[2].split("/").some((x) => x === "." || x === ".."))
    throw new BridgeFailure(2);
  const [, revision, path, name] = match;
  const file = join(root, "blood", path, "operations.json");
  if (!existsSync(file)) throw new BridgeFailure(2);
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  const op = (manifest.operations as Binding[]).find((o) => o.name === name);
  if (manifest.revision !== revision || manifest.path !== path || !op) throw new BridgeFailure(2);
  if (
    ![
      "OperationMethod",
      "PaginatedOperationMethod",
      "StreamableOperationMethod",
      "StreamingOperationMethod",
    ].includes(op.kind)
  )
    throw new BridgeFailure(4);
  return { op, file: join(root, "packages", path + ".ts") };
}

// Every Distilled StreamingOperationMethod describes a response with an
// items array. Run only the prefix the caller explicitly asked to collect.
export function batch(method: (input: unknown) => unknown, envelope: unknown) {
  if (
    !Array.isArray(envelope) ||
    envelope.length !== 2 ||
    !Number.isSafeInteger(envelope[0]) ||
    envelope[0] < 1 ||
    envelope[0] > 1000
  )
    throw new BridgeFailure(4);
  const stream = method(fromWire(envelope[1]));
  if (!Stream.isStream(stream)) throw new BridgeFailure(4);
  return Stream.runCollect(Stream.take(stream, envelope[0])).pipe(
    Effect.map((items) => ({ items })),
  );
}

export async function call(
  root: string,
  id: string,
  input: unknown,
  http: Layer.Layer<HttpClient> = Fetch.layer,
) {
  const { op, file } = lookup(root, id);
  const service = await import(file);
  const method = Object.hasOwn(service, op.name) && service[op.name];
  if (typeof method !== "function" || !("input" in method) || !("output" in method))
    throw new BridgeFailure(2);
  const context = file.endsWith("/s3/src/services/s3.ts")
    ? join(root, "packages/aws/src")
    : dirname(dirname(file));
  const credentials = join(context, "credentials.ts");
  const auth = existsSync(credentials) ? await import(credentials) : {};
  const layer = auth.CredentialsFromEnv ?? auth.fromEnv?.();
  const deps = layer ? Layer.provideMerge(layer, http) : http;
  if (layer && !Layer.isLayer(layer)) throw new BridgeFailure(3);
  const program =
    op.kind === "StreamingOperationMethod" ? batch(method.stream, input) : method(fromWire(input));
  if (!Effect.isEffect(program)) throw new BridgeFailure(4);
  const result = await Effect.runPromiseExit(
    Effect.scoped(Effect.provide(program, deps)) as Effect.Effect<unknown, unknown>,
  );
  if (result._tag === "Failure") throw new BridgeFailure(5);
  return toWire(result.value);
}

export async function serve(root: string, http?: Layer.Layer<HttpClient>) {
  try {
    const input = await Bun.stdin.text();
    if (Buffer.byteLength(input) > limit) throw new BridgeFailure(4);
    const json = JSON.stringify(await call(root, process.argv[2] ?? "", JSON.parse(input), http));
    if (Buffer.byteLength(json) > limit) throw new BridgeFailure(4);
    await Bun.write(Bun.stdout, json);
  } catch (e) {
    // An SDK error can carry credentials, request data and remote text.
    process.exitCode = e instanceof BridgeFailure ? e.status : 1;
  }
}
