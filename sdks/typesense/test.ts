// The credentials both SDKs get in tests/typed/run.ts.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

export const distilled = (sdk: any) =>
  Layer.succeed(
    sdk.Credentials,
    Effect.succeed({ apiKey: Redacted.make("key"), apiBaseUrl: "https://api.test" }),
  );

export const blood =
  'typesense.Key(typesense.Access { api_key: distilled.Secret.new("key"), base_url: "https://api.test" })';
