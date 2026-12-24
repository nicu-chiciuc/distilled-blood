// Calls made from an operation's own schemas: what the caller gives and what the server does.
// `full` fills every member in, `least` only the required ones, and `empty` sends null
// wherever null is allowed.
import * as Redacted from "effect/Redacted";
import type { Described } from "../../src/describe.ts";
import type { Step } from "./server.ts";

type Way = "full" | "least" | "empty";
type Answer = Exclude<Step, { broken: string }>;
/** One call: the input, and what the server does with each request. The last step repeats. */
export interface Case {
  what: string;
  given: any;
  script: Step[];
  /** Whether the server ends the connection afterwards. */
  close?: boolean;
}
/** The time both SDKs are told it is, in milliseconds. */
export const now = 1_800_000_000_000;
type Any = Record<string, any>;

/** `side` is "in" for a caller's value under the SDK's names, "out" for the wire's names. */
function value(op: Described, at: number, way: Way, side: "in" | "out", above: number[] = []): any {
  const type = op.types[at] as Any;
  const inner = (next: number) => value(op, next, way, side, [...above, at]);
  const looped = above.includes(at);
  if (type.nullable && way === "empty") return null;
  switch (type.kind) {
    case "Text":
      return way === "full" ? "a b/é&$1" : "text";
    case "Number":
      return way === "full" ? 3 : type.whole ? 4 : 2.5;
    case "Boolean":
      return way === "full";
    case "Other":
      return type.one_of?.length ? type.one_of[0] : { some: ["thing", 1] };
    case "Null":
      return null;
    case "List":
      return looped || way === "least" || type.item === undefined
        ? []
        : [inner(type.item), inner(type.item)];
    case "Union":
      return inner(looped ? type.arms.at(-1) : type.arms[0]);
    case "Struct": {
      const out: Any = {};
      for (const m of type.members ?? []) {
        // The test program can't tell null from a missing member when it reads an input, so
        // sending null is tested by hand in engine/tests.blood.
        const nulls = side === "out" && (op.types[m.of] as Any).nullable;
        const leave = m.optional && (looped || way === "least" || (way === "empty" && !nulls));
        if (leave || (side === "out" && m.at === "Header")) continue;
        const text =
          way === "full" && side === "in" && m.at === "Header" && op.types[m.of]!.kind === "Text";
        out[side === "in" ? m.key : m.wire] = text ? "a b/&$1" : inner(m.of);
      }
      if (type.item !== undefined && !looped && way !== "least") out["a key"] = inner(type.item);
      return out;
    }
    default:
      return { any: [1, "x", null] };
  }
}

const input = (op: Described, way: Way) => value(op, op.input, way, "in");

/** The same input as Distilled takes it, with its secrets wrapped. */
export function wrapped(op: Described, at: number, given: any): any {
  const type = op.types[at] as Any;
  if (given === null || given === undefined) return given;
  if (type.sensitive) return Redacted.make(given);
  if (type.kind === "Union")
    return type.arms.length === 1 ? wrapped(op, type.arms[0], given) : given;
  if (Array.isArray(given))
    return type.item === undefined ? given : given.map((v) => wrapped(op, type.item, v));
  if (typeof given !== "object") return given;
  return Object.fromEntries(
    Object.entries(given).map(([key, v]) => {
      const m = (type.members ?? []).find((m: Any) => m.key === key);
      const of = m ? m.of : type.item;
      return [key, of === undefined ? v : wrapped(op, of, v)];
    }),
  );
}

/** The value without the members its type doesn't name. Distilled passes those on, and a Blood type can't. */
export function declared(op: Described, at: number, given: any): any {
  const type = op.types[at] as Any;
  if (given === null || typeof given !== "object") return given;
  if (Array.isArray(given))
    return type.item === undefined ? given : given.map((v) => declared(op, type.item, v));
  if (type.kind !== "Struct" || Redacted.isRedacted(given)) return given;
  return Object.fromEntries(
    Object.entries(given).flatMap(([key, v]) => {
      const of = type.members?.find((m: Any) => m.key === key)?.of ?? type.item;
      return of === undefined ? [] : [[key, declared(op, of, v)]];
    }),
  );
}

function success(op: Described, way: Way): Answer {
  const output = op.types[op.output] as Any;
  const headers: Record<string, string> = { "content-type": "application/json" };
  for (const m of output.members ?? [])
    if (m.at === "Header" && !(m.optional && way === "least"))
      headers[m.name] = way === "full" ? "caf\xe9" : "7";
  const whole = (output.members ?? []).find((m: Any) => m.at === "WholeBody");
  const body = value(op, whole ? whole.of : op.output, way, "out");
  return { status: 200, headers, text: JSON.stringify(body) };
}

/** One answer for everything that selects an error, and one that nothing declares. */
function failures(op: Described): Answer[] {
  const answers: Answer[] = [];
  const headers = { "content-type": "application/json" };
  for (const error of op.errors as Any[]) {
    for (const m of error.matchers) {
      const body: Any = {
        message: m.message?.equals ?? `before ${m.message?.includes ?? "it"} after`,
      };
      if (m.code !== undefined) body.code = m.code;
      for (const at of m.body) {
        const path = at.at
          .slice(1)
          .split("/")
          .map((k: string) => k.replaceAll("~1", "/").replaceAll("~0", "~"));
        const last = path.pop();
        const parent = path.reduce((into: Any, key: string) => (into[key] ??= {}), body);
        parent[last] = at.text ? (at.text.equals ?? `before ${at.text.includes} after`) : at.value;
      }
      const sent = {
        ...headers,
        ...Object.fromEntries(m.headers.map((h: Any) => [h.at, h.text.equals ?? h.text.includes])),
      };
      answers.push({ status: m.status ?? 400, headers: sent, text: JSON.stringify(body) });
    }
    for (const status of error.statuses)
      answers.push({ status, headers, text: '{"message":"said so"}' });
  }
  answers.push({ status: 418, headers, text: '{"message":"teapot"}' });
  answers.push({ status: 599, headers: {}, text: "<html>not json</html>" });
  return answers;
}

/** Everything one operation is asked to do, in order: they share a retry budget. */
export function cases(op: Described, first: boolean): Case[] {
  const least = input(op, "least");
  const good = success(op, "least");
  const out: Case[] = (["full", "least", "empty"] as const).map((way) => ({
    what: way,
    given: input(op, way),
    script: [success(op, way)],
  }));
  const call = (what: string, ...script: Step[]) => out.push({ what, given: least, script });

  // A path value that would address something else.
  const root = op.types[op.input] as Any;
  for (const m of (root.members ?? []).filter((m: Any) => m.at === "Label"))
    if ((op.types[m.of] as Any).kind === "Text")
      for (const text of ["", ".", "..", "../x", "a/b", "é😀"])
        out.push({
          what: `${m.key} is ${JSON.stringify(text)}`,
          given: { ...least, [m.key]: text },
          script: [good],
        });

  // A server that recovers, with every way to ask for a wait.
  const busy = (headers: Answer["headers"]): Answer => ({
    status: 503,
    headers: { "content-type": "application/json", ...headers },
    text: '{"message":"busy"}',
  });
  const date = (ms: number) => new Date(now + ms).toUTCString();
  const hints: Answer["headers"][] = [
    {},
    { "retry-after": "2" },
    { "retry-after": date(3000) },
    { "retry-after": date(-3000) },
    { "retry-after": "soon" },
    { "retry-after": "60" },
    { "retry-after": "61" },
    { ratelimit: '"default";r=0;t=4' },
    { ratelimit: "limit=10, remaining=0, reset=5" },
    { ratelimit: "limit=10, remaining=1, reset=5" },
    { ratelimit: ["limit=10, remaining=0", "reset=6"] },
    { "x-amz-retry-after": "700" },
    { "x-distilled-retry-after": "90000", "x-amz-retry-after": "10", "retry-after": "2" },
  ];
  const lost = { broken: "" };
  call("a lost connection", lost, good);
  call("half a head", { broken: "HTTP/1.1 200 OK\r\nconte" }, good);
  call("half a body", { broken: 'HTTP/1.1 200 OK\r\ncontent-length: 99\r\n\r\n{"a":' }, good);
  call("not HTTP", { broken: "nonsense\r\n\r\n" }, good);
  for (const hint of hints) call("busy with " + JSON.stringify(hint), busy(hint), good);

  // A server that has moved.
  const moved = (status: number, location: string): Answer => ({
    status,
    headers: { location },
    text: "",
  });
  for (const status of [301, 302, 303, 307, 308]) {
    out.push({
      what: `${status} to a path`,
      given: out[0]!.given,
      script: [moved(status, "/new/place?x=a%20b#top"), good],
    });
    call(`${status} to another origin`, moved(status, "{other}/new"), good);
  }
  call("moved from place to place", ...[1, 2, 3, 4, 5].map((n) => moved(307, "/" + n)), good);
  call("moved in circles", moved(307, "again"));
  // Answers that aren't what the operation promises.
  for (const text of ["", "{}", "null", "[]", '"text"', "7", "<html>", '{"message":"fine"}'])
    call("200 " + text, { ...good, text });
  call("200 with a byte order mark", { ...good, text: "\ufeff" + good.text });
  call("a failure that isn't UTF-8", {
    ...good,
    status: 418,
    text: Buffer.from('{"message":"caf\xe9"}', "latin1"),
  });

  call("moved nowhere", { status: 302, headers: {}, text: "" });
  call("not modified", { status: 304, headers: { location: "/x" }, text: "" });

  for (const answer of failures(op)) call(`${answer.status} ${answer.text.slice(0, 80)}`, answer);
  call("no connection at all", lost);

  // Fail until the host's retry budget is empty. Then the first operation fills it up again,
  // further than it goes, and empties it once more.
  const slow: Answer = { status: 429, headers: {}, text: '{"message":"slow down"}' };
  const many = (count: number, what: string, ...script: Step[]) => {
    for (let n = 1; n <= count; n++) call(`${what}, ${n}`, ...script);
  };
  many(12, "slow down", slow);
  if (first) {
    many(520, "fine again", good);
    // 34 retries at 14 tokens leave 24 of 500, which is four retries at 5. One token more
    // would be five.
    many(17, "busy again", busy({}));
    many(4, "slow down again", slow);
    // Ten retries at 14 leave 360, which is 72 at 5 and nothing over.
    many(520, "fine once more", good);
    many(5, "busy once more", busy({}));
    many(37, "slow down once more", slow);
  }
  const breaks = (one?: Case) => one?.script.some((step) => "broken" in step) ?? false;
  return out.map((one, i) => ({ ...one, close: breaks(one) || breaks(out[i + 1]) }));
}
