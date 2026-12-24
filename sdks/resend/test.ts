// The credentials both SDKs get in tests/typed/run.ts.
import * as Redacted from "effect/Redacted";

export const distilled = (sdk: any) =>
  sdk.fromApiKey({ apiKey: Redacted.make("key"), apiBaseUrl: "https://api.test" });

export const blood =
  'resend.Key(resend.Access { api_key: distilled.Secret.new("key"), base_url: "https://api.test" })';
