// Turn a live Distilled operation into the data the Blood engine runs on.
//
// This reads the object Distilled itself executes: its schemas, their traits and its
// error classes. A test's throwaway operation and a published SDK's operation are the
// same kind of object, so both go through here. Anything that can't be described
// faithfully is refused by name. Nothing is guessed or left out.
import type * as AST from "effect/SchemaAST";

/** The modules of the Distilled checkout being described. */
export interface Distilled {
  trait: typeof import("@distilled.cloud/core/trait");
  annotations: typeof import("@distilled.cloud/core/annotations");
  sensitive: typeof import("@distilled.cloud/core/sensitive");
  rest: typeof import("@distilled.cloud/core/protocol-rest");
  http: typeof import("@distilled.cloud/core/protocol-http");
  errors: typeof import("@distilled.cloud/core/errors");
  category: typeof import("@distilled.cloud/core/category");
}
/** An operation as its SDK configures it. */
export interface Source {
  name?: string;
  input: AST.AST;
  output: AST.AST;
  errors: readonly unknown[];
  /** Everything else in the operation's configuration. */
  config?: Readonly<Record<string, unknown>>;
}
export interface Described {
  name: string;
  http: object;
  input: number;
  output: number;
  errors: ErrorClass[];
  types: Type[];
  dictionaries: object[];
  retries?: object;
}
export interface Type {
  kind: string;
  members?: Member[];
  item?: number;
  arms?: number[];
  one_of?: unknown[];
  nullable?: boolean;
  sensitive?: boolean;
  /** A number that is always whole. Only the declarations know it, not the engine. */
  whole?: boolean;
  [more: string]: unknown;
}
export interface Member {
  key: string;
  of: number;
  optional: boolean;
  [more: string]: unknown;
}
export interface ErrorClass {
  tag: string;
  fields: string[];
  [more: string]: unknown;
}
export class Undescribed extends Error {}

type Class = { fields?: Record<string, { ast?: AST.AST }>; identifier?: string; name: string };
type Names = Record<string, string | readonly string[]>;
type Role = "input" | "output" | "value";

/** Configuration that changes nothing about one plain call. */
const elsewhere = new Set([
  ...["input", "output", "errors", "serviceErrors", "protocol", "retry", "operationName"],
  ...["telemetry", "span", "pagination", "strategy", "retryPolicy"],
]);

export function describe(d: Distilled, op: Source): Described {
  for (const [key, value] of Object.entries(op.config ?? {}))
    if (value !== undefined && !elsewhere.has(key))
      throw new Undescribed("an operation with " + key);
  const { trait: T, annotations: A } = d;
  const understood = new Set<symbol>([
    ...[T.httpSymbol, T.labelSymbol, T.labelEncodingSymbol, T.headerSymbol, T.headerJsonSymbol],
    ...[T.bodySymbol, T.querySymbol, T.commaDelimitedSymbol, T.deepObjectSymbol],
    ...[T.queryParamsSymbol, T.deepQuerySymbol, T.httpBodySymbol, T.stringEncodedSymbol],
    ...[T.formDataFileSymbol, T.keyDictionarySymbol, T.unionCasesSymbol, T.idempotencyTokenSymbol],
    ...[A.rawResponseRootSymbol, d.sensitive.sensitiveValueSymbol, d.http.binaryBodySymbol],
    ...[d.rest.rawResponseSymbol, d.rest.binaryResponseSymbol],
  ]);
  /** A trait this file was never taught must stop it, not vanish. */
  function guard(annotations: object | undefined) {
    for (const key of Object.getOwnPropertySymbols(annotations ?? {}))
      if (!understood.has(key) && key.description?.startsWith("@distilled.cloud/"))
        throw new Undescribed("the trait " + key.description);
  }
  const types: Type[] = [];
  const seen = new Map<Role, Map<AST.AST, number>>();
  const dictionaries: object[] = [];
  const known = new Map<object, number>();

  function dictionary(names: Names) {
    let at = known.get(names);
    if (at === undefined) {
      const wires = Object.values(names).flat();
      if (new Set(wires).size < wires.length)
        throw new Undescribed("two names for one key of the API's");
      at = dictionaries.length;
      known.set(names, at);
      dictionaries.push({
        entries: Object.entries(names).map(([key, wire]) => ({
          key,
          wire: typeof wire === "string" ? [wire] : wire,
        })),
      });
    }
    return at;
  }

  function type(ast: AST.AST, role: Role = "value"): number {
    const memo = seen.get(role) ?? new Map<AST.AST, number>();
    seen.set(role, memo);
    const found = memo.get(ast);
    if (found !== undefined) return found;
    const at = types.length;
    memo.set(ast, at);
    types.push({ kind: "" });
    const node = A.resolveNode(ast) as any;
    guard(ast.annotations);
    guard(node.annotations);
    const names = A.getAnn(ast, T.keyDictionarySymbol) as Names | undefined;
    const cases = A.getAnn(ast, T.unionCasesSymbol) as any;
    if (cases?.dictionaries)
      throw new Undescribed("a union whose alternatives have their own names");
    types[at] = {
      ...shape(node, role),
      ...(identifier(ast) ?? identifier(node) ?? {}),
      nullable: nullable(ast),
      ...(d.sensitive.isSensitive(ast) ? { sensitive: true } : {}),
      bare: A.getAnn(ast, A.rawResponseRootSymbol) !== undefined,
      bytes: A.getAnn(ast, d.rest.binaryResponseSymbol) !== undefined,
      ...(names ? { dictionary: dictionary(names) } : {}),
      ...((ast as any).decodingDefault ? { default: (ast as any).decodingDefault.value } : {}),
      ...(cases
        ? {
            cases: {
              keys: cases.cases,
              ...(cases.discriminator
                ? { tag: cases.discriminator.key, tags: cases.discriminator.values }
                : {}),
            },
          }
        : {}),
    };
    return at;
  }

  function shape(node: any, role: Role): Type {
    switch (node._tag) {
      case "String":
      case "TemplateLiteral":
        return { kind: "Text" };
      case "Number":
        return { kind: "Number" };
      case "Boolean":
        return { kind: "Boolean" };
      case "Null":
        return { kind: "Null" };
      case "Unknown":
      case "Any":
        return { kind: "Unknown" };
      case "Literal":
        return { kind: "Other", one_of: [node.literal] };
      case "Union":
        return {
          kind: "Union",
          arms: node.types.filter((t: any) => t._tag !== "Undefined").map((t: AST.AST) => type(t)),
        };
      case "Arrays":
        if (node.elements?.length || node.rest?.length > 1) throw new Undescribed("a tuple");
        return { kind: "List", ...(node.rest?.[0] ? { item: type(node.rest[0]) } : {}) };
      case "Objects": {
        const index = node.indexSignatures?.[0];
        return {
          kind: "Struct",
          members: node.propertySignatures.map((p: AST.PropertySignature) => member(p, role)),
          ...(index ? { item: type(index.type) } : {}),
        };
      }
      case "Declaration":
        // Effect's wrapper for a secret. On the wire it is the value inside.
        if (node.annotations?.representation?.id === "effect/schema/Redacted")
          return shape(A.resolveNode(node.typeParameters[0]), role);
        return { kind: "Other" };
      default:
        throw new Undescribed("a schema node " + node._tag);
    }
  }

  /** The name Distilled gives the type, for the declarations. The engine never reads it. */
  function identifier(ast: any) {
    const id = ast.annotations?.identifier;
    return typeof id === "string" ? { id } : undefined;
  }

  /** `resolveNode` drops the null of `T | null`. Keep that fact. */
  function nullable(ast: any): boolean {
    if (ast._tag === "Suspend") return nullable(ast.thunk());
    if (ast.encoding?.length) return nullable(ast.encoding[0].to);
    if (ast._tag !== "Union") return false;
    const isNull = (t: any) => t._tag === "Null" || (t._tag === "Literal" && t.literal === null);
    const real = ast.types.filter((t: any) => t._tag !== "Undefined" && !isNull(t));
    return real.length === 1 && (ast.types.some(isNull) || nullable(real[0]));
  }

  function member(p: AST.PropertySignature, role: Role): Member {
    guard(p.type.annotations);
    guard((p.type as any).context?.annotations);
    const has = (s: symbol) => d.http.hasPropAnn(p, s);
    const named = (s: symbol) => d.http.nameOf(p, s);
    const of = type(p.type);
    // A query is text whatever its type.
    const stringly = has(T.stringEncodedSymbol) && !has(T.querySymbol);
    if (stringly && types[of]!.kind === "List") throw new Undescribed("a list of values as text");
    const base = {
      key: String(p.name),
      wire: named(T.bodySymbol),
      of,
      optional: (p.type as any).context?.isOptional === true,
      ...(stringly ? { stringly } : {}),
      ...(has(T.idempotencyTokenSymbol)
        ? { token: d.http.getPropAnn(p, T.idempotencyTokenSymbol) === "uuidv7" ? "V7" : "V4" }
        : {}),
    };
    if (role === "output") {
      if (has(T.headerSymbol))
        return {
          ...base,
          at: "Header",
          name: named(T.headerSymbol).toLowerCase(),
          ...(has(T.headerJsonSymbol) ? { style: "Json" } : {}),
        };
      return has(d.rest.rawResponseSymbol) ? { ...base, at: "WholeBody" } : base;
    }
    if (role === "value") return base;
    if (has(T.labelSymbol)) {
      const name = named(T.labelSymbol);
      const preserve = d.http.getPropAnn(p, T.labelEncodingSymbol);
      return {
        ...base,
        at: "Label",
        name,
        ...(http.uri.includes(`{${name}+}`) ? { greedy: true } : {}),
        ...(typeof preserve === "string" ? { preserve } : {}),
      };
    }
    if (has(T.headerSymbol))
      return {
        ...base,
        at: "Header",
        name: named(T.headerSymbol).toLowerCase(),
        ...(has(T.headerJsonSymbol) ? { style: "Json" } : {}),
      };
    if (has(T.querySymbol))
      return {
        ...base,
        at: "Query",
        name: named(T.querySymbol),
        style: has(T.commaDelimitedSymbol)
          ? "Comma"
          : has(T.deepObjectSymbol)
            ? "Brackets"
            : has(T.queryParamsSymbol)
              ? "Spread"
              : "Plain",
      };
    if (has(T.deepQuerySymbol)) return { ...base, at: "DeepQuery", name: named(T.deepQuerySymbol) };
    if (has(T.formDataFileSymbol)) return { ...base, at: "File" };
    if (has(T.httpBodySymbol))
      return {
        ...base,
        at: "WholeBody",
        ...(has(d.http.binaryBodySymbol) ? { binary: true } : {}),
      };
    return base;
  }

  function text(m: string | { includes?: string; matches?: string }) {
    if (typeof m === "string") return { text: m, whole: true };
    if (m.matches !== undefined) throw new Undescribed("an error matched by a pattern");
    return { text: m.includes };
  }

  function error(cls: Class): ErrorClass {
    const fields = Object.keys(cls.fields ?? {}).filter((k) => k !== "_tag");
    const body = cls.fields?.body?.ast;
    if (T.getErrorMatchers(cls)?.some((m) => Object.keys(m.body ?? {}).some((at) => /~/.test(at))))
      throw new Undescribed("an error matched by a key that needs an escape");
    const made: unknown = (cls as any).prototype;
    const retry = d.category.isThrottling(made)
      ? "Throttling"
      : d.category.isTransientError(made)
        ? "Transient"
        : "Never";
    return {
      tag: cls.identifier ?? cls.name,
      retry,
      matchers: (T.getErrorMatchers(cls) ?? []).map((m) => ({
        ...(m.code === undefined ? {} : { code: m.code }),
        ...(m.status === undefined ? {} : { status: m.status }),
        ...(m.message === undefined ? {} : { message: text(m.message) }),
        body: Object.entries(m.body ?? {}).map(([at, want]) =>
          typeof want === "string" || (want !== null && typeof want === "object")
            ? { at, text: text(want) }
            : { at, value: want },
        ),
        headers: Object.entries(m.headers ?? {}).map(([at, want]) => ({ at, text: text(want) })),
      })),
      statuses: Object.entries(d.errors.HTTP_STATUS_MAP)
        .filter(([, c]) => c === (cls as unknown))
        .map(([status]) => Number(status)),
      fields,
      ...(body ? { body: type(body) } : {}),
    };
  }

  const http = A.getAnn(op.input, T.httpSymbol) as import("@distilled.cloud/core/trait").HttpTrait;
  if (!http) throw new Undescribed("an operation without an HTTP route");
  if (http.contentType === "multipart") throw new Undescribed("a multipart upload");
  const tuning = op.config?.retryPolicy as import("@distilled.cloud/core/retry").RetryOverride;
  if (tuning?.throttlingBaseMs !== undefined)
    throw new Undescribed("an operation with its own wait for throttling");
  const input = type(op.input, "input");
  const output = type(op.output, "output");
  if (dictionaries.length && types.some((t) => t.cases))
    throw new Undescribed("alternatives told apart by keys that have other names");
  return {
    name: op.name ?? "",
    http: {
      method: http.method,
      uri: http.uri,
      content_type: http.contentType,
      body_media_type: http.bodyMediaType,
      accept: http.accept,
      server: http.server,
    },
    input,
    output,
    errors: op.errors.map((e) => error(e as Class)),
    types,
    dictionaries,
    ...(tuning
      ? {
          retries: {
            max: tuning.maxAttempts === undefined ? undefined : tuning.maxAttempts - 1,
            base_ms: tuning.baseMs,
            cap_ms: tuning.capMs,
            factor: tuning.factor,
            long_poll: tuning.longPoll,
          },
        }
      : {}),
  };
}
