// A few operations that have, between them, every kind of thing all of them have.
import type { Described } from "../../src/describe.ts";
import { rivals } from "./samples.ts";

/** These say what something is. Any other text only names it. */
const telling = new Set(["kind", "at", "style", "token", "retry", "content_type", "method"]);

/** What a value is like, without its names: `["a", "b"]` is a list of two or more texts. */
function like(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) {
    const items = new Set(value.map((v) => JSON.stringify(like(v))));
    return [Math.min(value.length, 2), ...[...items].sort()];
  }
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).flatMap(([k, v]) => (v === undefined ? [] : [[k, like(v, k)]])),
    );
  if (typeof value === "string" && !telling.has(key)) return value === "" ? "" : "text";
  return typeof value === "number" ? "number" : value;
}

function kinds(op: Described) {
  const found = new Set<string>();
  const add = (what: string, thing: unknown) => found.add(what + JSON.stringify(thing));
  const types = op.types as Record<string, any>[];
  /** The types with something in them that the API names or writes in another way. */
  const changed = new Set<number>();
  for (let size = -1; size < changed.size;) {
    size = changed.size;
    for (const [i, { members = [], arms = [], item, dictionary }] of types.entries())
      if (
        dictionary !== undefined ||
        members.some(
          (m: any) => m.key !== m.wire || m.stringly || types[m.of]!.default !== undefined,
        ) ||
        [...members.map((m: any) => m.of), ...arms, item].some((n: number) => changed.has(n))
      )
        changed.add(i);
  }
  /** A type without what is inside it. */
  const outside = ({ members, arms, item, id, cases, ...type }: Record<string, any>) => ({
    ...(like(type) as object),
    ...{ item: item !== undefined && types[item]!.kind, members: !!members?.length },
    ...{ arms: like(arms) },
  });
  const { uri: _uri, ...http } = op.http as Record<string, any>;
  add("http ", like(http));
  add("retries ", like((op as any).retries));
  // An empty body is sent with some methods and not with others. A body's type can come from
  // the operation, from a header the caller sets, or from what kind of body it is.
  const members: Record<string, any>[] = types[op.input]!.members ?? [];
  const sent = members.filter((m) => /Body|File/.test(m.at ?? "Body"));
  const places = [...new Set(sent.map((m) => (m.binary ? "binary" : (m.at ?? "Body"))))].sort();
  const typed = members.some((m) => m.at === "Header" && m.name === "content-type");
  const empty = sent.every((m) => m.optional);
  add("sends ", [http.method, http.content_type, !!http.body_media_type, places, typed, empty]);
  for (const names of op.dictionaries) add("dictionary ", like(names));
  for (const [i, type] of types.entries()) {
    const role = i === op.input ? "input " : i === op.output ? "output " : "type ";
    add(role, outside(type));
    if (type.item !== undefined) add(role + "of ", [type.kind, outside(types[type.item]!)]);
    // Two alternatives can only be told apart by what they have in common.
    if (type.arms) {
      const keys = type.arms.map(
        (arm: number) => types[arm]!.members?.map((m: any) => m.key) ?? [],
      );
      const shared = keys.some((a: string[], n: number) =>
        keys.slice(n + 1).some((b: string[]) => a.some((key) => b.includes(key))),
      );
      const inside = (arm: number) => [types[arm]!.kind, changed.has(arm)];
      add("arms ", [shared, type.arms.slice(0, 3).map(inside)]);
    }
    if (type.cases) add("cases ", like(type.cases));
    for (const m of type.members ?? []) {
      const { key, wire, of, ...rest } = m;
      add("member ", [role, like(rest), key !== wire, outside(types[of]!)]);
    }
  }
  for (const { tag, matchers, ...error } of op.errors as Record<string, any>[]) {
    add("error ", like({ ...error, body: error.body !== undefined }));
    for (const matcher of matchers) add("matcher ", like(matcher));
  }
  for (const { looks } of rivals(op)) add("rivals ", looks);
  return found;
}

export function few<T>(all: T[], describe: (one: T) => Described): T[] {
  const left = all.map((one) => ({ one, kinds: kinds(describe(one)) }));
  const chosen: T[] = [];
  for (;;) {
    left.sort((a, b) => b.kinds.size - a.kinds.size);
    const next = left.shift();
    if (!next?.kinds.size) return chosen;
    chosen.push(next.one);
    for (const other of left) for (const kind of next.kinds) other.kinds.delete(kind);
  }
}
