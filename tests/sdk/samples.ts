// Calls made from an operation's own schemas: what the caller gives and what the server does.
import * as Redacted from "effect/Redacted";
import type { Described } from "../../src/describe.ts";
import type { Step } from "./server.ts";

/** How to fill a schema in. */
interface Way {
  /** Every optional member, or none. */
  all?: boolean;
  /** Null wherever it is allowed. */
  nulls?: boolean;
  /** Which alternative of a union. */
  arm?: number;
  /** An alternative with something of the next one in it. */
  mixed?: boolean;
  /** Text that has to be escaped somewhere. */
  odd?: boolean;
  /** Headers with a character that no header can carry. */
  wide?: boolean;
  /** In an answer, alternatives without anything that one of them has. */
  strange?: boolean;
  /** This number, where a decimal fits. */
  number?: number;
}
type Answer = Exclude<Step, { broken: string }>;
/** One call: the input, and what the server does with each request. The last step repeats. */
export interface Case {
  what: string;
  given: any;
  /** The same for Distilled, with the secrets wrapped. */
  wrapped: any;
  script: Step[];
  /** Whether the server ends the connection afterwards. */
  close?: boolean;
}
/** The time both SDKs are told it is, in milliseconds. */
export const now = 1_800_000_000_000;
/** Fetch never shows these: it fails after a 407, and sends the request again after a 421. */
const fetches = [407, 421];
type Any = Record<string, any>;

/**
 * `side` is "in" for a caller's value under the SDK's names, "out" for the wire's names.
 * `raw` is for an input that the Blood program doesn't read into a type first.
 */
function value(
  op: Described,
  start: number,
  way: Way,
  side: "in" | "out",
  raw = false,
  wrap = false,
) {
  /** Which alternative of a union. Inside itself, one that can end. */
  const alternative = (index: number, above: number[]): number => {
    const { arms } = op.types[index]!;
    const wanted = arms![(way.arm ?? 0) % arms!.length]!;
    return above.includes(index) ? (arms!.find((a) => !above.includes(a)) ?? wanted) : wanted;
  };
  // No two texts are the same, so that one can't stand in for another.
  let texts = 0;
  const at = (index: number, above: number[], header: boolean, outer?: number): any => {
    const type = op.types[index] as Any;
    // Open data is renamed by the nearest table of names.
    const names = type.dictionary ?? outer;
    const entries: Any[] = names === undefined ? [] : (op.dictionaries[names] as Any).entries;
    const spelled = (key: string) =>
      side === "in" ? key : (entries.find((e) => e.key === key)?.wire.at(-1) ?? key);
    /** A few of the table's names. */
    const known = (): string[] =>
      entries.slice(0, 3).flatMap((e) => (side === "in" ? [e.key] : e.wire));
    const open = (): Any => {
      const out: Any = { any: [1, "x", null, [2, "y"]] };
      if (all) for (const name of known()) out[name] = [{ [name]: ++texts }];
      return out;
    };
    const looped = above.includes(index);
    // Large types repeat themselves long before this.
    const all = way.all && !looped && above.length < 6;
    const inner = (next: number) => at(next, [...above, index], header, names);
    if (type.nullable && way.nulls) return null;
    if (type.cases) {
      // The keys of one alternative, and the others' as null: some APIs send all of them.
      const { keys, tag, tags = [] } = type.cases as Any;
      const arm = (way.arm ?? 0) % keys.length;
      const out: Any = {};
      if (way.strange && side === "out") return { notPromised: 1 };
      if (way.nulls) for (const key of keys.flat()) out[spelled(key)] = null;
      const next = (arm + 1) % keys.length;
      const some = way.mixed ? [...keys[arm].slice(1), ...keys[next].slice(1)] : keys[arm];
      for (const key of some.slice(0, all ? undefined : 1)) out[spelled(key)] = open();
      // With nulls everywhere, the tag names the alternative before the one with these keys.
      const before = (arm + keys.length - 1) % keys.length;
      if (tag !== undefined && !way.mixed && (all || side === "in"))
        out[spelled(tag)] = tags[way.nulls ? before : arm] ?? "none";
      if (side === "out") out.notPromised = 1;
      return out;
    }
    switch (type.kind) {
      case "Text":
        // \u{10000} is the first character that takes two units, and \x7f is the last of ASCII.
        // Blood's HTTP client sends only those bytes above \x7f that together read as UTF-8, as
        // these two do.
        if (header && way.wide) return `š${++texts}`;
        if (header) return way.odd ? `a b/Ã©&$1~${++texts}` : `text${++texts}`;
        return way.odd ? `a b/é\u{10000}🐀\x7f&$1~${++texts}` : `text${++texts}`;
      case "Number":
        return type.whole ? (way.number ? -4 : 4) : (way.number ?? (way.all ? 3 : 2.5));
      case "Boolean":
        return way.all ?? false;
      case "Other":
        return type.one_of?.length ? type.one_of[0] : { some: ["thing", 1] };
      case "Null":
        return null;
      case "List":
        if (way.nulls && raw) return [null, 1, null];
        return all && type.item !== undefined ? [inner(type.item), inner(type.item)] : [];
      case "Union": {
        const arm = (way.arm ?? 0) % type.arms.length;
        const made = inner(alternative(index, above));
        if (!way.mixed || looped || made === null || typeof made !== "object") return made;
        const next = inner(type.arms[(arm + 1) % type.arms.length]);
        return Array.isArray(made) || Array.isArray(next) ? made : { ...next, ...made };
      }
      case "Struct": {
        const out: Any = {};
        const among = op.types[above.at(-1) ?? -1]?.kind === "Union";
        const strange = way.strange && side === "out" && among;
        if (side === "out" && (all || strange))
          for (const name of ["notPromised", ...known()])
            if (type.item === undefined) out[name] = { [name]: ++texts };
            else if (all) out[name] = inner(type.item);
        for (const m of strange ? [] : (type.members ?? [])) {
          // A Blood program can't tell null from a missing member when it reads its input, so
          // for the typed SDKs that is tested by hand, in engine/tests.blood.
          const nulls = way.nulls && (op.types[m.of] as Any).nullable;
          const typed = side === "in" && !raw;
          if (m.optional && (nulls ? typed : !all)) continue;
          if (side === "out" && m.at === "Header") continue;
          const sent = header || (side === "in" && m.at === "Header" && m.style !== "Json");
          const verbatim = m.binary || (m.at === "WholeBody" && (op.http as Any).body_media_type);
          out[side === "in" ? m.key : m.wire] =
            verbatim && side === "in" ? "raw text" : at(m.of, [...above, index], sent, names);
        }
        if (type.item !== undefined && all) {
          out["a key"] = inner(type.item);
          out["é/~"] = inner(type.item);
        }
        return out;
      }
      default:
        return open();
    }
  };
  const secret = (index: number, above: number[], given: any): any => {
    const type = op.types[index] as Any;
    if (given === null || given === undefined) return given;
    if (type.sensitive) return Redacted.make(given);
    const inner = (next: number, v: any) => secret(next, [...above, index], v);
    if (type.kind === "Union") {
      return inner(alternative(index, above), given);
    }
    if (Array.isArray(given))
      return type.item === undefined ? given : given.map((v) => inner(type.item, v));
    if (typeof given !== "object") return given;
    return Object.fromEntries(
      Object.entries(given).map(([key, v]) => {
        const of = type.members?.find((m: Any) => m.key === key)?.of ?? type.item;
        return [key, of === undefined ? v : inner(of, v)];
      }),
    );
  };
  const made = at(start, [], false);
  return wrap ? secret(start, [], made) : made;
}

/** The value without the members its type doesn't name. Distilled passes those on, and a Blood type can't. */
export function declared(op: Described, at: number, given: any): any {
  const type = op.types[at] as Any;
  if (given === null || typeof given !== "object") return given;
  if (Array.isArray(given))
    return type.item === undefined ? given : given.map((v) => declared(op, type.item, v));
  if (Redacted.isRedacted(given)) return given;
  // A key belongs to a union when one of its alternatives has it.
  const all = (index: number): Any[] => {
    const one = op.types[index] as Any;
    return one.kind === "Union" ? one.arms.flatMap(all) : [one];
  };
  const structs = all(at).filter((one) => one.kind !== "List");
  if (structs.some((one) => /Unknown|Other/.test(one.kind))) return given;
  return Object.fromEntries(
    Object.entries(given).flatMap(([key, v]) => {
      const named = structs.flatMap((one) => one.members ?? []).find((m) => m.key === key);
      const of = named?.of ?? structs.find((one) => one.item !== undefined)?.item;
      return of === undefined ? [] : [[key, declared(op, of, v)]];
    }),
  );
}

function success(op: Described, way: Way): Answer {
  const output = op.types[op.output] as Any;
  const headers: Record<string, string> = { "content-type": "application/json" };
  for (const m of output.members ?? [])
    if (m.at === "Header" && (way.all || !m.optional))
      headers[m.name] = way.odd
        ? "caf\xe9 \xa2\x80"
        : m.style === "Json"
          ? JSON.stringify(value(op, m.of, way, "out"))
          : "7";
  const whole = (output.members ?? []).find((m: Any) => m.at === "WholeBody");
  const body = value(op, whole ? whole.of : op.output, way, "out");
  return { status: 200, headers, text: JSON.stringify(body) };
}

/** Text that has all of these in it, or is one of them. */
function spoken(texts: Any[]): string | undefined {
  const whole = texts.find((t) => t.whole)?.text;
  return (
    whole ?? (texts.length ? `before ${texts.map((t) => t.text).join(" and ")} after` : undefined)
  );
}
const steps = (pointer: string) => pointer.slice(1).split("/");

/** An answer that all of these matchers fit. */
function answer(matchers: Any[]): Answer {
  const said = matchers.flatMap((m) => m.message ?? []);
  const body: Any = { message: spoken(said) ?? "it" };
  const code = matchers.find((m) => m.code !== undefined)?.code;
  if (code !== undefined) body.code = code;
  const all = matchers.flatMap((m) => m.body);
  for (const { at, text, value } of all) {
    const path = steps(at);
    const last = path.pop()!;
    // A number in the path is a place in a list.
    let into: Any = body;
    path.forEach((key, i) => {
      into = into[key] ??= /^\d+$/.test(path[i + 1] ?? last) ? [] : {};
    });
    into[last] = text ? spoken(all.filter((b) => b.at === at).map((b) => b.text)) : value;
  }
  const headers = matchers.flatMap((m) => m.headers.map((h: Any) => [h.at, h.text.text]));
  return {
    status: matchers.find((m) => m.status !== undefined)?.status ?? 400,
    headers: { "content-type": "application/json", ...Object.fromEntries(headers) },
    text: JSON.stringify(body),
  };
}

/** What a matcher looks at. */
const looks = (m: Any) =>
  [
    ...["code", "status"].filter((key) => m[key] !== undefined),
    ...(m.message ? [m.message.whole ? "message" : "words"] : []),
    ...m.body.map((b: Any) => (b.text ? "text" : "value")),
    ...m.headers.map(() => "header"),
  ].join("+");

/** Matchers of two errors that one answer can fit, a pair for everything they can look at. */
export function rivals(op: Described): { looks: string; pair: Any[] }[] {
  const found = new Map<string, Any[]>();
  const all = (op.errors as Any[]).flatMap((e) => e.matchers.map((m: Any) => ({ tag: e.tag, m })));
  const same = (a: unknown, b: unknown) => a === undefined || b === undefined || a === b;
  const agree = (a?: Any, b?: Any) =>
    !a?.whole && !b?.whole
      ? true
      : !a || !b || (a.whole ? a.text.includes(b.text) : b.text.includes(a.text));
  /** Whether two conditions on a body or on headers can hold at once. */
  const meet = (x: Any, y: Any) => {
    // Something can't be text and have members.
    if (x.at !== y.at) return !x.at.startsWith(y.at + "/") && !y.at.startsWith(x.at + "/");
    return x.text && y.text ? agree(x.text, y.text) : !x.text && !y.text && x.value === y.value;
  };
  const fit = (a: Any, b: Any) =>
    same(a.code, b.code) &&
    same(a.status, b.status) &&
    agree(a.message, b.message) &&
    [...a.body, ...a.headers].every((x) => [...b.body, ...b.headers].every((y) => meet(x, y)));
  for (const [i, a] of all.entries())
    for (const b of all.slice(i + 1)) {
      const pair = [a.m, b.m];
      const key = pair.map(looks).join(" or ");
      if (a.tag !== b.tag && !found.has(key) && fit(a.m, b.m)) found.set(key, pair);
    }
  return [...found].map(([looks, pair]) => ({ looks, pair }));
}

/** One answer for everything that selects an error, and one that nothing declares. */
function failures(op: Described, first: boolean): Answer[] {
  const headers = { "content-type": "application/json" };
  const answers = rivals(op).map(({ pair }) => answer(pair));
  for (const error of op.errors as Any[]) {
    for (const m of error.matchers) answers.push(answer([m]));
    for (const status of error.statuses)
      answers.push({ status, headers, text: '{"message":"said so"}' });
  }
  // Something else where a matcher looks for text.
  for (const error of op.errors as Any[])
    for (const m of error.matchers.filter((m: Any) => m.body.length).slice(0, 1)) {
      const body: Any = {};
      for (const { at } of m.body) body[steps(at)[0]!] = 7;
      answers.push({ status: m.status ?? 400, headers, text: JSON.stringify(body) });
    }
  answers.push({ status: 418, headers, text: '{"message":"teapot"}' });
  // Every place where one API or another says what went wrong.
  const said = Object.fromEntries(
    ["code", "name", "type", "error", "message", "detail", "title"].map((key) => [key, "a " + key]),
  );
  const alone = Object.entries(said).map(([key, text]) => ({ [key]: text }));
  const wrong = { ...said, code: 7, name: 8, message: 9 };
  for (const body of [said, wrong, { error: said }, ...(first ? alone : [])])
    answers.push({ status: 418, headers, text: JSON.stringify(body) });
  answers.push({ status: 599, headers: {}, text: "<html>not json</html>" });
  return answers;
}

/** Everything one operation is asked to do, in order: they share a retry budget. */
export function cases(op: Described, first: boolean, raw = false): Case[] {
  const input = (way: Way) => ({
    given: value(op, op.input, way, "in", raw),
    wrapped: value(op, op.input, way, "in", raw, true),
  });
  const full: Way = { all: true, odd: true };
  const least = input({});
  const good = success(op, {});
  const arms = Math.max(
    ...op.types.map((type: Any) => type.arms?.length ?? type.cases?.keys.length ?? 1),
  );
  const ways: Record<string, Way> = {
    full,
    least: {},
    nulls: { nulls: true },
    "none of the alternatives": { all: true, strange: true },
    "headers outside Latin-1": { all: true, odd: true, wide: true },
  };
  // Either side of every place where JavaScript changes how it writes a number.
  const { MAX_SAFE_INTEGER: most } = Number;
  for (const number of [
    0,
    0.25,
    most,
    most + 1,
    123456789012345680000,
    1e21,
    1.5e21,
    1e-6,
    -1.5e-7,
  ])
    ways["the number " + number] = { all: true, number };
  const some = [...Array(Math.min(arms, 8)).keys(), arms - 1];
  for (const arm of some.slice(1)) {
    ways["alternative " + (arm + 1)] = { all: true, arm };
    ways["little of alternative " + (arm + 1)] = { arm };
    ways["only alternative " + (arm + 1)] = { all: true, arm, nulls: true };
  }
  // Blood's types can't mix alternatives.
  for (const arm of raw && arms > 1 ? some : [])
    ways["mix of alternative " + (arm + 1)] = { all: true, arm, mixed: true };
  const out: Case[] = Object.entries(ways).map(([what, way]) => ({
    what,
    ...input(way),
    script: [success(op, way)],
  }));
  const call = (what: string, ...script: Step[]) => out.push({ what, ...least, script });

  const root = op.types[op.input] as Any;
  // Members the type doesn't have. JavaScript passes them on, and a Blood type can't hold them.
  if (raw && !/GET|HEAD/.test((op.http as Any).method)) {
    const names = (op.dictionaries[root.dictionary] as Any)?.entries ?? [];
    const more = {
      [names[0]?.key ?? "notAsked"]: { [names[0]?.key ?? "notAsked"]: 1 },
      alsoNot: 2,
    };
    out.push({
      what: "more than was asked for",
      given: { ...more, ...least.given },
      wrapped: { ...more, ...least.wrapped },
      script: [good],
    });
  }

  // A path value that would address something else.
  for (const m of (root.members ?? []).filter((m: Any) => m.at === "Label"))
    if ((op.types[m.of] as Any).kind === "Text")
      for (const text of ["", ".", "..", "../x", "a/b", "/a", "//a/", "é😀"])
        out.push({
          what: `${m.key} is ${JSON.stringify(text)}`,
          given: { ...least.given, [m.key]: text },
          wrapped: { ...least.wrapped, [m.key]: text },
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
    { "retry-after": "Sun, 9 Jan 2028 00:00:00 GMT" },
    { "retry-after": "Sun, 09 Jan 2028 00:00:00 XYZ" },
    { "retry-after": "soon" },
    { "retry-after": "60" },
    { "retry-after": "61" },
    { ratelimit: '"default";r=0;t=4' },
    { ratelimit: '"default";r=0;t=0' },
    { ratelimit: '"default";r=0;t=-4' },
    { ratelimit: '"default";r=0;t=60.001' },
    { ratelimit: "limit=10, remaining=0, reset=5" },
    { ratelimit: "limit=10, remaining=1, reset=5" },
    { ratelimit: ["limit=10, remaining=0", "reset=6"] },
    { "x-amz-retry-after": "700" },
    { "x-amz-retry-after": "4000", "x-distilled-retry-after": "10" },
    { "x-distilled-retry-after": "90000", "x-amz-retry-after": "10", "retry-after": "2" },
  ];
  const lost = { broken: "" };
  call("a lost connection", lost, good);
  call("half a head", { broken: "HTTP/1.1 200 OK\r\nconte" }, good);
  call("half a body", { broken: 'HTTP/1.1 200 OK\r\ncontent-length: 99\r\n\r\n{"a":' }, good);
  call("not HTTP", { broken: "nonsense\r\n\r\n" }, good);
  // Every month's name, too far away to wait for.
  for (let month = 0; first && month < 12; month++)
    hints.push({ "retry-after": new Date(Date.UTC(2028, month, 9)).toUTCString() });
  for (const hint of hints) call("busy with " + JSON.stringify(hint), busy(hint), good);
  if (first) for (const hint of hints) call("always busy with " + JSON.stringify(hint), busy(hint));
  // Whether a hint counts depends on the status.
  for (let status = 400; first && status < 600; status++)
    if (!fetches.includes(status))
      call(`${status} with a hint`, { ...busy({ "retry-after": "2" }), status });

  // A server that has moved.
  const moved = (status: number, location: string): Answer => ({
    status,
    headers: { location },
    text: "",
  });
  for (const status of [301, 302, 303, 307, 308]) {
    out.push({
      what: `${status} to a path`,
      ...input(full),
      script: [moved(status, "/new/place?x=a%20b#top"), good],
    });
    out.push({
      what: `${status} to another origin`,
      ...input(full),
      script: [moved(status, "{other}/new"), good],
    });
  }
  call("moved from place to place", ...[1, 2, 3, 4, 5].map((n) => moved(307, "/" + n)), good);
  call("moved in circles", moved(307, "again"));
  // Answers that aren't what the operation promises.
  for (const text of [
    `[${good.text}]`,
    "",
    "{}",
    "null",
    "[]",
    '"text"',
    "7",
    "<html>",
    '{"message":"fine"}',
  ])
    call("200 " + text, { ...good, text });
  call("200 with a byte order mark", { ...good, text: "\ufeff" + good.text });
  call("a failure that isn't UTF-8", {
    ...good,
    status: 418,
    text: Buffer.from('{"message":"caf\xe9"}', "latin1"),
  });

  call("moved nowhere", { status: 302, headers: {}, text: "" });
  for (const status of [300, 400]) call(`${status} with a location`, moved(status, "/new"), good);
  call("not modified", { status: 304, headers: { location: "/x" }, text: "" });

  for (const answer of failures(op, first).filter((answer) => !fetches.includes(answer.status)))
    call(`${answer.status} ${answer.text.slice(0, 80)}`, answer);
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
    // What earns a token back: five are one more retry.
    many(5, "neither fine nor failed", { status: 300, headers: {}, text: "{}" });
    call("still slow", slow);
    many(5, "fine on another host", moved(307, "{other}/x"), good);
    call("slow as before", slow);
    const half = "\r\ncontent-length: 99\r\n\r\n{";
    many(5, "neither, until it broke off", { broken: "HTTP/1.1 300 Elsewhere" + half });
    call("slow still", slow);
    many(5, "fine until it broke off", {
      broken: "HTTP/1.1 200 OK" + half,
    });
    call("slow once", slow);
  }
  // Fetch refuses a GET with a body, and Blood's client sends it.
  const sendable = ({ given }: Case) =>
    !/GET|HEAD/.test((op.http as Any).method) ||
    (root.members ?? []).every((m: Any) => /Label|Header|Query/.test(m.at) || !(m.key in given));
  const breaks = (one?: Case) => one?.script.some((step) => "broken" in step) ?? false;
  return out
    .filter(sendable)
    .map((one, i, out) => ({ ...one, close: breaks(one) || breaks(out[i + 1]) }));
}
