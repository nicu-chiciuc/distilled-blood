// What Distilled's TypeScript declarations say beyond its schemas.
//
// A schema leaves a value open wherever it only passes it through, such as "a string or a
// list of strings". The type beside it still says which, and carries the documentation.
// The engine never needs this. It is for the types a Blood caller sees.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseSync } from "oxc-parser";
import type { Described, Member, Type } from "./describe.ts";

type Node = any;
interface Module {
  /** Interfaces, type aliases and classes by name. */
  types: Map<string, Node>;
  /** Names from other files of the SDK. */
  imports: Map<string, { file: string; name: string }>;
  /** The type written on each exported constant. */
  constants: Map<string, Node>;
  docs: Map<number, string>;
}
interface At {
  node: Node;
  module: Module;
}

const modules = new Map<string, Module>();
function read(file: string): Module {
  const known = modules.get(file);
  if (known) return known;
  const text = readFileSync(file, "utf8");
  const { program, comments } = parseSync(file, text);
  const module: Module = {
    types: new Map(),
    imports: new Map(),
    constants: new Map(),
    docs: new Map(),
  };
  modules.set(file, module);
  for (const c of comments) {
    if (c.type !== "Block" || !c.value.startsWith("*")) continue;
    // A comment belongs to whatever starts right after it.
    const next = c.end + text.slice(c.end).search(/\S/);
    const lines = c.value
      .slice(1)
      .split("\n")
      .map((l) => l.replace(/^\s*\* ?/, "").trimEnd());
    module.docs.set(next, lines.join("\n").trim());
  }
  for (const statement of program.body as Node[]) {
    if (statement.type === "ImportDeclaration" && statement.source.value.startsWith(".")) {
      for (const s of statement.specifiers)
        if (s.type === "ImportSpecifier")
          module.imports.set(s.local.name, {
            file: join(dirname(file), statement.source.value),
            name: s.imported.name,
          });
      continue;
    }
    const node = statement.declaration ?? statement;
    if (node.type === "TSInterfaceDeclaration" || node.type === "TSTypeAliasDeclaration")
      module.types.set(node.id.name, node);
    if (node.type === "VariableDeclaration")
      for (const d of node.declarations) {
        const type = d.id.typeAnnotation?.typeAnnotation;
        if (type) module.constants.set(d.id.name, { ...type, docsAt: statement.start });
      }
  }
  return module;
}

/** Follow names until something is written out. */
function follow({ node, module }: At, left = 50): At {
  if (left === 0) return { node, module };
  if (node.type === "TSParenthesizedType")
    return follow({ node: node.typeAnnotation, module }, left - 1);
  if (node.type === "TSTypeAliasDeclaration")
    return follow({ node: node.typeAnnotation, module }, left - 1);
  if (node.type === "TSTypeReference" && node.typeName.type === "Identifier") {
    const name = node.typeName.name;
    const own = module.types.get(name);
    if (own) return follow({ node: own, module }, left - 1);
    const from = module.imports.get(name);
    const other = from && read(from.file);
    const found = other?.types.get(from!.name);
    if (found) return follow({ node: found, module: other! }, left - 1);
  }
  return { node, module };
}

/** The alternatives of a type, without `undefined` and `null`. */
function alternatives(at: At): { arms: At[]; nullable: boolean } {
  const { node, module } = follow(at);
  if (node.type !== "TSUnionType")
    return node.type === "TSNullKeyword" || node.type === "TSUndefinedKeyword"
      ? { arms: [], nullable: node.type === "TSNullKeyword" }
      : {
          arms: [{ node: named(at) ?? node, module: named(at) ? at.module : module }],
          nullable: false,
        };
  const each = node.types.map((t: Node) => alternatives({ node: t, module }));
  return { arms: each.flatMap((e: any) => e.arms), nullable: each.some((e: any) => e.nullable) };
}
const named = ({ node }: At) => (node.type === "TSTypeReference" ? node : undefined);
const nameOf = ({ node }: At): string | undefined =>
  node.type === "TSTypeReference" && node.typeName.type === "Identifier"
    ? node.typeName.name
    : undefined;

/** The one type left once null and undefined are gone. */
function only(at: At): At | undefined {
  const { arms } = alternatives(at);
  return arms.length === 1 ? arms[0] : undefined;
}

function element(at: At): At | undefined {
  const { node, module } = follow(at);
  if (node.type === "TSArrayType") return { node: node.elementType, module };
  if (node.type === "TSTypeOperator") return element({ node: node.typeAnnotation, module });
  if (/^(Readonly)?Array$/.test(nameOf({ node, module }) ?? ""))
    return { node: node.typeArguments.params[0], module };
  return undefined;
}

function entries(at: At): At | undefined {
  const { node, module } = follow(at);
  if (nameOf({ node, module }) === "Record") return { node: node.typeArguments.params[1], module };
  for (const m of members({ node, module }))
    if (m.type === "TSIndexSignature") return { node: m.typeAnnotation.typeAnnotation, module };
  return undefined;
}

const members = ({ node }: At): Node[] =>
  node.type === "TSInterfaceDeclaration"
    ? node.body.body
    : node.type === "TSTypeLiteral"
      ? node.members
      : [];

interface Property {
  type: At;
  optional: boolean;
  doc?: string;
}
function properties(at: At): Map<string, Property> {
  const target = follow(at);
  const out = new Map<string, Property>();
  for (const m of members(target)) {
    if (m.type !== "TSPropertySignature" || !m.typeAnnotation) continue;
    out.set(m.key.name ?? String(m.key.value), {
      type: { node: m.typeAnnotation.typeAnnotation, module: target.module },
      optional: m.optional,
      doc: target.module.docs.get(m.start),
    });
  }
  return out;
}

/** The same operation with its open values given the types Distilled declares for them. */
export function declare(
  op: Described,
  file: string,
  constant: string,
): Described & { doc?: string } {
  const module = read(file);
  const annotation = module.constants.get(constant);
  const [input, output] = annotation?.typeArguments?.params ?? [];
  if (!input || !output) return op;
  const types: Type[] = [];
  const memo = new Map<string, number>();
  const ids = new Map<Node, number>();
  const id = (node: Node) => ids.get(node) ?? (ids.set(node, ids.size), ids.size - 1);

  function add(type: Type) {
    types.push(type);
    return types.length - 1;
  }

  /** A described type, beside its declaration when there is one. */
  function walk(position: number, at: At | undefined): number {
    const key = position + ":" + (at ? id(follow(at).node) : "");
    const seen = memo.get(key);
    if (seen !== undefined) return seen;
    const type = op.types[position]!;
    if (type.kind === "Unknown" && !type.sensitive && at) {
      const read = written(at);
      const nullable = types[read]!.nullable || type.nullable;
      types[read] = { ...types[read]!, nullable, bare: type.bare };
      memo.set(key, read);
      return read;
    }
    const mine = add({ ...type });
    memo.set(key, mine);
    const one = at && only(at);
    const declared = one ? properties(one) : new Map<string, Property>();
    if (type.members)
      types[mine]!.members = type.members.map((m): Member => {
        const p = declared.get(m.key);
        return { ...m, of: walk(m.of, p?.type), ...(p?.doc ? { doc: p.doc } : {}) };
      });
    if (type.item !== undefined)
      types[mine]!.item = walk(type.item, one && (element(one) ?? entries(one)));
    if (type.arms) types[mine]!.arms = type.arms.map((arm) => walk(arm, undefined));
    return mine;
  }

  /** A declaration on its own, for a value the schema leaves open. */
  function written(at: At): number {
    const key = "ts:" + id(follow(at).node);
    const seen = memo.get(key);
    if (seen !== undefined) return seen;
    const mine = add({ kind: "Unknown" });
    memo.set(key, mine);
    const { arms, nullable } = alternatives(at);
    types[mine] = { ...(arms.length === 1 ? single(arms[0]!) : union(arms)), nullable };
    return mine;
  }
  function union(arms: At[]): Type {
    if (!arms.length) return { kind: "Unknown" };
    return { kind: "Union", arms: arms.map((arm) => written(arm)) };
  }
  function single(at: At): Type {
    const { node, module } = follow(at);
    const of = element(at);
    if (of) return { kind: "List", item: written(of) };
    switch (node.type) {
      case "TSStringKeyword":
        return { kind: "Text" };
      case "TSNumberKeyword":
        return { kind: "Number" };
      case "TSBooleanKeyword":
        return { kind: "Boolean" };
      case "TSLiteralType":
        return { kind: "Other", one_of: [node.literal.value] };
      case "TSIntersectionType":
        // `string & {}` keeps a list of known strings open.
        return node.types[0].type === "TSStringKeyword" ? { kind: "Text" } : { kind: "Unknown" };
      case "TSInterfaceDeclaration":
      case "TSTypeLiteral": {
        const each = [...properties({ node, module })];
        const rest = entries({ node, module });
        const name = nameOf(at);
        return {
          kind: "Struct",
          ...(name ? { id: name } : {}),
          members: each.map(([key, p]) => ({
            key,
            wire: key,
            of: written(p.type),
            optional: p.optional,
            ...(p.doc ? { doc: p.doc } : {}),
          })),
          ...(rest ? { item: written(rest) } : {}),
        };
      }
      default: {
        const rest = entries({ node, module });
        return rest ? { kind: "Struct", members: [], item: written(rest) } : { kind: "Unknown" };
      }
    }
  }

  return {
    ...op,
    input: walk(op.input, { node: input, module }),
    output: walk(op.output, { node: output, module }),
    types,
    doc: module.docs.get(annotation.docsAt),
  };
}
