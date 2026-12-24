// Write the Blood declarations of an SDK: its types, its errors and one line per
// operation. Everything an operation does is in its data and in the engine, so nothing
// here may ever produce logic.
import { createHash } from "node:crypto";
import type { Described, ErrorClass, Type } from "./describe.ts";
import type { Published } from "./operations.ts";
import { Undescribed } from "./describe.ts";

// Blood's keywords, from its tokenizer (compiler/syntax/parse/token/kinds.blood).
const reserved = new Set(
  (
    "all as assert break buf bundle catch const continue copy default defer dyn else " +
    "ensures enum errdefer extern fail fails false fn for fork from if impl in is layer " +
    "let linear loop match move mut namespace needs priv prop provide pub quote race " +
    "race_ok recur region requires return scope self service shareable simd struct test " +
    "trait true try type view where while with_timeout"
  ).split(" "),
);
const words = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
/** Blood allows 128 bytes. A cut name that clashes gets a number like any other. */
const short = (name: string) => name.slice(0, 100);
const pascal = (name: string) => {
  const joined = words(name)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");
  return short(/^[A-Z]/.test(joined) ? joined : "N" + joined);
};
const snake = (name: string) => {
  const joined = words(name)
    .map((w) => w.toLowerCase())
    .join("_");
  return short(/^[a-z]/.test(joined) ? joined : "n" + joined);
};
const field = (name: string) => (reserved.has(name) ? "r#" + name : name);
const quote = (text: string) => JSON.stringify(text).replaceAll("$", "$$$$");

export interface Emitted {
  namespace: string;
  /** Types, errors and functions. */
  api: string;
  /** The operations as data. */
  data: string;
  refused: { name: string; why: string }[];
  /** Each function that was written, with the type it takes. */
  written: { operation: Published; function: string; input: string }[];
}

/** An SDK's declarations: one namespace, or one per service when it has several. */
export function emit(sdk: string, operations: readonly Published[]): Emitted[] {
  const root = sdk.replaceAll("-", "_");
  const services = Map.groupBy(operations, (o) => o.service);
  return [...services].map(([service, own]) =>
    emitService(root, services.size === 1 ? root : `${root}.${field(snake(service))}`, own),
  );
}

function emitService(root: string, namespace: string, operations: readonly Published[]): Emitted {
  const above = namespace === root ? "" : root + ".";
  const declared = new Map<string, string>();
  // Which shape has each name. Blood's own names are taken from the start.
  const owners = new Map(
    ["Option", "Result", "Vec", "Map", "Set", "Ordering"].map((name) => [name, "Blood"]),
  );
  const functionNames = new Set<string>();
  const functions: string[] = [];
  const data: string[] = [];
  const refused: Emitted["refused"] = [];
  const written: Emitted["written"] = [];

  for (const operation of operations) {
    const { name } = operation;
    try {
      const op = operation.describe();
      const seen = operation.declare();
      const added = new Map<string, string>();
      // Two operations can differ only in capitals.
      let own = snake(name);
      for (let n = 2; functionNames.has(own); n++) own = `${snake(name)}_${n}`;
      const constant = own.toUpperCase();
      const input = named(seen, seen.input, pascal(own) + "Request", "in", added);
      const output = named(seen, seen.output, pascal(own) + "Response", "out", added);
      const error = errors(op.errors, pascal(own) + "Error", added);
      functionNames.add(own);
      for (const [key, text] of added) declared.set(key, text);
      const types = op.types.map(({ id: _, ...type }) => type);
      const json = quote(JSON.stringify({ ...op, name, types }));
      data.push(`const ${constant}: distilled.Operation = distilled.described(${json})`);
      written.push({ operation, function: field(own), input });
      functions.push(
        `${docs(seen.doc, "")}pub fn ${field(own)}(input: ${input}) -> ${output}
    needs { ${above}Credentials, distilled.Calls } fails { ${error}, distilled.CallError } {
    provide { ${above}Api } { (distilled.call<${input}, ${output}, ${error}>(${constant}, input)?)? }
}`,
      );
    } catch (error) {
      if (!(error instanceof Undescribed)) throw error;
      refused.push({ name, why: error.message });
    }
  }

  /** The Blood type at a position, declaring what it needs on the way. */
  function named(
    op: Described,
    root: number,
    suggested: string,
    way: "in" | "out",
    added: Map<string, string>,
  ): string {
    const names = new Map<number, string>();
    const shapeOf = shapes(op.types);

    function visit(at: number, suggestion: string): string {
      const type = op.types[at]!;
      const inner = bare(type, at, suggestion);
      return type.nullable && at !== root ? option(inner) : inner;
    }
    function bare(type: Type, at: number, suggestion: string): string {
      if (type.bytes) throw new Undescribed("a download");
      if (type.sensitive) {
        const text = (t: Type): boolean =>
          t.kind === "Text" || (t.kind === "Union" && t.arms!.every((arm) => text(op.types[arm]!)));
        if (text(type)) return "distilled.Secret";
        throw new Undescribed("a secret that isn't text");
      }
      switch (type.kind) {
        case "Text":
          return "str";
        case "Number":
          return type.whole ? "i64" : "f64";
        case "Boolean":
          return "bool";
        case "List":
          return `Vec<${type.item === undefined ? "std.json.Value" : visit(type.item, suggestion + "Item")}>`;
        case "Union":
          return union(type, suggestion);
        case "Struct":
          break;
        case "Other":
          return literal([type]) ?? "std.json.Value";
        default:
          return "std.json.Value";
      }
      const members = type.members ?? [];
      if (type.item !== undefined)
        return members.length
          ? "std.json.Value"
          : `Map<str, ${visit(type.item, suggestion + "Value")}>`;
      const seen = names.get(at);
      if (seen) return seen;
      // Blood 0.0.22 stops deriving JSON somewhere past 225 members.
      if (members.length > 200) throw new Undescribed("a type with over 200 members");
      // Two different shapes can carry one name, and one shape can be reached many ways. So a
      // name belongs to a shape, and the next shape that wants it gets a number.
      const base = pascal(typeof type.id === "string" ? type.id : suggestion);
      const shape = way + shapeOf[at]!;
      let name = base;
      for (let n = 2; (owners.get(name) ?? shape) !== shape; n++) name = base + n;
      owners.set(name, shape);
      names.set(at, name);
      if (!added.has(name) && !declared.has(name)) {
        added.set(name, "");
        added.set(name, struct(name, members));
      }
      return name;
    }
    function struct(name: string, members: NonNullable<Type["members"]>) {
      const used = new Set<string>();
      const lines = members.map((m) => {
        let id = snake(m.key);
        while (used.has(id)) id += "_";
        used.add(id);
        const target = op.types[m.of]!;
        const value = visit(m.of, name + pascal(m.key));
        const absent = m.optional || m.token !== undefined;
        // An input can leave a member out or send null, and the two mean different things.
        const type = !absent || (target.nullable && way === "out") ? value : option(value);
        const args = [
          ...(absent && way === "in" ? ["omit_empty: true"] : []),
          ...(id === m.key ? [] : [`rename: ${quote(m.key)}`]),
        ];
        return (
          docs(m.doc, "    ") +
          (args.length ? `    @std.Json(${args.join(", ")})\n` : "") +
          `    pub ${field(id)}: ${type}${type.startsWith("Option<") ? " = .None" : ""},`
        );
      });
      return `@derive(std.Json)\npub struct ${name} {${lines.length ? `\n${lines.join("\n")}\n` : ""}}`;
    }
    function union(type: Type, suggestion: string) {
      const arms = type.arms!.map((arm) => op.types[arm]!);
      const same = literal(arms);
      if (same) return same;
      if (type.arms!.length === 1) return visit(type.arms![0]!, suggestion);
      // Only alternatives that JSON itself tells apart. Two objects, for instance, can fit
      // the same value, and picking the wrong one would lose members.
      const kinds = arms.map(kind);
      if (kinds.includes(undefined) || new Set(kinds).size < kinds.length || kinds.length > 3)
        return "std.json.Value";
      const each = type.arms!.map((arm, i) =>
        visit(arm, suggestion + ["First", "Second", "Third"][i]),
      );
      return `distilled.OneOf${kinds.length === 3 ? "3" : ""}<${each.join(", ")}>`;
    }
    return visit(root, suggested);
  }

  return {
    namespace,
    api: file(namespace, [...declared.values(), ...functions]),
    data: file(namespace, data),
    refused,
    written,
  };
}

const docs = (text: unknown, indent: string) =>
  typeof text === "string" && text
    ? text
        .split("\n")
        .map((line) => `${indent}/// ${line}`.trimEnd() + "\n")
        .join("")
    : "";
const option = (type: string) => `Option<${type}>`;

/**
 * One text per type, the same for two types whose declarations would be the same. Types
 * can contain themselves, so each round folds in the round before instead of recursing.
 */
function shapes(types: Type[]): string[] {
  const local = types.map(({ kind, id, nullable, sensitive, whole, one_of, members }) =>
    JSON.stringify([
      [kind, id, nullable, sensitive, whole, literal([{ kind, one_of }])],
      members?.map((m) => [m.key, m.optional, m.token]),
    ]),
  );
  const inside = types.map((t) => [
    ...(t.item === undefined ? [] : [t.item]),
    ...(t.arms ?? []),
    ...(t.members ?? []).map((m) => m.of),
  ]);
  let now = local.map(hash);
  for (let round = 0; round < 64; round++)
    now = local.map((text, at) => hash(text + inside[at]!.map((next) => now[next]).join()));
  return now;
}
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

const kind = (type: Type) =>
  type.nullable || type.sensitive
    ? undefined
    : { Text: "string", Number: "number", Boolean: "boolean", List: "list", Struct: "object" }[
        type.kind
      ];

/** Known values are open: a server may add one, so they stay the type they are written in. */
function literal(types: Type[]) {
  const values = types.flatMap((t) =>
    t.kind === "Text" ? [""] : t.kind === "Other" ? (t.one_of ?? [{}]) : [{}],
  );
  const kinds = new Set(values.map((v) => typeof v));
  if (kinds.size !== 1) return undefined;
  const number = values.every((v) => Number.isInteger(v)) ? "i64" : "f64";
  return { string: "str", number, boolean: "bool" }[[...kinds][0] as string];
}

function errors(classes: ErrorClass[], name: string, added: Map<string, string>) {
  const variants = new Map<string, string>();
  for (const { tag, fields } of classes) {
    // The body and headers of a failure are the engine's, and `message` every error has.
    const extra = fields.filter(
      (f) => !["message", "body", "headers", "code", "retryAfter"].includes(f),
    );
    const more = extra.map((f) => {
      const id = snake(f);
      const renamed = id === f ? "" : `@std.Json(rename: ${quote(f)}) `;
      return `, ${renamed}${field(id)}: Option<std.json.Value> = .None`;
    });
    if (pascal(tag) !== tag) throw new Undescribed("an error named " + tag);
    variants.set(tag, `    ${tag} { message: str${more.join("")} },`);
  }
  added.set(
    name,
    `@derive(std.Json)\n@std.Json(tag: "_tag")\npub enum ${name} {\n${[...variants.values()].join("\n")}\n}`,
  );
  return name;
}

const file = (namespace: string, parts: string[]) =>
  `// Written by src/generate.ts from Distilled. Do not edit.\nnamespace ${namespace}\n\n${parts.join("\n\n")}\n`;
