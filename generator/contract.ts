import { bindings, checkSensitivity } from "./bindings.ts";
import { awsProtocol } from "./aws.ts";
// Inspect the final upstream declarations without importing or executing the SDK.
// A Smithy model alone doesn't contain the provider's resolved runtime strategy.
import { parseSync, type Expression } from "oxc-parser";
import { isDeepStrictEqual } from "node:util";
import { type Model, type Operation, Unsupported, snake, pascal } from "./model.ts";

function unwrap(x: Expression): Expression {
  while (x.type === "TSAsExpression" || x.type === "ParenthesizedExpression") x = x.expression;
  return x;
}
function properties(expr: Expression) {
  const obj = unwrap(expr);
  if (obj.type !== "ObjectExpression") throw new Unsupported("expected operation descriptor");
  const props = new Map<string, Expression>();
  for (const p of obj.properties) {
    if (p.type !== "Property" || p.computed || p.method || p.kind !== "init")
      throw new Unsupported("dynamic descriptor");
    const key =
      p.key.type === "Identifier" ? p.key.name : p.key.type === "Literal" ? p.key.value : null;
    if (typeof key !== "string" || props.has(key)) throw new Unsupported("invalid descriptor key");
    props.set(key, p.value as Expression);
  }
  return props;
}
function constant(e: Expression): unknown {
  const x = unwrap(e);
  if (x.type === "Literal") return x.value;
  if (x.type === "ArrayExpression")
    return x.elements.map((item) => {
      if (!item || item.type === "SpreadElement") throw new Unsupported("dynamic list");
      return constant(item);
    });
  return Object.fromEntries([...properties(x)].map(([k, v]) => [k, constant(v)]));
}

export function declarations(source: string) {
  const parsed = parseSync("sdk.ts", source);
  if (parsed.errors.length) throw Error(parsed.errors[0].message);
  const defs = new Map<string, Expression>();
  for (const node of parsed.program.body) {
    if (node.type !== "ExportNamedDeclaration" || node.declaration?.type !== "VariableDeclaration")
      continue;
    for (const d of node.declaration.declarations)
      if (d.id.type === "Identifier" && d.init) defs.set(d.id.name, unwrap(d.init));
  }
  return (op: Operation) => {
    const call = defs.get(op.name);
    if (call?.type !== "CallExpression")
      throw new Unsupported("missing upstream factory: " + op.name);
    const [builder, strategy] = call.arguments;
    if (
      call.arguments.length > 2 ||
      builder?.type !== "ArrowFunctionExpression" ||
      builder.body.type === "BlockStatement"
    )
      throw new Unsupported("dynamic operation config");
    const fields = properties(builder.body);
    const raw = (e?: { start: number; end: number }) =>
      e ? source.slice(e.start, e.end) : undefined;
    const {
      input,
      output,
      errors,
      serviceErrors,
      protocol,
      retry,
      telemetry,
      span,
      pagination,
      operationName,
      retryPolicy,
      ...extra
    } = Object.fromEntries(fields);
    if (!input || !output || !errors || errors.type !== "ArrayExpression")
      throw new Unsupported("missing schema or errors");
    const config = {
      factory: raw(call.callee),
      protocol: raw(protocol),
      retry: raw(retry),
      telemetry: raw(telemetry),
      span: span ? constant(span) : undefined,
      serviceErrors: raw(serviceErrors),
      errors: errors.elements.map((e) => raw(e ?? undefined)),
      strategy: raw(strategy),
      pagination: pagination ? constant(pagination) : undefined,
      operationName: operationName ? constant(operationName) : undefined,
      retryPolicy: retryPolicy ? constant(retryPolicy) : undefined,
      extra: Object.keys(extra),
    };
    if (!isDeepStrictEqual(config.pagination, op.pagination))
      throw new Unsupported("pagination differs from SDK: " + op.name);
    return config;
  };
}

export type Descriptor = ReturnType<ReturnType<typeof declarations>>;
interface Matcher {
  name: string;
  code: number;
  includes?: string;
}
function matchers(model: Model, op: Operation): Matcher[] {
  return op.errors.flatMap((id) => {
    const name = id.split("#")[1];
    const rules = model.shapes[id]?.traits?.["com.cloudflare.protocols#errorMatchers"];
    if (!/^[A-Z][a-zA-Z0-9_]*$/.test(name) || !Array.isArray(rules) || !rules.length)
      throw new Unsupported("unknown error " + id);
    return rules.map((rule) => {
      const { code, message, ...other } = rule;
      if (
        !Number.isSafeInteger(code) ||
        Object.keys(other).length ||
        (message !== undefined &&
          (typeof message?.includes !== "string" || Object.keys(message).length !== 1))
      )
        throw new Unsupported("unsupported error matcher " + id);
      return { name, code, includes: message?.includes };
    });
  });
}

function pageStrategy(model: Model, op: Operation) {
  const result = model.shapes[op.output].members?.result;
  const list = result && model.shapes[result.target];
  if (
    !list?.member ||
    list.type !== "list" ||
    Object.keys(model.shapes[op.output].members ?? {}).length !== 1 ||
    Object.keys(result?.traits ?? {}).some((t) => t.endsWith("#nullable")) ||
    list.traits?.["smithy.api#sparse"]
  )
    throw new Unsupported("expected one page of non-null items");
  return { strategy: "cloudflare.Pages", item: list.member.target } as const;
}

export function plan(model: Model, op: Operation, config: Descriptor) {
  // Smithy protocol test services have operationName but no telemetry metadata.
  const plainAws =
    model.provider === "aws" && config.telemetry === undefined && config.span === undefined;
  const span = plainAws
    ? config.operationName
    : typeof config.span === "string"
      ? config.span
      : (config.span as { op?: unknown })?.op;
  if (typeof span !== "string") throw new Unsupported("missing span");
  const traits = model.shapes[op.id].traits ?? {};
  if (Array.isArray(traits["smithy.api#auth"]) && !traits["smithy.api#auth"].length)
    throw new Unsupported("public operation with authenticated protocol");
  if (
    !isDeepStrictEqual(
      config.errors,
      op.errors.map((id) => id.split("#")[1]),
    )
  )
    throw new Unsupported("error list mismatch");
  const prefix = pascal(op.name),
    fn = snake(op.name);
  if (!/^[A-Z]\w*$/.test(prefix)) throw new Unsupported("invalid name");
  checkSensitivity(model, op.input, true);
  checkSensitivity(model, op.output, false);
  const differences = ["operation and status events only"];
  if (config.retryPolicy !== undefined)
    differences.push("upstream retry policy recorded but POST replay disabled");
  if (model.provider === "stripe") differences.push("explicit idempotency key required");
  if (traits["com.cloudflare.protocols#jurisdiction"])
    differences.push("jurisdiction available per request only");
  const base = { fn, prefix, span, op, config, differences };
  const known = new Set([
    "smithy.api#http",
    "smithy.api#documentation",
    "smithy.api#readonly",
    "smithy.api#paginated",
    "smithy.api#examples",
    "smithy.api#unstable",
    "com.distilled.telemetry#operation",
  ]);
  if (model.provider === "cloudflare") known.add("com.cloudflare.protocols#jurisdiction");
  if (model.provider === "stripe") known.add("com.distilled.openapi#contentType");
  if (model.provider === "aws") known.add("aws.api#clientDiscoveredEndpoint");
  for (const trait of Object.keys(traits))
    if (!known.has(trait)) throw new Unsupported("unimplemented operation trait " + trait);
  for (const id of op.errors)
    if (!/^[A-Z][a-zA-Z0-9_]*$/.test(id.split("#")[1]))
      throw new Unsupported("invalid error name " + id);
  const simple =
    config.factory === "API.make" &&
    op.kind === "OperationMethod" &&
    !config.strategy &&
    !op.pagination &&
    (plainAws || config.telemetry === "TELEMETRY") &&
    !config.extra.length;
  if (model.provider === "aws") {
    if (
      config.retryPolicy !== undefined &&
      !isDeepStrictEqual(config.retryPolicy, { maxAttempts: 4, baseMs: 25 })
    )
      throw new Unsupported("unreviewed retry policy");
    const protocol = awsProtocol(model, op);
    if (
      !simple ||
      config.protocol !== "AwsProtocol" ||
      config.retry !== "Retry" ||
      config.serviceErrors !== "AwsServiceErrors" ||
      config.operationName !== op.id.split("#")[1] ||
      !["1.0", "1.1"].includes(protocol.version) ||
      !protocol.target ||
      Object.keys(protocol).some((k) => !["target", "version", "service"].includes(k)) ||
      op.method !== "POST" ||
      op.uri !== "/"
    )
      throw new Unsupported("unimplemented AWS binding");
    return {
      ...base,
      kind: "aws-json",
      credentials: "aws.Credentials",
      replay: "never",
      pagination: null,
      version: protocol.version,
      service: protocol.service,
      target: protocol.target,
      errors: op.errors.map((id) => id.split("#")[1]),
    } as const;
  }
  if (config.retryPolicy !== undefined || config.operationName !== undefined)
    throw new Unsupported("unexpected protocol options");
  const api = traits["smithy.api#http"] as { method: string; uri: string };
  if (!["GET", "POST"].includes(op.method) || api?.method !== op.method || api.uri !== op.uri)
    throw new Unsupported("HTTP binding mismatch");
  if (model.provider === "stripe") {
    if (
      !simple ||
      config.protocol !== "StripeProtocol" ||
      config.retry !== "Retry.Retry" ||
      config.serviceErrors !== "StripeServiceErrors" ||
      op.errors.length ||
      op.method !== "POST" ||
      traits["com.distilled.openapi#contentType"] !== "form-urlencoded" ||
      !Object.values(model.shapes[op.input].members ?? {}).some(
        (m) =>
          m.traits?.["smithy.api#httpHeader"] === "Idempotency-Key" &&
          m.traits["smithy.api#idempotencyToken"],
      )
    )
      throw new Unsupported("unimplemented Stripe binding");
    return {
      ...base,
      kind: "stripe-form",
      bindings: bindings(model, op),
      credentials: "stripe.Credentials",
      replay: "never",
      pagination: null,
      errors: [],
    } as const;
  }
  if (model.provider !== "cloudflare") throw new Unsupported("no runtime for " + model.provider);
  const paged = op.pagination !== undefined;
  if (
    config.protocol !== (paged ? "CloudflarePaginatedProtocol" : "CloudflareProtocol") ||
    config.factory !== (paged ? "API.makePaginated" : "API.make") ||
    op.kind !== (paged ? "PaginatedOperationMethod" : "OperationMethod") ||
    config.strategy !== (paged ? "cloudflarePaginate" : undefined) ||
    config.serviceErrors !== "CloudflareServiceErrors" ||
    config.retry !== "Retry.Retry" ||
    config.telemetry !== "TELEMETRY" ||
    config.extra.length
  )
    throw new Unsupported("unimplemented operation configuration: " + JSON.stringify(config));
  const p = op.pagination;
  if (
    p &&
    !isDeepStrictEqual(p, {
      mode: "page",
      inputToken: "page",
      outputToken: "resultInfo.page",
      items: "result",
      pageSize: "perPage",
    })
  )
    throw new Unsupported("unimplemented pagination strategy");
  const members = model.shapes[op.input].members ?? {};
  if (
    p &&
    (!members.page ||
      !members.per_page ||
      model.shapes[op.output].members?.result?.traits?.[
        "com.cloudflare.protocols#envelopePayload"
      ] === undefined)
  )
    throw new Unsupported("missing pagination bindings");
  return {
    ...base,
    kind: "cloudflare",
    bindings: bindings(model, op),
    credentials: "cloudflare.Credentials",
    replay: op.method === "GET" ? "read" : "never",
    pagination: p ? pageStrategy(model, op) : null,
    errors: matchers(model, op),
  } as const;
}
export type Plan = ReturnType<typeof plan>;
