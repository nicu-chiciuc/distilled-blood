import { fieldName, kindOf } from "../decode.ts";
import { Unsupported, type Model, type Operation } from "../model.ts";

const supported = new Set([
  "smithy.api#idempotencyToken",
  "smithy.api#documentation",
  "smithy.api#required",
  "smithy.api#httpLabel",
  "smithy.api#httpQuery",
  "smithy.api#httpHeader",
  "com.distilled.telemetry#attributes",
  "com.distilled.openapi#commaDelimited",
  "com.distilled.openapi#queryParams",
  "com.cloudflare.protocols#deepQuery",
]);

// An explicit location for every member. Resolve spelling, presence, and
// serialization before the printer gets involved.
export function bindings(model: Model, op: Operation) {
  const names = new Set<string>();
  const labels = new Set(Array.from(op.uri.matchAll(/\{([^}]+)\}/g), (m) => m[1]));
  const fields = Object.entries(model.shapes[op.input].members ?? {}).map(([key, m]) => {
    const t = m.traits ?? {};
    for (const trait of Object.keys(t))
      if (!supported.has(trait)) throw new Unsupported("unimplemented input trait " + trait);
    const page = !!op.pagination && (key === "page" || key === "per_page");
    const kind = kindOf(model, m.target);
    const token = "smithy.api#idempotencyToken" in t;
    const required = token || "smithy.api#required" in t;
    const base = { field: fieldName(key, names), target: m.target, required, kind, token, page };
    const query = t["smithy.api#httpQuery"],
      header = t["smithy.api#httpHeader"],
      deep = t["com.cloudflare.protocols#deepQuery"];
    const label = "smithy.api#httpLabel" in t;
    if (
      [label, query !== undefined, header !== undefined, deep !== undefined].filter(Boolean)
        .length > 1
    )
      throw new Unsupported("ambiguous binding " + key);
    if (token && (header !== "Idempotency-Key" || kind !== "string"))
      throw new Unsupported("token binding");
    if (page && (query !== key || required || !["integer", "double"].includes(kind)))
      throw new Unsupported("pagination binding " + key);
    if (label) {
      if (!required || kind !== "string" || !labels.delete(key))
        throw new Unsupported("label " + key);
      return { ...base, location: "path", key } as const;
    }
    if (typeof deep === "string") {
      const used = new Set<string>();
      const children = Object.entries(model.shapes[m.target].members ?? {}).map(([name, child]) => {
        if (kindOf(model, child.target) !== "string" || child.traits?.["smithy.api#required"])
          throw new Unsupported("deep query " + name);
        return { key: deep + "." + name, field: fieldName(name, used) };
      });
      if (!children.length) throw new Unsupported("empty deep query");
      return { ...base, location: "deep", children } as const;
    }
    if (typeof query === "string" || typeof header === "string") {
      if (
        typeof query === "string" &&
        kind === "list" &&
        "com.distilled.openapi#commaDelimited" in t
      ) {
        const target = model.shapes[m.target].member!.target;
        const item = kindOf(model, target);
        if (!["string", "enum"].includes(item)) throw new Unsupported("comma list " + key);
        return {
          ...base,
          location: "comma",
          key: query,
          element: target,
          enum: item === "enum",
        } as const;
      }
      if (!page && !["string", "enum", "integer", "boolean"].includes(kind))
        throw new Unsupported("unimplemented binding " + key);
      return {
        ...base,
        location: typeof query === "string" ? "query" : "header",
        key: String(query ?? header),
      } as const;
    }
    if (
      op.method !== "POST" ||
      query !== undefined ||
      deep !== undefined ||
      header !== undefined ||
      !["string", "enum", "double", "list", "map", "integer", "boolean"].includes(kind)
    )
      throw new Unsupported("body " + key);
    return { ...base, location: "body", key } as const;
  });
  if (labels.size) throw new Unsupported("unbound labels: " + [...labels].join(", "));
  return fields;
}

// A display-redacted value must never silently turn into a literal
// "<redacted>" in a request. Reject until a dedicated wire encoder exists.
export function checkSensitivity(
  model: Model,
  id: string,
  input: boolean,
  visited = new Set<string>(),
) {
  const shape = model.shapes[id];
  if (!shape || visited.has(id)) return;
  visited.add(id);
  if (shape.traits?.["smithy.api#sensitive"] !== undefined)
    throw new Unsupported("sensitive shape " + id);
  for (const member of [
    ...Object.values(shape.members ?? {}),
    shape.member,
    shape.key,
    shape.value,
  ]) {
    if (!member) continue;
    if (
      member.traits?.["smithy.api#sensitive"] !== undefined &&
      (input || shape.type !== "structure" || kindOf(model, member.target) !== "string")
    )
      throw new Unsupported("unsupported sensitive field " + id);
    checkSensitivity(model, member.target, input, visited);
  }
}
