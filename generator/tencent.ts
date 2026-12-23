import { type Model, type Operation, Unsupported } from "./model.ts";

// TC3 uses the operation trait, not a guessed service or the TS export name.
// The shared request builder keeps the optional region out of the signed JSON.
export function tencent(model: Model, op: Operation) {
  const shape = model.shapes[op.id];
  if (
    model.provider !== "tencentcloud" ||
    shape?.type !== "operation" ||
    op.method !== "POST" ||
    op.uri !== "/" ||
    op.kind !== "OperationMethod"
  )
    throw new Unsupported("Tencent Cloud TC3 requires a unary POST /");
  const traits = shape.traits ?? {};
  if (
    [
      "smithy.api#auth",
      "smithy.api#optionalAuth",
      "smithy.api#endpoint",
      "smithy.api#requestCompression",
    ].some((k) => k in traits)
  )
    throw new Unsupported("Tencent Cloud protocol override");
  const { service, action, version } = (traits["com.tencentcloud#action"] ?? {}) as Record<
    string,
    unknown
  >;
  if (
    typeof service !== "string" ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(service) ||
    typeof action !== "string" ||
    !/^[a-zA-Z0-9_]+$/.test(action) ||
    typeof version !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(version)
  )
    throw new Unsupported("missing or malformed Tencent Cloud action");

  const input = model.shapes[op.input];
  if (input?.type !== "structure") throw new Unsupported("Tencent Cloud request shape");
  for (const [key, m] of Object.entries(input.members ?? {})) {
    const wire = m.traits ?? {};
    const region =
      key === "region" &&
      wire["smithy.api#httpHeader"] === "X-TC-Region" &&
      m.target === "smithy.api#String";
    if (
      (key === "region" && !region) ||
      Object.keys(wire).some(
        (k) => k.startsWith("smithy.api#http") && !(k === "smithy.api#httpHeader" && region),
      )
    )
      throw new Unsupported("unexpected Tencent Cloud binding: " + key);
  }
  return { service, action, version };
}
