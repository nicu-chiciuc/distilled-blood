// The credentials both SDKs get in tests/sdk/run.ts.
import * as Redacted from "effect/Redacted";

export const distilled = (sdk: any, base: string) =>
  sdk.fromApiKey({ apiKey: Redacted.make("key"), apiBaseUrl: base });

export const blood =
  'resend.Key(resend.Access { api_key: distilled.Secret.new("key"), base_url: base.clone() })';
