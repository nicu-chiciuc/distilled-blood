// The credentials both SDKs get in tests/sdk/run.ts.
import * as Redacted from "effect/Redacted";

/** From the environment, for every call. */
export const env = (base: string) => ({ RESEND_API_KEY: "key", RESEND_API_BASE_URL: base });

/** From the program, without an address. */
export const given = {
  distilled: (sdk: any) => sdk.fromApiKey({ apiKey: Redacted.make("key") }),
  blood: 'resend.Key(resend.Access { api_key: distilled.Secret.new("key") })',
};
