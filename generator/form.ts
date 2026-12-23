import type { Member, Model, Operation } from "./model.ts";

// A Stripe v1 GET can carry contentType in its Smithy HTTP trait. It still
// has no body. A v2 POST generally uses JSON despite the same provider.
export function formBody(model: Model, op: Operation) {
  if (op.method === "GET" || op.method === "HEAD") return false;
  const traits = model.shapes[op.id]?.traits;
  const http = traits?.["smithy.api#http"] as { contentType?: string } | undefined;
  const type = http?.contentType ?? traits?.["com.distilled.openapi#contentType"];
  return type === "form-urlencoded" || type === "application/x-www-form-urlencoded";
}

// Distilled's core protocol gives explicit member styles precedence over the
// provider default. Stripe requests bracket notation in both API versions.
export function bracketQuery(model: Model, member: Member) {
  const traits = member.traits ?? {};
  if (traits["com.distilled.openapi#commaDelimited"] !== undefined) return false;
  if (traits["com.distilled.openapi#deepObject"] !== undefined) return true;
  if (traits["com.distilled.openapi#queryParams"] !== undefined) return false;
  return model.provider === "stripe";
}
