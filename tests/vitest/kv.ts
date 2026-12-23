// Test ABI only. Map data types at the language boundary. Blood owns the request,
// response decoding, error identity, message, retry decision and server hint.
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { Duration, Effect, Redacted } from "effect";
import * as Http from "effect/http/HttpClient";
import { recordNativeExchange } from "./check-native.ts";
import { exchange } from "./transport.ts";

type Token = { type: string; apiToken: Redacted.Redacted<string>; apiBaseUrl: string };
type Failure = {
  tag: string;
  code?: number | null;
  message?: string;
  retryable?: boolean;
  retry_after?: number | null;
};
type Class = new (values: Record<string, unknown>) => Error;
// Accept only the native wire spelling. Normalizing every key to camelCase
// used to hide a broken Blood encoder that emitted supportsUrlEncoding.
const fields = new Map([
  ["id", "id"],
  ["title", "title"],
  ["jurisdiction", "jurisdiction"],
  ["mode", "mode"],
  ["supports_url_encoding", "supportsUrlEncoding"],
]);

export function bindNamespace(
  credentials: Effect.Effect<Token>,
  classes: Record<string, Class>,
  retryKey: string,
) {
  return (input: { accountId: string; namespaceId: string }) =>
    Effect.gen(function* () {
      const auth = yield* credentials;
      if (auth.type !== "apiToken" || auth.apiBaseUrl !== "https://api.cloudflare.com/client/v4")
        throw Error("Unsupported credentials in fixture");
      const http = yield* Http.HttpClient;
      const result = yield* Effect.promise(async () => {
        let requests = 0;
        let output: { error: Failure } | { value: Record<string, unknown> } | undefined;
        await exchange(
          resolve("../replay"),
          { ...input, token: Redacted.value(auth.apiToken) },
          async (line) => {
            if (output) throw Error("Unexpected output after result");
            if (line.startsWith("REQUEST ")) {
              const { method, url, authorization } = JSON.parse(line.slice(8));
              if (method !== "GET" || ++requests > 1) throw Error("Unexpected native request");
              return Effect.runPromise(
                Effect.gen(function* () {
                  const reply = yield* http.get(url, { headers: { authorization } });
                  return {
                    status: reply.status,
                    body: yield* reply.text,
                    retry_after: reply.headers["retry-after"] ?? null,
                  };
                }),
              );
            }
            if (line.startsWith("RESULT ")) output = { value: JSON.parse(line.slice(7)) };
            else if (line.startsWith("ERROR ")) output = { error: JSON.parse(line.slice(6)) };
            else throw Error("Unexpected native output");
          },
        );
        if (!output || requests !== 1) throw Error("Expected one native exchange");
        appendFileSync("kv.jsonl", JSON.stringify(recordNativeExchange()) + "\n");
        return output;
      });
      if ("error" in result) {
        const e = result.error;
        const C = Object.hasOwn(classes, e.tag) ? classes[e.tag] : undefined;
        if (!C) throw Error("Unexpected native error " + e.tag);
        const err = new C({
          message: e.message,
          code: e.code ?? undefined,
          retryAfter: e.retry_after == null ? undefined : Duration.seconds(e.retry_after),
        });
        if (e.retryable) Object.assign(err, { [retryKey]: {} });
        return yield* Effect.fail(err);
      }
      return Object.fromEntries(
        Object.entries(result.value).map(([key, value]) => {
          const field = fields.get(key);
          if (!field) throw Error("Unexpected native KV field " + key);
          return [field, value];
        }),
      );
    });
}
