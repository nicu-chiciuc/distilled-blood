// Distilled's `restProtocol`, run by the Blood engine.
//
// Distilled lets any SDK plug in a `Protocol`: `encode` makes a request and `decode`
// reads a response. This is that interface with Blood behind it, so Distilled's tests
// run unchanged. It moves values between the two languages and builds the JavaScript
// error objects the tests look at. It must never do the engine's work.
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import { expect } from "vitest";
import { appendFileSync } from "node:fs";
import * as annotations from "distilled:annotations";
import * as API from "distilled:api";
import * as category from "distilled:category";
import * as errors from "distilled:errors";
import * as http from "distilled:protocol-http";
import * as rest from "distilled:protocol-rest";
import { withResponseStatus } from "distilled:response-status";
import * as Retry from "distilled:retry";
import * as RetryState from "distilled:retry-state";
import * as Send from "distilled:send";
import * as Validation from "distilled:response-validation";
import * as S from "distilled:schema";
import * as sensitive from "distilled:sensitive";
import * as trait from "distilled:trait";
import { describe, Undescribed, type Described } from "../../src/describe.ts";
import { engine, type Hooks, refused } from "./blood.ts";

export * from "distilled:protocol-rest";

const distilled = { annotations, category, errors, http, rest, sensitive, trait } as any;
const described = new WeakMap<object, Described>();

function operation(config: any, input: any, output: any, classes: readonly unknown[]) {
  let op = described.get(config);
  if (!op) {
    const name = config.operationName;
    // The engine has no paging. Pages counted by the caller's input still work, since each is
    // a call of its own. A link to the next page has to come out of the engine.
    if (config.pagination?.mode === "link") throw missing("paging by the Link header");
    try {
      op = describe(distilled, { name, input, output, errors: classes, config });
    } catch (error) {
      throw error instanceof Undescribed ? missing(error.message) : error;
    }
    described.set(config, op);
  }
  return op;
}

/** JSON has no secrets, bytes or streams. The engine gets a secret's value, and refuses the rest. */
function plain(value: unknown): unknown {
  if (Redacted.isRedacted(value)) return plain(Redacted.value(value));
  if (Array.isArray(value)) return value.map(plain);
  if (value !== null && typeof value === "object") {
    if (http.isOpaqueValue(value)) throw missing("sending bytes, files, dates or streams");
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

function conceal(value: any, secrets: readonly string[]) {
  let root = value;
  for (const pointer of secrets) {
    const path = pointer
      .split("/")
      .slice(1)
      .map((k) => k.replaceAll("~1", "/").replaceAll("~0", "~"));
    const last = path.pop();
    if (last === undefined) root = Redacted.make(root);
    else {
      const parent = path.reduce((at, key) => at[key], root);
      parent[last] = Redacted.make(parent[last]);
    }
  }
  return root;
}

/** Tell the runner what this test did: it called the engine, or needs something Blood lacks. */
function note(what: { missing?: string }) {
  const test = expect.getState().currentTestName;
  if (test) appendFileSync(process.env.NOTES!, JSON.stringify({ test, ...what }) + "\n");
}

function missing(what: string) {
  note({ missing: what });
  return new Undescribed(what);
}

/** Blood writes a place in a list as text. JavaScript has it as a number. */
const step = (key: string) => (/^\d+$/.test(key) ? Number(key) : key);

/** Distilled can be told to check an answer against its type. A Blood SDK's types always do. */
const unchecked = Effect.map(Validation.ResponseValidation, (mode) => {
  if (mode !== "lenient") throw missing("checking an answer apart from reading it into its type");
});

/** One request and its response, with no redirect followed. */
const once = (context: any, client: any, request: any) =>
  Effect.provideService(Send.execute(client, request), FetchHttpClient.RequestInit, {
    ...Context.getOrUndefined(context, FetchHttpClient.RequestInit),
    redirect: "manual",
  });

/** A response can be read without knowing what was asked. */
const noInput = S.Struct({}).pipe(trait.Http({ method: "GET", uri: "/" }));

export const restProtocolMethods = (options: any): any => {
  /** What the SDK wrote by hand, kept on this side. */
  function hooks(creds?: unknown) {
    const kept: { refusal?: Effect.Effect<never, any>; own?: unknown; unsent?: unknown } = {};
    const info = (f: any) => ({
      status: f.status,
      code: f.code,
      message: f.message,
      body: f.body,
      headers: f.headers,
    });
    const all: Hooks = {
      // Something thrown is a defect. An SDK refuses a route by returning a failure.
      refused: (error) => (kept.refusal ??= Effect.die(error)),
      base_url: (target) => {
        const url = options.baseUrl(creds, target);
        if (typeof url === "string") return url;
        kept.refusal = url;
        throw Error("refused");
      },
      headers: () => options.headers(creds),
      envelope: (body) => (options.errorEnvelope ? (options.errorEnvelope(body) ?? {}) : "default"),
      classify: (f) => {
        kept.own = options.classifyError?.(info(f));
        return kept.own === undefined ? null : {};
      },
      error_fields_at: () => options.errorFieldsAt,
      received: (body) => (options.transformResponse ? options.transformResponse(body) : body),
      member_header: ({ name, value }) => options.mapMemberHeader?.(name, value) ?? value,
      unknown_key: (key) => options.unknownKeyToWire?.(key) ?? key,
      empty_json_body: () => options.emptyJsonBody === true,
      // Distilled compares a date with the system's clock, not with Effect's.
      now: () => Date.now(),
      random: () => Math.random(),
    };
    return { all, kept, info };
  }

  const credentials = Context.isKey(options.credentials)
    ? Effect.flatten(options.credentials as any)
    : options.credentials;

  /** What the engine answered, as the value or the error object Distilled would make. */
  function outcome(r: any, { kept, info }: ReturnType<typeof hooks>, classes: readonly any[]) {
    if (r.refused) return kept.refusal!;
    if (r.unsent) return Effect.fail(kept.unsent);
    if (r.invalid)
      return Effect.fail(new http.InvalidInput({ member: r.invalid, message: r.message }));
    if (!r.failure) return Effect.succeed(conceal(r.value, r.secrets));
    return Effect.fail(withResponseStatus(failed(r.failure), r.failure.status));

    function failed(f: any): any {
      const waits = f.retry_after_ms !== undefined;
      const retryAfter = waits ? Duration.millis(f.retry_after_ms) : undefined;
      const base: any = { message: f.message, body: f.body, headers: f.headers };
      switch (f.cause) {
        case "Provider":
          return kept.own;
        case "Declared":
          return new classes[f.class]({
            ...f.fields,
            code: f.code ?? 0,
            ...base,
            ...(waits ? { retryAfter } : {}),
          });
        case "Status":
          return new classes[f.class]({ ...base, retryAfter });
        case "Server":
          return new errors.InternalServerError({ ...base, retryAfter });
        case "Mismatch": {
          const m = f.mismatch;
          const cause = m
            ? new Validation.SchemaMismatch(m.path.map(step), m.expected, m.found)
            : f.message;
          return options.parseError({ body: f.body, cause });
        }
        default:
          return options.unknownError(info(f));
      }
    }
  }

  const toRequest = (r: any) => {
    const request = http.makeRequest(r.method, r.url, r.headers);
    if (r.body === undefined) return request;
    const bytes = new TextEncoder().encode(r.body);
    return HttpClientRequest.setBody(request, HttpBody.uint8Array(bytes, r.media_type));
  };
  const toResponse = (response: any) =>
    Effect.map(response.text as Effect.Effect<string>, (text) => ({
      status: response.status,
      headers: Object.entries(response.headers).map(([name, value]) => ({ name, value })),
      text: text ?? "",
    }));
  const readable = (op: Described) => {
    if (op.types.some((t) => t.bytes)) throw missing("reading a download");
    return op;
  };

  return {
    encode: ({ input, inputAst, config }: any) =>
      Effect.flatMap(credentials as Effect.Effect<any>, (creds) =>
        Effect.gen(function* () {
          note({});
          const mine = hooks(creds);
          const classes = [...(config.errors ?? []), ...(config.serviceErrors ?? [])];
          const op = operation(config, inputAst, config.output.ast, classes);
          const r = yield* engine({ operation: op, input: plain(input ?? {}) }, mine.all);
          return r.method ? toRequest(r) : yield* outcome(r, mine, classes);
        }),
      ),
    decode: ({ response, outputAst, errors: classes, config }: any) =>
      Effect.gen(function* () {
        note({});
        const op = readable(operation(config, (config.input ?? noInput).ast, outputAst, classes));
        yield* unchecked;
        const mine = hooks();
        const job = { operation: op, response: yield* toResponse(response) };
        return yield* outcome(yield* engine(job, mine.all), mine, classes);
      }),
    call: (op: any, input: any) =>
      Effect.flatMap(credentials as Effect.Effect<any>, (creds) =>
        Effect.withFiber((fiber: any) =>
          Effect.gen(function* () {
            note({});
            const context = fiber.context;
            const client = Context.get(context, HttpClient.HttpClient) as any;
            const mine = hooks(creds);
            const operationData = readable(
              operation(op.config, op.inputAst, op.outputAst, op.errors),
            );
            yield* unchecked;
            const policy = yield* policyOf(op.config);
            let url = "";
            const all: Hooks = {
              ...mine.all,
              send: (r) => {
                url = r.url;
                return Effect.catch(
                  Effect.flatMap(once(context, client, toRequest(r)), toResponse),
                  (error) => ((mine.kept.unsent = error), Effect.succeed(refused)),
                );
              },
              sleep: (ms) => Effect.sleep(ms),
              retries: () => policy.retries,
              hint_cap_ms: () => Retry.resolveServerRetryHintCapMs(),
              // The test's budget reads the successes Distilled counts per host.
              earn: ({ host }) => {
                RetryState.recordRequest("https://" + host);
                RetryState.recordResponse(200, {});
              },
              withdraw: ({ host, throttled }) => policy.budget?.withdraw(host, throttled),
              refund: ({ host, cost }) => policy.budget?.refund(host, cost),
              // A caller's policy decides for itself. Without one the engine decides.
              retry: (error) =>
                policy.while &&
                Effect.match(outcome(error, mine, op.errors), {
                  onFailure: policy.while,
                  onSuccess: () => false,
                }),
            };
            const job = { operation: operationData, input: plain(input ?? {}), call: true };
            const r = yield* engine(job, all);
            // Distilled retries around a protocol. The engine has already done that, so this
            // call is marked as one that can't be sent again.
            RetryState.recordRequest(url, true);
            return yield* outcome(r, mine, op.errors);
          }),
        ),
      ),
    stream: (op: any) => API.cannotStream(op),
  };
};

/** The caller's retry policy, as the engine's numbers and the caller's own predicate. */
type Budget = import("@distilled.cloud/core/retry").Budget;
const policyOf = (config: any) =>
  Effect.gen(function* () {
    const never = { retries: { max: 0 }, while: () => false, budget: undefined };
    if (!config.retry) return never;
    const given: any = yield* Effect.serviceOption(config.retry);
    if (given._tag === "None") return { retries: null, budget: Retry.defaultBudget };
    let policy: any = given.value;
    if (typeof policy === "function") policy = policy(yield* Ref.make<unknown>(undefined));
    if (!policy.while) return never;
    if (policy.schedule) throw missing("a retry schedule written in Effect");
    const b = policy.backoff ?? { baseMs: 0, factor: 1, capMs: 0 };
    const retries = {
      max: b.maxRetries ?? null,
      base_ms: b.baseMs,
      throttling_base_ms: b.throttlingBaseMs ?? null,
      factor: b.factor,
      cap_ms: b.capMs,
      full_jitter: b.fullJitter === true,
      jitter_ms: b.jitterMs ?? 0,
      server_hint: b.serverHint === true,
      budgeted: b.budget !== undefined,
      long_poll: b.longPoll === true,
    };
    const budget: Budget | undefined = b.budget;
    return { retries, while: policy.while as (error: unknown) => boolean, budget };
  });

export const restProtocol = (options: any) => restProtocolMethods(options);
