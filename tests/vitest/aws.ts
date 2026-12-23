import * as Body from "effect/http/HttpBody";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect, Redacted } from "effect";
import * as Http from "effect/http/HttpClient";
import * as Request from "effect/http/HttpClientRequest";
import { recordNativeExchange } from "./check-native.ts";
import { exchange } from "./transport.ts";

type Class = new (args: { message: string }) => Error;
type Config = { operationName: string; input: { ast: unknown }; errors: Class[] };
type Credentials = {
  accessKeyId: Redacted.Redacted<string>;
  secretAccessKey: Redacted.Redacted<string>;
  region: string;
};
type Shape = {
  type: string;
  __output: string;
  __input: string;
  members?: Record<string, { target: string; traits?: Record<string, unknown> }>;
  member?: { target: string };
  value?: { target: string };
};
type Shapes = Record<string, Shape>;
type Header = { name: string; value: string };
const models = new Map<string, Shapes>();

// Only convert representations that cannot cross JSON unchanged. Never read
// a case's expected value or the mock response to reconstruct an SDK result.
function fromBlood(value: unknown, id: string | undefined, shapes: Shapes): unknown {
  if (value == null || !id) return value;
  const shape = shapes[id];
  if (id === "smithy.api#Blob" || shape?.type === "blob") {
    if (typeof value !== "string") throw Error("Expected base64 blob");
    return Uint8Array.from(Buffer.from(value, "base64"));
  }
  if (id === "smithy.api#Timestamp" || shape?.type === "timestamp") {
    if (typeof value === "string") return new Date(value);
    if (typeof value !== "number") throw Error("Expected timestamp");
    return new Date(value * 1000);
  }
  if (Array.isArray(value)) return value.map((v) => fromBlood(v, shape?.member?.target, shapes));
  if (typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        fromBlood(v, shape?.members?.[key]?.target ?? shape?.value?.target, shapes),
      ]),
    );
  return value;
}
function toBlood(
  value: unknown,
  id: string | undefined,
  shapes: Shapes,
  format?: unknown,
): unknown {
  const shape = id ? shapes[id] : undefined;
  if (value instanceof Date) {
    if (format === "http-date") return value.toUTCString();
    if (format === "date-time") return value.toISOString();
    return value.getTime() / 1000;
  }
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  if (typeof value === "number" && !Number.isFinite(value))
    throw Error("Unsupported non-finite number");
  if (Array.isArray(value)) return value.map((v) => toBlood(v, shape?.member?.target, shapes));
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => {
        const member = shape?.members?.[key];
        return [
          key,
          toBlood(
            v,
            member?.target ?? shape?.value?.target,
            shapes,
            member?.traits?.["smithy.api#timestampFormat"],
          ),
        ];
      }),
    );
  return value;
}

export function bind(
  credentials: Effect.Effect<Credentials>,
  endpoint: Effect.Effect<string>,
  serviceOf: (ast: unknown) => { serviceShapeName: string },
) {
  return (config: () => Config) => (input: unknown) =>
    Effect.gen(function* () {
      const op = config();
      const service = serviceOf(op.input.ast).serviceShapeName;
      if (!/^[A-Za-z0-9]+$/.test(service)) throw Error("Unexpected service");
      if (!models.has(service))
        models.set(service, JSON.parse(readFileSync(service + ".json", "utf8")).shapes);
      const shapes = models.get(service)!;
      const id = Object.keys(shapes).find(
        (id) => shapes[id].type === "operation" && id.endsWith("#" + op.operationName),
      );
      if (!id) throw Error("Unknown operation " + op.operationName);
      const http = yield* Http.HttpClient;
      const auth = yield* credentials;
      const host = new URL(yield* endpoint);
      // The native signer restricts hosts to AWS domains. No HTTP leaves the mock.
      // Cases asserting the endpoint itself are excluded during selection.
      if (host.href !== "https://example.com/") throw Error("Unsupported endpoint");
      const result = yield* Effect.promise(async () => {
        let sent = false;
        let outcome: { value: unknown } | { error: Error } | undefined;
        await exchange(
          resolve("client"),
          {
            host: "fixture.us-west-2.amazonaws.com",
            signing_region: auth.region,
            access: Redacted.value(auth.accessKeyId),
            secret: Redacted.value(auth.secretAccessKey),
            target: service + "." + op.operationName,
            payload: JSON.stringify(toBlood(input, shapes[id].__input, shapes)),
          },
          async (line) => {
            if (outcome) throw Error("Unexpected trailing SDK output");
            if (line.startsWith("REQUEST ") && !sent) {
              const req: { method: "POST"; url: string; headers: Header[]; body: string } =
                JSON.parse(line.slice(8));
              sent = true;
              // Set headers last. Effect body helpers can overwrite the native Content-Type.
              const request = Request.make(req.method)(req.url, { body: Body.raw(req.body) }).pipe(
                Request.setHeaders(req.headers.map((h) => [h.name, h.value] as const)),
              );
              return Effect.runPromise(
                Effect.gen(function* () {
                  const response = yield* http.execute(request);
                  const headers = Object.entries(response.headers).map(([name, value]) => ({
                    name,
                    value,
                  }));
                  return { status: response.status, headers, body: yield* response.text };
                }),
              );
            }
            if (!sent) throw Error("Missing native request");
            if (line.startsWith("RESULT "))
              outcome = {
                value: fromBlood(JSON.parse(line.slice(7)), shapes[id].__output, shapes),
              };
            else if (line === "DECODE") outcome = { error: Error("Native response decode failed") };
            else if (line.startsWith("ERROR ")) {
              const [, name, message] = /^ERROR (\w+) (.*)$/.exec(line) ?? [];
              const E = op.errors.find((e) => e.name === name);
              if (!E) throw Error("Unknown native error " + name);
              outcome = { error: new E({ message: JSON.parse(message) }) };
            } else throw Error("Unexpected native response");
          },
        );
        if (!outcome) throw Error("No Blood result");
        recordNativeExchange();
        return outcome;
      });
      if ("error" in result) return yield* Effect.fail(result.error);
      return result.value;
    });
}
