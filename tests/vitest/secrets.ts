// Replaces one SDK import in the second Vitest run. The suite still owns the
// mocked HttpClient, fixture builder, test cases, helper and all assertions.
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect, Stream } from "effect";
import * as Http from "effect/http/HttpClient";
import { drive } from "./transport.ts";
import { recordNativeExchange } from "./check-native.ts";

interface Input {
  accountId: string;
  storeId: string;
  perPage?: number;
}

export const listSecrets = {
  items: ({ accountId, storeId, perPage, ...other }: Input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (Object.keys(other).length) throw Error("Unmapped input in listSecrets test");
        const client = yield* Http.HttpClient;
        const exchanges: { path: string; status: number; body: string }[] = [];
        const items = yield* Effect.promise(() =>
          drive(
            resolve("../replay"),
            {
              operation: "listSecrets",
              account_id: accountId,
              store_id: storeId,
              per_page: perPage ?? null,
            },
            (path) =>
              Effect.runPromise(
                Effect.gen(function* () {
                  const response = yield* client.get("https://api.cloudflare.com/client/v4" + path);
                  const reply = { path, status: response.status, body: yield* response.text };
                  exchanges.push(reply);
                  return reply;
                }),
              ),
          ),
        );
        // Prove the SDK import actually resolved to Blood and retain enough
        // information to compare all requests and names even on length-only tests.
        recordNativeExchange();
        appendFileSync(
          "native.jsonl",
          JSON.stringify({
            input: { accountId, storeId, perPage },
            exchanges,
            names: items.map((s) => s.name),
          }) + "\n",
        );
        return Stream.fromIterable(items);
      }),
    ),
};
