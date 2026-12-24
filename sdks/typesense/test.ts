// The credentials both SDKs get in tests/sdk/run.ts.

/** From the environment, for every call. */
export const env = (base: string) => ({ TYPESENSE_API_KEY: "key", TYPESENSE_API_URL: base });
