// Every function of an SDK against the same function in Distilled.
//
//   node --conditions=bun tests/sdk/run.ts [sdk]
//
// It runs on Node because Bun's fetch quietly sends a request again when a connection
// breaks, and that would count as Distilled's.
//
// The typed SDK is the whole of Blood's side, its credentials and address included.
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Described } from "../../src/describe.ts";
import { emit } from "../../src/emit.ts";
import { operations } from "../../src/operations.ts";
import { again, compare, program, uuid } from "./compare.ts";
import { few } from "./few.ts";
import { checkNumbers } from "./numbers.ts";
import { cases, declared } from "./samples.ts";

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
const written = again ? few(all, (f) => f.operation.describe()) : all;
const credentials = await import(join(repo, "sdks", sdk, "test.ts"));
const binary = program(
  // Each SDK has its own program, so that Blood compiles only what changed.
  "typed_" + namespace + (again ? "_few" : ""),
  namespace,
  credentials.given?.blood ?? namespace + ".FromEnv",
  `fn run(job: Job) -> Line needs { ${namespace}.Credentials, distilled.Calls } {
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

const sdkModule = await import(join(root, "packages", sdk, "src/index.ts"));
const { responseStatusOf } = await import(join(root, "packages/core/src/response-status.ts"));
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
  // tests/sdk/operations.ts compares these.
  delete blood.failure?.headers;
  // An error nothing declares has its code as text in Distilled, and as it was sent in Blood.
  if (code === String(blood.failure?.code)) blood.failure.code = code;
  return { failure: { status, tag, message, code, body, retryAfter } };
}

const { differences, compared, environment } = await compare(
  written.map(({ name, operation }) => ({ name, op: operation.declare(), call: operation.call })),
  {
    binary,
    env: credentials.env,
    credentials: sdkModule.CredentialsFromEnv,
    results: (op, distilled, { output, error, failure }) => {
      const blood = output
        ? { output: declared(op, op.output, JSON.parse(output)) }
        : error
          ? { error: JSON.parse(error) }
          : { failure };
      return [shaped(distilled, blood, op), blood];
    },
  },
);
let requests = compared;

/** The first request each SDK makes with these credentials, or why it makes none. */
async function shown(what: string, env: Record<string, string | undefined>, given = false) {
  const { operation, name } = written[0]!;
  const op = operation.describe();
  const least = cases(op, false)[1]!;
  const line = JSON.stringify({ name, input: JSON.stringify(least.given) }) + "\n";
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
  const unsent = "nowhere to send it";
  const refused = failure?.refused?.replace(/.* is not an address$/, unsent);
  const blood = shown ?? refused ?? lines[0];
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
    Effect.result(Effect.provide(operation.call(least.wrapped), layers)) as any,
  );
  const { _tag, message } = result.failure;
  distilled ??= _tag === "HttpClientError" ? unsent : (message as string);
  requests++;
  const order = (text: string) => text.replace(uuid, "<uuid>").split("\n").sort().join("\n");
  if (order(distilled) !== order(String(blood)))
    differences.push(
      `✗ ${what}\n    Distilled ${distilled}\n    Blood     ${JSON.stringify(blood)}`,
    );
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
console.log(`\n${differences.length} of ${requests} calls differ from Distilled.`);
console.log(`${numbers.wrong.length} of ${numbers.checked} numbers differ from the API's spec.`);
process.exit(differences.length || numbers.wrong.length || !requests ? 1 : 0);
