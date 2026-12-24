// Every typed function of an SDK against the same function in Distilled.
//
//   bun tests/typed/run.ts [sdk]
//
// Inputs, server answers and failures are made from each operation's own schemas. Both
// SDKs get the same ones, and Distilled's result is the expected result.
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { blood } from "../../src/blood.ts";
import { cache } from "../../src/distilled.ts";
import type { Described } from "../../src/describe.ts";
import { emit } from "../../src/emit.ts";
import { operations } from "../../src/operations.ts";
import { checkNumbers } from "./numbers.ts";
import { type Answer, failures, input, success, type Way, wrapped } from "./samples.ts";

const repo = resolve(import.meta.dirname, "../..");
const sdk = process.argv[2];
if (!sdk) {
  // Every SDK, each in a process of its own.
  const failed = readdirSync(join(repo, "sdks")).filter((name) => {
    console.log("\n" + name);
    return spawnSync(process.execPath, [import.meta.path, name], { stdio: "inherit" }).status;
  });
  process.exit(failed.length ? 1 : 0);
}
const namespace = sdk.replaceAll("-", "_");
const { root, operations: published } = await operations(sdk);
const emitted = emit(sdk, published);
const refused = emitted.flatMap((e) => e.refused);
const written = emitted.flatMap((e) =>
  e.written.map((w) => ({
    ...w,
    // Unique across services: the test program picks a function by it.
    name: `${w.operation.service}.${w.operation.name}`,
    path: `${e.namespace}.${w.function}`,
    input: `${e.namespace}.${w.input}`,
  })),
);
const credentials = await import(join(repo, "sdks", sdk, "test.ts"));

// A Blood program with one line per typed function. It is written fresh each time.
const program = join(import.meta.dirname, "program");
mkdirSync(program, { recursive: true });
writeFileSync(
  join(program, "package.blood"),
  `Package { name: "typed", entry: "typed.main", deps: [ Dep { name: "distilled" }, Dep { name: "${namespace}" } ] }\n`,
);
writeFileSync(
  join(program, "main.blood"),
  readFileSync(join(import.meta.dirname, "main.blood"), "utf8")
    .replace("SDK.", () => namespace + ".")
    .replace("CREDENTIALS", () => credentials.blood),
);
writeFileSync(
  join(program, "dispatch.blood"),
  `// Written by tests/typed/run.ts.
namespace typed

fn run(job: Job) -> Line needs { ${namespace}.Credentials, distilled.Calls } {
    match job.name {
${written.map((f, i) => `        "${f.name}" => run_${i}(job.input),`).join("\n")}
        _ => Line { broken: .Some("no such operation") },
    }
}
${written
  .map(
    (f, i) => `
fn run_${i}(input: str) -> Line needs { ${namespace}.Credentials, distilled.Calls } {
    let given = match (try std.json.decode<${f.input}>(input)) {
        .Ok(v) => move v,
        .Err(e) => return Line { broken: .Some("input: \${e.expected} at \${e.field ?? "?"}") },
    }
    try { Line { output: .Some(std.json.encode(${f.path}(given)?)) } } catch {
        distilled.CallError.Refused { reason } => Line { broken: .Some(explain(.Refused { reason: move reason })) },
        distilled.CallError.InvalidInput { member, message } => Line { broken: .Some(explain(.InvalidInput { member: move member, message: move message })) },
        distilled.CallError.Unsent(u) => Line { broken: .Some(explain(.Unsent(move u))) },
        distilled.CallError.Failure(f) => Line { broken: .Some(explain(.Failure(move f))) },
        e => Line { error: .Some(std.json.encode(e)) },
    }
}`,
  )
  .join("\n")}
`,
);
const binary = join(cache, "typed");
execFileSync(blood, ["build", "typed.main", "-o", binary], { cwd: repo, stdio: "inherit" });

const child = spawn(binary, [], { env: {}, stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const put = (line: object) => child.stdin.write(JSON.stringify(line) + "\n");
async function native(name: string, given: unknown, answer: Answer) {
  put({ name, input: JSON.stringify(given) });
  let sent: any;
  for (;;) {
    const { value, done } = await lines.next();
    if (done) throw Error("The Blood program stopped in " + name);
    const line = JSON.parse(value);
    if (!line.sent) return { ...line, sent };
    sent ??= line.sent;
    put({
      ...answer,
      headers: Object.entries(answer.headers).map(([name, value]) => ({ name, value })),
    });
  }
}

const sdkModule = await import(join(root, "packages", sdk, "src/index.ts"));
async function reference(call: any, given: unknown, answer: Answer) {
  let sent: any;
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const body = request.body as any;
      sent ??= {
        method: request.method,
        url: request.url,
        headers: {
          ...request.headers,
          ...(body.contentType ? { "content-type": body.contentType } : {}),
        },
        body: body._tag === "Empty" ? null : new TextDecoder().decode(body.body),
      };
      return HttpClientResponse.fromWeb(request, new Response(answer.text, answer));
    }),
  );
  const layers = Layer.mergeAll(
    Layer.succeed(HttpClient.HttpClient, client),
    credentials.distilled(sdkModule),
  );
  // Retrying is not what is compared here.
  const once = Effect.provideService(call(given), retryOf(call), { while: () => false });
  const result: any = await Effect.runPromise(Effect.result(Effect.provide(once, layers)) as any);
  return result._tag === "Success"
    ? { sent, output: result.success }
    : { sent, error: result.failure };
}
const retryOf = (call: any) =>
  call[Symbol.for("@distilled.cloud/core/api/OperationState")].configFn().retry;

/** One form for both: no nulls or absent members, no wrapped secrets, no order. */
function settle(value: any): any {
  if (Redacted.isRedacted(value)) return settle(Redacted.value(value));
  if (Array.isArray(value)) return value.map(settle);
  if (value === null || typeof value !== "object") return value;
  const kept = Object.entries(value).filter(([, v]) => v !== null && v !== undefined);
  return Object.fromEntries(
    kept.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, settle(v)]),
  );
}
/** The keys a Blood type gives an output are the ones it declares, so compare those. */
const same = (a: unknown, b: unknown) => JSON.stringify(settle(a)) === JSON.stringify(settle(b));
const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;
function request(sent: any) {
  if (!sent) return undefined;
  const headers = Array.isArray(sent.headers)
    ? Object.fromEntries(sent.headers.map((h: any) => [h.name.toLowerCase(), h.value]))
    : sent.headers;
  // The HTTP client counts the bytes when it sends them.
  delete headers["content-length"];
  // The body is compared as text: 3 and 3.0 are one number and two requests.
  const body = sent.body ?? null;
  return JSON.parse(JSON.stringify({ ...sent, headers, body }).replace(uuid, "<uuid>"));
}
const exact = (value: any): string =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

const differences: string[] = [];
let compared = 0;
const differs = (name: string, what: string, distilled: unknown, blood: unknown) =>
  differences.push(
    `✗ ${name}: ${what}\n    Distilled ${exact(distilled)?.slice(0, 300)}\n    Blood     ${exact(blood)?.slice(0, 300)}`,
  );

for (const { name, operation } of written) {
  const { call } = operation;
  const op: Described = operation.declare();
  for (const way of ["full", "least", "empty"] as Way[]) {
    const given = input(op, way);
    const answer = success(op, way);
    const expected = await reference(call, wrapped(op, op.input, given), answer);
    const got = await native(name, given, answer);
    compared++;
    if (exact(request(expected.sent)) !== exact(request(got.sent)))
      differs(
        name,
        way + " request",
        request(expected.sent) ?? expected.error,
        request(got.sent) ?? got,
      );
    else if (!got.output || !same(expected.output, JSON.parse(got.output)))
      differs(
        name,
        way + " output",
        settle(expected.output ?? expected.error),
        got.output ? settle(JSON.parse(got.output)) : got,
      );
  }
  const given = input(op, "least");
  for (const answer of failures(op)) {
    const { error } = await reference(call, wrapped(op, op.input, given), answer);
    const got = await native(name, given, answer);
    compared++;
    const declared = op.errors.some((e) => e.tag === error?._tag);
    const read = got.error ? JSON.parse(got.error) : undefined;
    const agree = declared
      ? read?._tag === error._tag && read.message === error.message
      : got.broken?.startsWith(answer.status + " ") && got.broken.includes(error?.message);
    if (!agree)
      differs(
        name,
        `failure ${answer.status} ${answer.text.slice(0, 80)}`,
        { _tag: error?._tag, message: error?.message },
        read ?? got,
      );
  }
}
child.stdin.end();
const numbers = await checkNumbers(
  sdk,
  emitted.map((e) => e.api),
);
for (const text of numbers.wrong) console.log("✗ " + text);
for (const text of differences.slice(0, 40)) console.log(text);
for (const { name, why } of refused) console.log(`left out: ${name} (${why})`);
console.log(`\n${differences.length} of ${compared} calls differ from Distilled.`);
console.log(`${numbers.wrong.length} of ${numbers.checked} numbers differ from the API's spec.`);
process.exit(differences.length || numbers.wrong.length ? 1 : 0);
