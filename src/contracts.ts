// Derive Blood JSON types from the TypeScript a Distilled service module ships.
// Property names are the SDK's own, so a TypeScript adapter can pass the decoded
// input straight to the operation. Every type that cannot be represented without
// losing data stays a std.json.Value and is listed in `fallbacks`.
import { parseSync } from "oxc-parser";

export interface Contract {
  name: string;
  kind: string;
  code: string;
  input: string;
  output: string;
  fallbacks: string[];
}

type Node = any;
type Prop = { key: string; optional: boolean; type: Node };
type Shape = { props: Map<string, Prop>; index?: Node };
type Struct = { name: string; path: string; props: Prop[] };
// `struct` names the generated type held by value, used to reject infinitely sized types.
type Ref = { type: string; optional?: boolean; nullable?: boolean; struct?: string };

const value = "std.json.Value";
// Per direction of an operation. Types are visited breadth first, so the budget
// is spent on the outermost fields and deeper ones degrade to raw JSON.
const maxStructs = 12;
const maxFields = 120;
// Blood's std.Json derive exceeds its compile-time step budget near 100 fields.
const maxStructFields = 80;

const scalars: Record<string, string> = {
  TSStringKeyword: "str",
  TSTemplateLiteralType: "str",
  TSNumberKeyword: "f64",
  TSBooleanKeyword: "bool",
};

// Per-call options generated modules import and intersect with the request.
const callOptions: Record<string, [string, string]> = {
  RegionInput: ["region", "TSStringKeyword"],
  MaxMessageBytesInput: ["maxMessageBytes", "TSNumberKeyword"],
  NamespaceInput: ["namespace", "TSStringKeyword"],
  SandboxInput: ["sandboxId", "TSStringKeyword"],
};

class Unsupported extends Error {}

const label = (s: string) =>
  s.replace(/[^A-Za-z0-9]+/g, "_").replace(/(?:^|_)([a-z])/g, (_, c) => c.toUpperCase());

function typeName(node: Node): string {
  if (node.type === "Identifier") return node.name;
  if (node.type === "TSQualifiedName") return typeName(node.left) + "." + node.right.name;
  if (node.type === "MemberExpression") return typeName(node.object) + "." + node.property.name;
  return node.type;
}

const args = (node: Node): Node[] => node.typeArguments?.params ?? [];
const isEmptyObject = (n: Node) => n.type === "TSTypeLiteral" && !n.members.length;

export function contracts(filename: string, source: string): Contract[] {
  const parsed = parseSync(filename, source, { lang: "ts" });
  if (parsed.errors.length) throw new Error(filename + ": " + parsed.errors[0]!.message);
  const types = new Map<string, Node>();
  const constants = new Map<string, Node>();
  const exported: Array<[string, string]> = [];
  for (const statement of parsed.program.body as Node[]) {
    const isExport = statement.type === "ExportNamedDeclaration";
    const d = isExport ? statement.declaration : statement;
    if (isExport && !d && !statement.source)
      for (const s of statement.specifiers)
        exported.push([s.exported.name ?? s.exported.value, s.local.name]);
    if (d?.type === "TSInterfaceDeclaration" || d?.type === "TSTypeAliasDeclaration") {
      // Merged interfaces would need both bodies. Mark them unsupported instead.
      types.set(d.id.name, types.has(d.id.name) ? { type: "MergedDeclaration" } : d);
    } else if (d?.type === "VariableDeclaration") {
      for (const v of d.declarations) {
        if (v.id.type !== "Identifier") continue;
        constants.set(v.id.name, v.id.typeAnnotation?.typeAnnotation);
        if (isExport) exported.push([v.id.name, v.id.name]);
      }
    }
  }

  const names = new Set<string>();
  const unique = (base: string) => {
    // Blood identifiers are limited to 128 bytes.
    const short = base.slice(0, 110);
    let name = short;
    for (let i = 2; names.has(name); i++) name = short + "_" + i;
    names.add(name);
    return name;
  };

  const result: Contract[] = [];
  for (const [name, local] of exported) {
    const declared = constants.get(local);
    // Overloads are written as an intersection. The first signature is the
    // general one, but its output only holds for some inputs.
    const overloaded = declared?.type === "TSIntersectionType";
    const annotation = overloaded ? declared.types[0] : declared;
    if (annotation?.type !== "TSTypeReference") continue;
    const kind = /^API\.(\w*OperationMethod)$/.exec(typeName(annotation.typeName))?.[1];
    const [input, output] = args(annotation);
    if (!kind || !input || !output) continue;
    const prefix = label(name).replace(/^(?=[^A-Za-z])/, "Op");
    const code: string[] = [];
    const fallbacks = new Set<string>(overloaded ? ["output: overloaded"] : []);
    result.push({
      name,
      kind,
      input: derive(input, prefix + "Input", true, code, fallbacks),
      output: overloaded ? value : derive(output, prefix + "Output", false, code, fallbacks),
      code: code.join("\n\n"),
      fallbacks: [...fallbacks],
    });
  }
  return result;

  // Follow local aliases to a structural node. Interfaces stay references.
  function resolve(node: Node, seen = new Set<string>()): Node {
    if (node.type === "Deferred") return resolve(node.get(), seen);
    if (node.type === "TSParenthesizedType") return resolve(node.typeAnnotation, seen);
    if (node.type === "TSTypeOperator" && node.operator === "readonly")
      return resolve(node.typeAnnotation, seen);
    if (node.type !== "TSTypeReference") return node;
    const name = typeName(node.typeName);
    if (name === "Readonly" && !types.has(name) && args(node)[0])
      return resolve(args(node)[0], seen);
    const d = types.get(name);
    if (d?.type !== "TSTypeAliasDeclaration" || d.typeParameters) return node;
    if (seen.has(name)) throw new Unsupported("recursive alias " + name);
    return resolve(d.typeAnnotation, seen.add(name));
  }

  function arms(node: Node, seen = new Set<Node>()): Node[] {
    const n = resolve(node);
    if (n.type !== "TSUnionType") return [n];
    if (seen.has(n)) throw new Unsupported("recursive union");
    seen.add(n);
    const result = n.types.flatMap((t: Node) => arms(t, seen));
    seen.delete(n);
    return result;
  }

  function members(list: Node[]): Shape {
    const shape: Shape = { props: new Map() };
    for (const m of list) {
      if (m.type === "TSIndexSignature") {
        const key = m.parameters?.[0]?.typeAnnotation?.typeAnnotation;
        if (shape.index || key?.type !== "TSStringKeyword")
          throw new Unsupported("index signature");
        shape.index = m.typeAnnotation.typeAnnotation;
        continue;
      }
      const key = m.key?.name ?? m.key?.value;
      if (m.type !== "TSPropertySignature" || m.computed || key === undefined || !m.typeAnnotation)
        throw new Unsupported("member " + m.type);
      const prop = {
        key: String(key),
        optional: !!m.optional,
        type: m.typeAnnotation.typeAnnotation,
      };
      shape.props.set(prop.key, prop);
    }
    return shape;
  }

  // `Item & { id: string }` narrows a property of Item, usually to make it required.
  function both(a: Node, b: Node): Node {
    const empty = ["TSUndefinedKeyword", "TSNullKeyword"];
    return { type: "Deferred", get: narrow };
    function narrow(): Node {
      const [left, right] = [arms(a), arms(b)];
      const shared = left.filter(
        (n) => empty.includes(n.type) && right.some((r) => r.type === n.type),
      );
      const [l, r] = [left, right].map((list) => list.filter((n) => !empty.includes(n.type)));
      const kinds = new Set([...l!, ...r!].map(scalar));
      let type: Node;
      if (kinds.size === 1 && !kinds.has(undefined)) type = { type: scalarNode(l![0]) };
      else if (l!.length === 1 && r!.length === 1 && kinds.size === 1) {
        const items = [item(l![0]), item(r![0])];
        if (items[0] && items[1])
          type = { type: "TSArrayType", elementType: both(items[0], items[1]) };
        else if (!items[0] && !items[1])
          type = { type: "TSIntersectionType", types: [l![0], r![0]] };
      }
      if (!type) throw new Unsupported("overlapping intersection");
      return shared.length ? { type: "TSUnionType", types: [type, ...shared] } : type;
    }
  }

  function scalar(n: Node): string | undefined {
    if (n.type === "TSLiteralType") {
      const l = n.literal;
      if (l.type === "TemplateLiteral") return "str";
      if (l.type === "UnaryExpression") return "f64";
      return ({ string: "str", number: "f64", boolean: "bool" } as Record<string, string>)[
        typeof l.value
      ];
    }
    // `string & {}` keeps editor completion for open enums.
    if (n.type === "TSIntersectionType" && n.types.some(isEmptyObject)) {
      const rest = n.types.filter((t: Node) => !isEmptyObject(t));
      return rest.length === 1 ? scalar(resolve(rest[0])) : undefined;
    }
    return scalars[n.type];
  }

  function scalarNode(n: Node): string {
    return Object.keys(scalars).find((k) => scalars[k] === scalar(n))!;
  }

  function item(n: Node): Node | undefined {
    if (n.type === "TSArrayType") return n.elementType;
    if (n.type !== "TSTypeReference") return;
    const name = typeName(n.typeName);
    if (!types.has(name) && ["Array", "ReadonlyArray"].includes(name)) return args(n)[0];
  }

  function merge(shapes: Shape[], override: boolean): Shape {
    const out: Shape = { props: new Map() };
    for (const s of shapes) {
      if (s.index) {
        if (out.index) throw new Unsupported("multiple index signatures");
        out.index = s.index;
      }
      for (const [key, p] of s.props) {
        const other = override ? undefined : out.props.get(key);
        out.props.set(
          key,
          other
            ? { key, optional: other.optional && p.optional, type: both(other.type, p.type) }
            : p,
        );
      }
    }
    return out;
  }

  function reference(name: string, params: Node[], seen: Set<string>): Shape {
    const d = types.get(name);
    if (d?.type === "TSInterfaceDeclaration" && !d.typeParameters) {
      if (seen.has(name)) throw new Unsupported("recursive heritage");
      const within = new Set(seen).add(name);
      const parents = (d.extends ?? []).map((e: Node) =>
        reference(typeName(e.expression), args(e), within),
      );
      return merge([...parents, members(d.body.body)], true);
    }
    if (d?.type === "TSTypeAliasDeclaration" && !d.typeParameters)
      return object(d.typeAnnotation, new Set(seen).add(name));
    if (d) throw new Unsupported("generic or merged type " + name);
    const option = callOptions[name];
    if (option) {
      const [key, type] = option;
      return { props: new Map([[key, { key, optional: true, type: { type } }]]) };
    }
    if ((name === "Omit" || name === "Pick") && params.length === 2) {
      const base = object(params[0], seen);
      if (base.index) throw new Unsupported(name + " of an open object");
      const keys = new Set(
        arms(params[1]).map((k) => {
          if (k.type !== "TSLiteralType" || typeof k.literal.value !== "string")
            throw new Unsupported(name + " with computed keys");
          return k.literal.value as string;
        }),
      );
      const props = [...base.props].filter(([k]) => keys.has(k) === (name === "Pick"));
      return { props: new Map(props) };
    }
    if (name === "Partial" && params[0]) {
      const base = object(params[0], seen);
      return {
        ...base,
        props: new Map([...base.props].map(([k, p]) => [k, { ...p, optional: true }])),
      };
    }
    if (name === "Record" && params.length === 2 && resolve(params[0]).type === "TSStringKeyword")
      return { props: new Map(), index: params[1] };
    throw new Unsupported("type " + name);
  }

  function object(node: Node, seen = new Set<string>()): Shape {
    const n = resolve(node);
    if (n.type === "TSTypeLiteral") return members(n.members);
    if (n.type === "TSTypeReference") return reference(typeName(n.typeName), args(n), seen);
    if (n.type === "TSIntersectionType") {
      const shapes = n.types.map((t: Node) => ({ t: resolve(t), shape: object(t, seen) }));
      // A request that already has a `region` keeps its own declaration.
      const own = shapes.filter((s: Node) => !callOptions[s.t.typeName?.name]);
      const options = shapes.filter((s: Node) => callOptions[s.t.typeName?.name]);
      const base = merge(
        own.map((s: Node) => s.shape),
        false,
      );
      for (const { shape } of options)
        for (const [key, p] of shape.props) if (!base.props.has(key)) base.props.set(key, p);
      return base;
    }
    throw new Unsupported(n.type);
  }

  // `{ S: string; N?: undefined } | { S?: undefined; N: string }`: at most one
  // arm defines each key, so one struct of optional fields holds every variant.
  function oneOf(list: Node[]): Shape | undefined {
    if (list.length < 2 || list.some((n) => n.type !== "TSTypeLiteral")) return;
    const shapes = list.map((n) => members(n.members));
    const keys = [...shapes[0]!.props.keys()];
    const props = new Map<string, Prop>();
    for (const s of shapes) {
      if (s.index || s.props.size !== keys.length || keys.some((k) => !s.props.has(k))) return;
      const defined = [...s.props.values()].filter((p) => p.type.type !== "TSUndefinedKeyword");
      if (defined.length !== 1 || props.has(defined[0]!.key)) return;
      props.set(defined[0]!.key, { ...defined[0]!, optional: true });
    }
    return { props };
  }

  function derive(
    root: Node,
    prefix: string,
    input: boolean,
    code: string[],
    fallbacks: Set<string>,
  ): string {
    const structs = new Map<Node, Struct>();
    const queue: Struct[] = [];
    const holds = new Map<string, Set<string>>();
    let fields = 0;

    const raw = (path: string, reason: string): Ref => {
      fallbacks.add(path + ": " + reason);
      return { type: value };
    };

    function reaches(from: string, to: string, seen = new Set<string>()): boolean {
      if (from === to) return true;
      if (seen.has(from)) return false;
      seen.add(from);
      return [...(holds.get(from) ?? [])].some((next) => reaches(next, to, seen));
    }

    function struct(identity: Node, shape: Shape, path: string, hint: string): Ref {
      const known = structs.get(identity);
      if (known) return { type: known.name, struct: known.name };
      if (shape.index) {
        if (shape.props.size) return raw(path, "open object");
        return { type: `Map<str, ${element(shape.index, path + "{}", hint + "Value")}>` };
      }
      const props = [...shape.props.values()].filter(
        (p) => !(p.optional && ["TSUndefinedKeyword", "TSNeverKeyword"].includes(p.type.type)),
      );
      if (!props.length) return raw(path, "empty object");
      if (props.some((p) => !/^[\x20-\x7e]+$/.test(p.key))) return raw(path, "property name");
      if (props.length > maxStructFields) return raw(path, "wide struct");
      if (structs.size >= maxStructs || fields + props.length > maxFields)
        return raw(path, "type budget");
      fields += props.length;
      const name = unique(path === root_ ? prefix : prefix + "_" + hint);
      const s = { name, path, props };
      structs.set(identity, s);
      queue.push(s);
      return { type: name, struct: name };
    }

    function element(node: Node, path: string, hint: string): string {
      const ref = visit(node, path, hint);
      return ref.nullable || (ref.optional && ref.type !== value && path.endsWith("[]"))
        ? `Option<${ref.type}>`
        : ref.type;
    }

    const visiting = new Set<Node>();
    function visit(node: Node, path: string, hint: string): Ref {
      // A type that cannot be read might admit undefined, so treat it as optional.
      let optional = true;
      const has = (all: Node[], ...kinds: string[]) => all.some((n) => kinds.includes(n.type));
      try {
        const all = arms(node);
        optional = has(all, "TSUndefinedKeyword", "TSUnknownKeyword", "TSAnyKeyword");
        const nullable = has(all, "TSNullKeyword");
        const list = all.filter((n) => !has([n], "TSUndefinedKeyword", "TSNullKeyword"));
        const ref = union(list, path, hint);
        return { ...ref, optional, nullable: nullable && ref.type !== value };
      } catch (e) {
        if (!(e instanceof Unsupported)) throw e;
        return { ...raw(path, e.message), optional };
      }
    }

    function union(list: Node[], path: string, hint: string): Ref {
      if (!list.length) return raw(path, "no value");
      const found = list.map(scalar);
      if (found[0] && found.every((t) => t === found[0])) return { type: found[0] };
      if (list.length === 1) return single(list[0], path, hint);
      // Accept the plain arm of `string | Redacted<string>`.
      const plain = list.filter((n) => redacted(n) === undefined);
      if (plain.length < list.length) {
        const t = plain[0] && scalar(plain[0]);
        if (t && plain.every((n) => scalar(n) === t) && list.every((n) => (redacted(n) ?? t) === t))
          return { type: t };
        return raw(path, "Redacted");
      }
      const merged = oneOf(list);
      if (merged) return struct(list[0], merged, path, hint);
      return raw(path, "union");
    }

    function redacted(n: Node): string | undefined {
      if (n.type !== "TSTypeReference" || !/^Redacted(\.Redacted)?$/i.test(typeName(n.typeName)))
        return;
      return (args(n)[0] && scalar(resolve(args(n)[0]))) || "other";
    }

    function single(n: Node, path: string, hint: string): Ref {
      const inner = item(n);
      if (inner)
        return nested(n, () => ({ type: `Vec<${element(inner, path + "[]", hint + "Item")}>` }));
      if (n.type === "TSUnknownKeyword" || n.type === "TSAnyKeyword") return raw(path, "unknown");
      const declared = n.type === "TSTypeReference" && typeName(n.typeName);
      const d = declared && types.get(declared);
      return nested(n, () => struct(d || n, object(n), path, d ? label(declared) : hint));
    }

    // Structs are queued, so only alias cycles such as `type T = T[]` re-enter.
    function nested(n: Node, f: () => Ref): Ref {
      if (visiting.has(n)) throw new Unsupported("recursive alias");
      visiting.add(n);
      try {
        return f();
      } finally {
        visiting.delete(n);
      }
    }

    const root_ = input ? "input" : "output";
    const ref = visit(root, root_, "Root");
    for (let s = queue.shift(); s; s = queue.shift()) {
      const used = new Set(s.props.map((p) => p.key));
      const lines = s.props.map((p) => {
        const path = s.path + "." + p.key;
        let child = visit(p.type, path, label(p.key));
        if (child.struct) {
          if (reaches(child.struct, s.name)) child = { ...child, ...raw(path, "recursive value") };
          else holds.set(s.name, (holds.get(s.name) ?? new Set()).add(child.struct));
        }
        const optional = p.optional || !!child.optional;
        let type = child.type;
        // Requests distinguish an omitted field from an explicit null, which
        // many APIs treat as "clear this value". Responses fold both to None.
        if (child.nullable && (input || !optional)) type = `Option<${type}>`;
        if (optional) type = `Option<${type}>`;
        let field = p.key;
        if (!/^(?!_+$)[A-Za-z_][A-Za-z0-9_]{0,120}$/.test(field)) {
          const base = "f_" + field.replace(/[^A-Za-z0-9]+/g, "_").slice(0, 100);
          field = base;
          for (let i = 2; used.has(field); i++) field = base + "_" + i;
          used.add(field);
        }
        const attrs = [
          ...(optional ? ["omit_empty: true"] : []),
          // `$` starts interpolation in Blood strings.
          ...(field !== p.key ? [`rename: ${JSON.stringify(p.key).replaceAll("$", "$$$$")}`] : []),
        ];
        const attribute = attrs.length ? `    @std.Json(${attrs.join(", ")})\n` : "";
        return `${attribute}    pub r#${field}: ${type}${input && optional ? " = .None" : ""}`;
      });
      code.push(`@derive(std.Json)\npub struct ${s.name} {\n${lines.join(",\n")},\n}`);
    }
    return ref.nullable ? `Option<${ref.type}>` : ref.type;
  }
}
