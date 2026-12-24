// Every function of an SDK against the same function in Distilled.
//
//   node --conditions=bun tests/sdk/run.ts [sdk]
//
// It runs on Node because Bun's fetch quietly sends a request again when a connection
// breaks, and that would count as Distilled's.
//
// Both SDKs are whole programs that call one local server, each with its own HTTP client.
// The inputs and the server's answers are made from the operation's schemas. What arrives at
// the server, how long each SDK waits between attempts and what its caller gets have to be
// the same. Distilled's side is the expected result: none is written here.
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { blood } from "../../src/blood.ts";
import type { Described } from "../../src/describe.ts";
import { built } from "../../src/distilled.ts";
import { emit } from "../../src/emit.ts";
import { operations } from "../../src/operations.ts";
import { few } from "./few.ts";
import { checkNumbers } from "./numbers.ts";
import { type Case, cases, declared, now, wrapped } from "./samples.ts";
import { type Arrived, serve } from "./server.ts";

const repo = resolve(import.meta.dirname, "../..");
const sdk = process.argv[2];
if (!sdk) {
  // Every SDK, each in a process of its own.
  const failed = readdirSync(join(repo, "sdks")).filter((name) => {
    console.log("\n" + name);
    return spawnSync(process.execPath, [...process.execArgv, import.meta.filename, name], {
      stdio: "inherit",
    }).status;
  });
  process.exit(failed.length ? 1 : 0);
}
const namespace = sdk.replaceAll("-", "_");
const { root, operations: published } = await operations(sdk);
const emitted = emit(sdk, published);
const refused = emitted.flatMap((e) => e.refused);
const all = emitted.flatMap((e) =>
  e.written.map((w) => ({
    ...w,
    // Unique across services: the test program picks a function by it.
    name: `${w.operation.service}.${w.operation.name}`,
    path: `${e.namespace}.${w.function}`,
    input: `${e.namespace}.${w.input}`,
  })),
);
// tests/faults runs this once for every fault, and starts with a few operations.
const written = process.env.AGAIN === "few" ? few(all, (f) => f.operation.describe()) : all;
const credentials = await import(join(repo, "sdks", sdk, "test.ts"));

// A Blood program with one line per typed function. It is written fresh each time. Each SDK
// has its own, so that Blood compiles only what changed.
const typed = "typed_" + namespace + (process.env.AGAIN === "few" ? "_few" : "");
const program = join(import.meta.dirname, "programs", typed);
mkdirSync(program, { recursive: true });
writeFileSync(
  join(program, "package.blood"),
  `Package {
    name: "${typed}"
    entry: "${typed}.main"
    deps: [
        Dep { name: "distilled" }, Dep { name: "distilled.web", caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }, Dep { name: "${namespace}" },
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
    ]
}
`,
);
writeFileSync(
  join(program, "main.blood"),
  readFileSync(join(import.meta.dirname, "main.blood"), "utf8")
    .replace("namespace typed", () => "namespace " + typed)
    .replace("SDK.", () => namespace + ".")
    .replaceAll("NAMESPACE", () => namespace)
    .replace("GIVEN", () => credentials.given?.blood ?? namespace + ".FromEnv"),
);
writeFileSync(
  join(program, "dispatch.blood"),
  `// Written by tests/sdk/run.ts.
namespace ${typed}

fn run(job: Job) -> Line needs { ${namespace}.Credentials, distilled.Calls } {
    match job.name {
${written.map((f, i) => `        "${f.name}" => run_${i}(job.input),`).join("\n")}
        _ => failed(.Refused { reason: "no such operation" }),
    }
}
${written
  .map(
    (f, i) => `
fn run_${i}(input: str) -> Line needs { ${namespace}.Credentials, distilled.Calls } {
    let given = match (try std.json.decode<${f.input}>(input)) {
        .Ok(v) => move v,
        .Err(e) => return failed(.Refused { reason: "the test's input: \${e.expected} at \${e.field ?? "?"}" }),
    }
    try { Line { output: .Some(std.json.encode(${f.path}(given)?)) } } catch {
        distilled.CallError.Refused { reason } => failed(.Refused { reason: move reason }),
        distilled.CallError.InvalidInput { member, message } => failed(.InvalidInput { member: move member, message: move message }),
        distilled.CallError.Unsent(u) => failed(.Unsent(move u)),
        distilled.CallError.Failure(f) => failed(.Failure(move f)),
        e => Line { error: .Some(std.json.encode(e)) },
    }
}`,
  )
  .join("\n")}
`,
);
const binary = join(built, typed);
execFileSync(blood, ["build", typed + ".main", "-o", binary], { cwd: repo, stdio: "inherit" });

const server = await serve();

/** What a call did, in one form for both SDKs. */
interface Outcome {
  requests: Arrived[];
  waits: number[];
  result: unknown;
}

const environment: Record<string, string> = credentials.env(server.base);
Object.assign(process.env, environment);
const child = spawn(binary, [], {
  env: environment,
  stdio: ["pipe", "pipe", "inherit"],
});
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const put = (job: object) => child.stdin.write(JSON.stringify(job) + "\n");
async function native(name: string, { given, script, close }: Case): Promise<Outcome> {
  const requests = server.expect(script, close!);
  const waits: number[] = [];
  put({ name, input: JSON.stringify(given) });
  for (;;) {
    const { value, done } = await lines.next();
    if (done) throw Error("The Blood program stopped in " + name);
    const line = JSON.parse(value);
    if (typeof line.waited === "number") waits.push(line.waited);
    else {
      const result = line.output
        ? { output: JSON.parse(line.output) }
        : line.error
          ? { error: JSON.parse(line.error) }
          : { failure: line.failure };
      return { requests, waits, result };
    }
  }
}

const sdkModule = await import(join(root, "packages", sdk, "src/index.ts"));
const { defaultBudget } = await import(join(root, "packages/core/src/retry.ts"));
const { ResponseValidation } = await import(join(root, "packages/core/src/response-validation.ts"));
const { responseStatusOf } = await import(join(root, "packages/core/src/response-status.ts"));
async function reference(
  call: any,
  given: unknown,
  { script, close }: Case,
  check: "lenient" | "additionalProperties" = "lenient",
) {
  const requests = server.expect(script, close!);
  const waits: number[] = [];
  // Every wait passes at once, and is kept.
  const clock = {
    ...Effect.runSync(Clock.Clock),
    sleep: (d: Duration.Duration) => Effect.sync(() => void waits.push(Duration.toMillis(d))),
  };
  const layers = Layer.mergeAll(
    FetchHttpClient.layer,
    sdkModule.CredentialsFromEnv,
    Layer.succeed(Clock.Clock, clock),
    Layer.succeed(ResponseValidation, check),
  );
  const real = { now: Date.now, random: Math.random };
  Object.assign(Date, { now: () => now });
  Object.assign(Math, { random: () => 0.5 });
  try {
    const result: any = await Effect.runPromise(
      Effect.result(Effect.provide(call(given), layers)) as any,
    );
    return { requests, waits, result };
  } finally {
    Object.assign(Date, { now: real.now });
    Object.assign(Math, { random: real.random });
  }
}

/** One form for both: no nulls or absent members, no wrapped secrets, no order. */
function settle(value: any): any {
  if (Redacted.isRedacted(value)) return settle(Redacted.value(value));
  if (Duration.isDuration(value)) return Duration.toMillis(value);
  if (Array.isArray(value)) return value.map(settle);
  if (value === null || typeof value !== "object") return value;
  const kept = Object.entries(value).filter(([, v]) => v !== null && v !== undefined);
  return Object.fromEntries(
    kept.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, settle(v)]),
  );
}
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;
/** Both SDKs make up keys. The first is <uuid 1> on both sides, and so on. */
function sent(requests: Arrived[]) {
  const seen: string[] = [];
  return JSON.parse(
    JSON.stringify(settle(requests)).replace(uuid, (id) => {
      if (!seen.includes(id)) seen.push(id);
      return `<uuid ${seen.indexOf(id) + 1}>`;
    }),
  );
}

/** Distilled's result in the shape the Blood program prints, for the members Blood has. */
function shaped(result: any, blood: any, op: Described): unknown {
  const tags = op.errors.map((e) => e.tag);
  if (result._tag === "Success") return { output: declared(op, op.output, result.success) };
  const error = result.failure;
  const pick = (from: any) =>
    Object.fromEntries(
      Object.keys(from).map((key) => [key, key === "_tag" ? error._tag : error[key]]),
    );
  if (tags.includes(error._tag)) return { error: blood.error ? pick(blood.error) : error };
  if (error._tag === "InvalidInput")
    return { failure: { member: error.member, message: error.message } };
  if (error._tag === "HttpClientError") return { failure: { unsent: blood.failure?.unsent ?? "" } };
  const { code, body, message, retryAfter } = error;
  const status = responseStatusOf(error);
  if (blood.failure?.mismatch && /ParseError$/.test(error._tag))
    return { failure: { ...blood.failure, status } };
  const tag = error._tag === "InternalServerError" ? error._tag : "";
  return { failure: { status, tag, message, code, body, retryAfter } };
}

/** Both texts from a little before the place where they part. */
function apart(distilled: string, blood: string) {
  let at = 0;
  while (distilled[at] === blood[at]) at++;
  const from = Math.max(0, at - 120);
  return [distilled, blood].map((t) => (from ? "…" : "") + t.slice(from, at + 160));
}
const differences: string[] = [];
let compared = 0;
const text = (value: unknown) => JSON.stringify(value) ?? "nothing";
for (const [i, { name, operation }] of written.entries()) {
  const op = operation.declare();
  defaultBudget.reset();
  // Strict turns: the program reads a line only after it has answered the one before.
  put({ fresh: true });
  await lines.next();
  for (const one of cases(op, i === 0)) {
    const got = await native(name, one);
    // A Blood type can't hold a value of another type, so there an answer of the wrong shape
    // is always a failure. Distilled lets it through unless it is told to check.
    const strict = (got.result as any).failure?.mismatch;
    const check = strict ? "additionalProperties" : "lenient";
    const given = wrapped(op, op.input, one.given);
    const expected = await reference(operation.call, given, one, check);
    compared++;
    const pairs: [string, unknown, unknown][] = [
      ["requests", sent(expected.requests), sent(got.requests)],
      ["waits", expected.waits, got.waits],
      ["result", settle(shaped(expected.result, got.result, op)), settle(got.result)],
    ];
    for (const [what, distilled, blood] of pairs)
      if (text(distilled) !== text(blood)) {
        differences.push(
          `✗ ${name}, ${one.what}: ${what}\n    Distilled ${apart(text(distilled), text(blood)).join("\n    Blood     ")}`,
        );
        // tests/faults only asks whether anything differs.
        if (process.env.AGAIN) process.exit(1);
        break;
      }
  }
}
child.stdin.end();
server.close();

/** The first request each SDK makes with these credentials, or why it makes none. */
async function shown(what: string, env: Record<string, string | undefined>, given = false) {
  const { operation, name } = written[0]!;
  const op = operation.describe();
  const least = cases(op, false)[1]!.given;
  const line = JSON.stringify({ name, input: JSON.stringify(least) }) + "\n";
  const out = execFileSync(binary, {
    env: { ...env, SHOWS: given ? "given" : "environment" } as Record<string, string>,
    input: line,
    encoding: "utf8",
  });
  const lines = out
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  const { shown, failure } = lines[0];
  const unsent = "can't be sent";
  const blood = shown ?? failure?.refused ?? (failure?.unsent ? unsent : lines[0]);
  for (const key of Object.keys(environment)) delete process.env[key];
  Object.assign(process.env, env);
  let distilled: string | undefined;
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      // The body and its headers are compared above.
      const own = Object.entries(request.headers).filter(([k]) => !k.startsWith("content-"));
      const headers = own.map(([k, v]) => `\n${k}: ${v}`);
      distilled ??= `${request.method} ${request.url}${headers.join("")}`;
      return HttpClientResponse.fromWeb(request, new Response("{}", { status: 418 }));
    }),
  );
  const layers = Layer.mergeAll(
    Layer.succeed(HttpClient.HttpClient, client),
    given ? credentials.given.distilled(sdkModule) : sdkModule.CredentialsFromEnv,
  );
  const result: any = await Effect.runPromise(
    Effect.result(Effect.provide(operation.call(wrapped(op, op.input, least)), layers)) as any,
  );
  const { _tag, message } = result.failure;
  distilled ??= _tag === "HttpClientError" ? unsent : (message as string);
  compared++;
  const order = (text: string) => text.replace(uuid, "<uuid>").split("\n").sort().join("\n");
  if (order(distilled) !== order(String(blood)))
    differences.push(`✗ ${what}\n    Distilled ${distilled}\n    Blood     ${text(blood)}`);
}
await shown("credentials from the environment", environment);
for (const key of Object.keys(environment)) {
  const { [key]: _, ...rest } = environment;
  await shown("credentials without " + key, rest);
  await shown("credentials with an empty " + key, { ...rest, [key]: "" });
}
if (credentials.given) await shown("credentials from the program", {}, true);
const numbers = await checkNumbers(
  sdk,
  emitted.map((e) => e.api),
);
for (const line of numbers.wrong) console.log("✗ " + line);
for (const line of differences.slice(0, 40)) console.log(line);
for (const { name, why } of refused) console.log(`left out: ${name} (${why})`);
console.log(`\n${differences.length} of ${compared} calls differ from Distilled.`);
console.log(`${numbers.wrong.length} of ${numbers.checked} numbers differ from the API's spec.`);
process.exit(differences.length || numbers.wrong.length || !compared ? 1 : 0);
