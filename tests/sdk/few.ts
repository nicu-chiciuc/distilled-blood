// A few operations that have, between them, every kind of thing all of them have.
import type { Described } from "../../src/describe.ts";

function kinds(op: Described) {
  const found = new Set<string>();
  const { method: _method, uri: _uri, ...http } = op.http as Record<string, unknown>;
  const add = (what: string, thing: object) => found.add(what + JSON.stringify(thing));
  add("http ", http);
  for (const type of op.types as Record<string, any>[]) {
    const { kind, nullable, sensitive, dictionary, item, arms } = type;
    const has = {
      dictionary: dictionary !== undefined,
      item: item !== undefined,
      arms: arms?.length,
    };
    add("type ", { kind, nullable, sensitive, ...has });
    for (const m of type.members ?? []) {
      const { key, wire, of, name, ...rest } = m;
      add("member ", { ...rest, renamed: key !== wire, of: op.types[of]!.kind });
    }
  }
  for (const error of op.errors as Record<string, any>[]) {
    add("error ", { retry: error.retry, statuses: error.statuses.length > 0, body: !!error.body });
    for (const { status, code, message, body, headers } of error.matchers)
      add("matcher ", {
        ...{ status: !!status, code: !!code, message: message && Object.keys(message) },
        ...{ body: body.map((b: any) => Object.keys(b)), headers: headers.length },
      });
  }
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
