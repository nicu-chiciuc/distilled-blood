// Operations from all of Distilled's REST SDKs, run by the engine as they are: data.
//
//   node --conditions=bun tests/sdk/operations.ts
//
// A typed SDK shows the engine only what its own API needs. The operations here have, between
// them, everything the others need too. tests/sdk/choose.ts chose them.
//
// Both sides get the same address and key, because what an SDK writes by hand isn't part of
// an operation.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkout } from "../../src/distilled.ts";
import { describer, live } from "../../src/operations.ts";
import { compare, program } from "./compare.ts";

const chosen = readFileSync(join(import.meta.dirname, "operations.txt"), "utf8")
  .split("\n")
  .filter(Boolean);
const files = [...new Set(chosen.map((line) => line.split(" ")[0]!))];
const sdks = [...new Set(files.map((file) => file.split("/")[0]!))];
const operations = (await live(sdks, files)).filter((o) => chosen.includes(`${o.file} ${o.name}`));

const binary = program(
  "typed_operations",
  undefined,
  "typed_operations.FromEnv",
  `service Credentials { fn base() -> str; }

layer FromEnv: Credentials needs { std.sys.Env } { fn base() -> str { std.sys.Env.var("BASE") ?? "" } }

layer Plain: distilled.Provider needs { Credentials } {
    fn base_url(_target: distilled.Target) -> str { Credentials.base() }
    fn headers() -> Vec<distilled.Header> { [distilled.Header { name: "Authorization", value: "Bearer key" }] }
    fn classify(failure: distilled.Failure) -> Option<std.json.Value> {
        if failure.status != 417 { return .None }
        let own = distilled.Object.new()
        own.set("own", distilled.string(failure.message.clone()))
        .Some(own.done())
    }
}

fn run(job: Job) -> Line needs { Credentials, distilled.Calls } {
    let op = match (try std.json.decode<distilled.Operation>(job.name)) {
        .Ok(op) => move op,
        .Err(e) => return failed(.Refused { reason: "the operation: \${e.expected} at \${e.field ?? "?"}" }),
    }
    let input = std.json.Value.parse(job.input) ?? .Null
    provide { Plain } {
        try {
            let reply = distilled.run(op, input)?
            let out = distilled.Object.new()
            out.set("value", reply.value.clone())
            let secrets: Vec<std.json.Value> = []
            for s in reply.secrets { secrets.push(distilled.string(s.clone())) }
            out.set("secrets", distilled.array(move secrets))
            Line { output: .Some(std.json.encode(out.done())) }
        } catch {
            distilled.CallError.Failure(f) => {
                let declared = f.cause is .Declared { .. } || f.cause is .Status { .. } || f.cause == .Provider
                let line = failed(.Failure(f.clone()))
                if declared { line.error = .Some(std.json.encode(f.fields)) }
                line
            },
            e => failed(e),
        }
    }
}
`,
);

const core = join(checkout(["core"]), "packages/core/src");
const API = await import(join(core, "api.ts"));
const { makeRetryService } = await import(join(core, "retry.ts"));
const { restProtocol } = await import(join(core, "protocol-rest.ts"));
const { responseStatusOf } = await import(join(core, "response-status.ts"));
const state = Symbol.for("@distilled.cloud/core/api/OperationState");
class Address extends Context.Service<Address, Effect.Effect<string>>()("tests/Address") {}
const failure = (tag: string) => (info: any) =>
  Object.assign(Error(info.message), info, { _tag: tag });
const protocol = restProtocol({
  credentials: Address,
  baseUrl: (base: string) => base,
  headers: () => ({ Authorization: "Bearer key" }),
  unknownError: failure("Unknown"),
  // Some SDKs know a failure by more than its operation declares.
  classifyError: (info: any) =>
    info.status === 417 ? failure("Own")({ ...info, own: info.message }) : undefined,
  parseError: failure("ParseError"),
});
const retry = makeRetryService("tests/Retry");

/** Without what the server adds by itself. */
const sorted = (headers: string[] = []) =>
  headers.filter((line) => !/^(date|connection|keep-alive|transfer-encoding):/.test(line)).sort();

/** Where the secrets are, as Blood names the places. */
function secrets(value: unknown, at = ""): string[] {
  if (Redacted.isRedacted(value)) return [at];
  if (value === null || typeof value !== "object") return [];
  const step = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");
  return Object.entries(value).flatMap(([key, v]) => secrets(v, `${at}/${step(key)}`));
}

// Which headers a redirect may carry to another origin. No operation has all of them.
const S = await import(join(core, "schema-lite.ts"));
const T = await import(join(core, "trait.ts"));
const errors = await import(join(core, "errors.ts"));
const { CROSS_ORIGIN_HEADERS } = await import(join(core, "send.ts"));
// An HTTP client writes these two itself.
const own = ["content-length", "accept-encoding"];
const headers = [...CROSS_ORIGIN_HEADERS, "authorization", "x-api-key", "cookie"].filter(
  (h) => !own.includes(h),
);
const everyHeader = (method: string) =>
  API.make(() => ({
    input: S.Struct(
      Object.fromEntries(headers.map((h) => [h, S.optional(S.String).pipe(T.Header(h))])),
    ).pipe(T.Http({ method, uri: "/headers" })),
    output: S.Struct({}),
    protocol,
  }));
// One that tries for so long that the wait stops growing.
const patient = API.make(() => ({
  input: S.Struct({}).pipe(T.Http({ method: "GET", uri: "/patient" })),
  output: S.Struct({}),
  errors: [errors.TooManyRequests],
  retryPolicy: { maxAttempts: 12 },
  protocol,
}));
// Whether an empty body is sent depends on the method.
const unsaid = (method: string) =>
  API.make(() => ({
    input: S.Struct({ note: S.optional(S.String) }).pipe(T.Http({ method, uri: "/unsaid" })),
    output: S.Struct({}),
    protocol,
  }));
// What no SDK has yet. Alternatives: a list with names of its own, and one with a default. And
// an answer with JSON in a header.
const words = S.Struct({ twoWords: S.String.pipe(T.Body("two_words")) });
const list = S.Array(words);
const filled = S.Struct({ kind: S.String.pipe(S.withDecodingDefaultKey("plain")) });
const alternatives = {
  text: S.Union([S.String, list]),
  thing: S.Union([filled, S.Struct({ other: S.String })]),
};
const either = API.make(() => ({
  input: S.Struct(alternatives).pipe(T.Http({ method: "POST", uri: "/either" })),
  output: S.Struct({
    ...alternatives,
    note: S.optional(words).pipe(T.Header("x-note", { json: true })),
  }),
  protocol,
}));
const describes = await describer(checkout(["core"]));
const made = {
  getHeaders: everyHeader("GET"),
  postHeaders: everyHeader("POST"),
  getNothing: unsaid("GET"),
  headNothing: unsaid("HEAD"),
  patient,
  either,
};
for (const [name, call] of Object.entries(made))
  operations.push({ file: "tests", name, call, describe: () => describes(name, call) });

const { differences, compared } = await compare(
  operations.map(({ file, name, call, describe }) => {
    const op = describe();
    const config = call[state].configFn();
    const neutral = API.make(() => ({ ...config, protocol, retry }));
    return { name: JSON.stringify(op), title: `${file} ${name}`, op, call: neutral };
  }),
  {
    binary,
    raw: true,
    env: (base) => ({ BASE: base }),
    credentials: Layer.effect(
      Address,
      Effect.sync(() => Effect.succeed(process.env.BASE!)),
    ),
    results(op, distilled, { output, error, failure }) {
      if (distilled._tag === "Success") {
        const blood = output ? JSON.parse(output) : { error, failure };
        blood.secrets?.sort();
        const found = secrets(distilled.success).sort();
        return [{ value: distilled.success, secrets: found }, blood];
      }
      const { _tag, member, message, code, body, retryAfter, headers, ...fields } =
        distilled.failure;
      const status = responseStatusOf(distilled.failure);
      if (/ParseError$/.test(_tag)) {
        const { mismatch, body: read, message: said } = failure ?? {};
        // The words for an answer of the wrong shape are each side's own.
        const why = typeof distilled.failure.cause === "string";
        return [
          { mismatch: true, status, body, message: why && distilled.failure.cause },
          { mismatch, status: failure?.status, body: read, message: why && said },
        ];
      }
      if (_tag === "InvalidInput") return [{ member, message }, failure ?? { output }];
      if (_tag === "HttpClientError")
        return ["unsent", failure?.unsent || failure?.refused ? "unsent" : { output, failure }];
      const blood = { ...(error ? JSON.parse(error) : {}), ...failure };
      blood.headers = sorted(blood.headers);
      const declared = op.errors.some((e) => e.tag === _tag);
      // A declared error keeps only the members its class names.
      if (declared && body === undefined) delete blood.body;
      if (declared && headers === undefined) blood.headers = [];
      if (declared && code === undefined) delete blood.code;
      if (declared && retryAfter === undefined) delete blood.retryAfter;
      const tag = declared || _tag === "InternalServerError" ? _tag : "";
      // Distilled gives a declared error the code 0 when the server gave none.
      const own = declared && code === 0 ? undefined : code;
      if (declared && blood.code === 0) delete blood.code;
      const got = sorted(Object.entries(headers ?? {}).map(([name, v]) => `${name}: ${v}`));
      return [
        { ...fields, status, tag, message, code: own, body, retryAfter, headers: got },
        blood,
      ];
    },
  },
);
for (const line of differences.slice(0, Number(process.env.SHOW ?? 40))) console.log(line);
console.log(`\n${differences.length} of ${compared} calls differ from Distilled.`);
process.exit(differences.length || !compared ? 1 : 0);
