// Run the same calls through a Blood program and through Distilled, and compare everything.
//
// Both are whole programs that call one local server, each with its own HTTP client. What
// arrives at the server, how long each waits between attempts and what its caller gets have
// to be the same. Distilled's side is the expected result: none is written here.
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { blood } from "../../src/blood.ts";
import type { Described } from "../../src/describe.ts";
import { built, checkout } from "../../src/distilled.ts";
import { type Case, cases, now } from "./samples.ts";
import { type Arrived, serve } from "./server.ts";

const repo = resolve(import.meta.dirname, "../..");
const core = join(checkout(["core"]), "packages/core/src");
const { defaultBudget } = await import(join(core, "retry.ts"));
const { ResponseValidation } = await import(join(core, "response-validation.ts"));
/** tests/faults runs a comparison once for every fault, and asks only whether anything differs. */
export const again = process.env.AGAIN !== undefined;

/** Write and build a Blood program around main.blood. It is written fresh each time. */
export function program(name: string, sdk: string | undefined, given: string, dispatch: string) {
  const at = join(import.meta.dirname, "programs", name);
  mkdirSync(at, { recursive: true });
  const caps = "caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler]";
  const deps = [
    '{ name: "distilled" }',
    `{ name: "distilled.web", ${caps} }`,
    `{ name: "http", source: .Blood, ${caps} }`,
    ...(sdk ? [`{ name: "${sdk}" }`] : []),
  ];
  writeFileSync(
    join(at, "package.blood"),
    `Package {\n    name: "${name}"\n    entry: "${name}.main"\n    deps: [\n${deps.map((d) => `        Dep ${d}\n`).join("")}    ]\n}\n`,
  );
  const main = readFileSync(join(import.meta.dirname, "main.blood"), "utf8")
    .replace("namespace typed", () => "namespace " + name)
    .replaceAll("SDK.", () => (sdk ?? name) + ".")
    .replace("GIVEN", () => given);
  writeFileSync(join(at, "main.blood"), main);
  writeFileSync(
    join(at, "dispatch.blood"),
    `// Written by the tests.\nnamespace ${name}\n\n${dispatch}`,
  );
  const binary = join(built, name);
  execFileSync(blood, ["build", name + ".main", "-o", binary], { cwd: repo, stdio: "inherit" });
  return binary;
}

export interface Subject {
  /** What the Blood program knows it by. */
  name: string;
  /** What to call it in a report, when that is something else. */
  title?: string;
  op: Described;
  /** Distilled's function. */
  call: any;
}
interface Settings {
  binary: string;
  /** Whether the program hands an input to the engine as it is. */
  raw?: boolean;
  /** Both programs find the server through their environment. */
  env: (base: string) => Record<string, string>;
  /** What Distilled's functions need besides an HTTP client. */
  credentials: Layer.Layer<any, any>;
  /** Both results in one shape, given Distilled's and what the Blood program printed. */
  results: (op: Described, distilled: any, blood: any) => [distilled: unknown, blood: unknown];
}

export async function compare(subjects: Subject[], settings: Settings) {
  const { binary, env, credentials, results } = settings;
  const differences: string[] = [];
  let compared = 0;
  let ended = false;
  const server = await serve();
  const environment = env(server.base);
  Object.assign(process.env, environment);
  const child = spawn(binary, [], { env: environment, stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  // Strict turns: the program reads a line only after it has answered the one before.
  const put = (job: object) => child.stdin.write(JSON.stringify(job) + "\n");

  async function native(name: string, { given, script, close }: Case) {
    const requests = server.expect(script, close!);
    const waits: number[] = [];
    put({ name, input: JSON.stringify(given) });
    for (;;) {
      const { value, done } = await lines.next();
      if (done) return { requests, waits, result: { stopped: true } as any };
      const line = JSON.parse(value);
      if (typeof line.waited === "number") waits.push(line.waited);
      else return { requests, waits, result: line };
    }
  }

  async function reference(call: any, { wrapped, script, close }: Case, check: string) {
    const requests = server.expect(script, close!);
    const waits: number[] = [];
    // Every wait passes at once, and is kept.
    const clock = {
      ...Effect.runSync(Clock.Clock),
      sleep: (d: Duration.Duration) => Effect.sync(() => void waits.push(Duration.toMillis(d))),
    };
    const layers = Layer.mergeAll(
      FetchHttpClient.layer,
      credentials,
      Layer.succeed(Clock.Clock, clock),
      Layer.succeed(ResponseValidation, check),
    );
    const real = { now: Date.now, random: Math.random };
    Object.assign(Date, { now: () => now });
    Object.assign(Math, { random: () => 0.5 });
    try {
      const result: any = await Effect.runPromise(
        Effect.result(Effect.provide(call(wrapped), layers)) as any,
      );
      return { requests, waits, result };
    } finally {
      Object.assign(Date, { now: real.now });
      Object.assign(Math, { random: real.random });
    }
  }

  for (const [i, { name, title = name, op, call }] of subjects.entries()) {
    defaultBudget.reset();
    put({ fresh: true });
    await lines.next();
    for (const one of cases(op, i === 0, settings.raw)) {
      const got = await native(name, one);
      // A Blood type can't hold a value of another type, so there an answer of the wrong shape
      // is always a failure. Distilled lets it through unless it is told to check.
      const check = got.result.failure?.mismatch ? "additionalProperties" : "lenient";
      const expected = await reference(call, one, check);
      compared++;
      const [distilled, blood] = results(op, expected.result, got.result);
      const pairs: [string, unknown, unknown][] = [
        ["requests", sent(expected.requests), sent(got.requests)],
        // Blood waits for whole milliseconds.
        ["waits", expected.waits.map(Math.floor), got.waits],
        ["result", settle(distilled), settle(blood)],
      ];
      const parted = pairs.find(([, a, b]) => text(a) !== text(b));
      if (!parted) continue;
      const [what, a, b] = parted;
      const [there, here] = apart(text(a), text(b));
      differences.push(
        `✗ ${title}, ${one.what}: ${what}\n    Distilled ${there}\n    Blood     ${here}`,
      );
      ended = again || got.result.stopped;
      if (ended) break;
    }
    if (ended) break;
  }
  child.stdin.end();
  child.kill();
  server.close();
  return { differences, compared, environment };
}

const text = (value: unknown) => JSON.stringify(value) ?? "nothing";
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
export const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;
/** JSON with its keys in order. Numbers stay as they were written: 3 isn't 3.0. */
function ordered(body: string) {
  const sort = (value: any): any =>
    value === null || typeof value !== "object" || Array.isArray(value)
      ? Array.isArray(value)
        ? value.map(sort)
        : value
      : Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sort(value[key])]),
        );
  const written: any = (_key: string, value: unknown, { source }: { source?: string }) =>
    typeof value === "number" ? `number ${source}` : value;
  try {
    return JSON.stringify(sort(JSON.parse(body, written)));
  } catch {
    return body;
  }
}
/** Both SDKs make up keys. The first is <uuid 1> on both sides, and so on. */
function sent(requests: Arrived[]) {
  const seen: string[] = [];
  const read = requests.map((request) => ({ ...request, body: ordered(request.body) }));
  return JSON.parse(
    JSON.stringify(settle(read)).replace(uuid, (id) => {
      if (!seen.includes(id)) seen.push(id);
      return `<uuid v${id[14]} ${seen.indexOf(id) + 1}>`;
    }),
  );
}

/** Both texts from a little before the place where they part. */
function apart(distilled: string, blood: string) {
  let at = 0;
  while (distilled[at] === blood[at]) at++;
  const from = Math.max(0, at - 120);
  return [distilled, blood].map((t) => (from ? "…" : "") + t.slice(from, at + 160));
}
