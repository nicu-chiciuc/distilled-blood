import { Unsupported, type Model } from "./model.ts";

// The pinned model drops these query constraints. Keep the verified API
// rules in the contract, away from request rendering and the runtime.
// https://developers.cloudflare.com/api/kv/keys/methods/list/
// https://developers.cloudflare.com/api/kv/namespaces/methods/list/
export const queryRanges = new Map([
  ["com.cloudflare.kv#ListKeys.limit", { min: 10, max: 1000 }],
  ["com.cloudflare.kv#ListNamespaces.per_page", { min: 1, max: 1000 }],
]);

// The KV API returns { values: { absentKey: null } } in both bulk-read
// modes. The pinned Smithy model only marks the metadata map as nullable.
// Supply that fact before type generation so the normal sparse map codec
// represents a missing value separately from an omitted key.
export function cloudflareModel(model: Model): Model {
  if (model.provider !== "cloudflare" || model.resource !== "kv") return model;
  const id = "com.cloudflare.kv#BulkGetResultValues";
  const values = model.shapes[id];
  if (!values) return model;
  if (values.type !== "map" || values.value?.target !== "com.cloudflare.kv#BulkGetResultValue")
    throw new Unsupported("review KV bulk value nullability");
  return {
    ...model,
    shapes: {
      ...model.shapes,
      [id]: { ...values, traits: { ...values.traits, "smithy.api#sparse": {} } },
    },
  };
}
