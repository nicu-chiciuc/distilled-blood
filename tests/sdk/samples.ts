// Values made from an operation's own schemas: what a caller sends, what a server answers
// and how it fails. `full` fills every member in, `least` only the required ones, and
// `empty` sends null wherever null is allowed.
import * as Redacted from "effect/Redacted";
import type { Described } from "../../src/describe.ts";

export type Way = "full" | "least" | "empty";
export interface Answer {
  status: number;
  headers: Record<string, string>;
  text: string;
}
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
        out[side === "in" ? m.key : m.wire] = inner(m.of);
      }
      if (type.item !== undefined && !looped && way !== "least") out["a key"] = inner(type.item);
      return out;
    }
    default:
      return { any: [1, "x", null] };
  }
}

export const input = (op: Described, way: Way) => value(op, op.input, way, "in");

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

export function success(op: Described, way: Way): Answer {
  const output = op.types[op.output] as Any;
  const headers: Record<string, string> = { "content-type": "application/json" };
  for (const m of output.members ?? [])
    if (m.at === "Header" && !(m.optional && way === "least")) headers[m.name] = "7";
  const whole = (output.members ?? []).find((m: Any) => m.at === "WholeBody");
  const body = value(op, whole ? whole.of : op.output, way, "out");
  return { status: 200, headers, text: JSON.stringify(body) };
}

/** One answer for everything that selects an error, and one that nothing declares. */
export function failures(op: Described): Answer[] {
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
