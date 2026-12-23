// Turn Distilled's generated GraphQL clients into Blood packages. The generated
// module is the source because it already contains every upstream schema patch.
import { copyFileSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseSync } from "oxc-parser";
import { snake, pascal } from "./model.ts";
import { catalog, git, revision as pinned } from "./upstream.ts";
import { coreFiles, writeHttp, type Backend } from "./native-http.ts";

const library = "@distilled.cloud/core/graphql";
const rootHelpers = ["root", "rootList", "rootConnection", "rootLeaf"];
const runtime = resolve(import.meta.dir, "../packages/core");
const json = "std.json.Value";

type Node = { type: string; start: number; end: number; [key: string]: any };
interface Argument {
  name: string;
  /** GraphQL type, for example [ID!]!. */
  kind: string;
  required: boolean;
  ts: Node;
}
interface Root {
  key: string;
  field: string;
  operation: "query" | "mutation";
  /** Absent on legacy leaf helpers that only carry a list flag. */
  type: string | null;
  result?: Node;
  composite: boolean;
  args: Argument[];
  errors: string[];
  text: boolean;
}
interface GraphqlError {
  tag: string;
  global: boolean;
  matchers: { code?: string; message?: string; messageIncludes?: string }[];
}
export interface Schema {
  roots: Root[];
  enums: Map<string, string[]>;
  aliases: Map<string, Node>;
  inputs: Map<string, { name: string; required: boolean; ts: Node }[]>;
  errors: GraphqlError[];
  /** Every type accepted by an argument below a root. */
  nested: Set<string>;
}
export interface GraphqlStats {
  provider: string;
  /** Generated upstream module, relative to the provider package. */
  source: string;
  /** Package folder below out/graphql. */
  package: string;
  path: string;
  queries: number;
  mutations: number;
  emitted: number;
  inputs: number;
  enums: number;
  errors: number;
  /** Composite roots require a selection string and a caller-supplied result type. */
  dynamicSelections: number;
  /** Paths whose upstream input type explicitly contains unknown. */
  dynamicInputs: number;
  /** Scalar outputs whose upstream type is unknown. */
  dynamicOutputs: number;
  /** Known types degraded to JSON. Generation rejects unsupported types instead. */
  fallbacks: number;
}

function parse(source: string, file: string): Node[] {
  const result = parseSync(file, source);
  if (result.errors.length) throw Error(file + ": " + result.errors[0].message);
  return result.program.body as unknown as Node[];
}
const declaration = (n: Node): Node => (n.type === "ExportNamedDeclaration" && n.declaration) || n;
const variables = (body: Node[]): Node[] =>
  body
    .map(declaration)
    .filter((n) => n.type === "VariableDeclaration")
    .flatMap((n) => n.declarations);
const keyOf = (n: Node): string => {
  if (!n || n.computed || !["Identifier", "Literal"].includes(n.key?.type))
    throw Error("Unsupported GraphQL key");
  return n.key.type === "Identifier" ? n.key.name : String(n.key.value);
};
const imported = (body: Node[]) =>
  body
    .filter((n) => n.type === "ImportDeclaration" && n.source.value === library)
    .flatMap((n) => n.specifiers.map((s: Node) => s.imported?.name as string));

/** Evaluate the literal objects and arrays used as generated metadata. */
function literal(n: Node | undefined): any {
  if (!n) return undefined;
  if (n.type === "Literal") return n.value;
  if (n.type === "Identifier" && n.name === "undefined") return undefined;
  if (n.type === "ArrayExpression") return n.elements.map(literal);
  if (n.type === "TemplateLiteral" && !n.expressions.length) return n.quasis[0].value.cooked;
  if (n.type === "ObjectExpression")
    return Object.fromEntries(n.properties.map((p: Node) => [keyOf(p), literal(p.value)]));
  throw Error("Expected literal GraphQL metadata, found " + n.type);
}

/** Returns undefined for modules that only use the GraphQL runtime. */
export function readSchema(source: string, file = "graphql.ts"): Schema | undefined {
  const body = parse(source, file);
  if (!imported(body).some((name) => rootHelpers.includes(name))) return undefined;
  const composites = new Set<string>();
  const enums: Schema["enums"] = new Map();
  const aliases: Schema["aliases"] = new Map();
  const interfaces: Schema["inputs"] = new Map();
  const specs = new Map<string, GraphqlError>();
  const nested = new Set<string>();
  const roots: Root[] = [];
  for (const node of body.map(declaration)) {
    if (node.type === "TSInterfaceDeclaration")
      interfaces.set(
        node.id.name,
        node.body.body.map((m: Node) => ({
          name: keyOf(m),
          required: !m.optional,
          ts: m.typeAnnotation.typeAnnotation,
        })),
      );
    if (node.type === "TSTypeAliasDeclaration") {
      const values = strings(node.typeAnnotation);
      if (values) enums.set(node.id.name, values);
      else aliases.set(node.id.name, node.typeAnnotation);
    }
  }
  const all = variables(body);
  for (const v of all) {
    const type = v.id.typeAnnotation?.typeAnnotation;
    if (type?.type === "TSTypeReference" && type.typeName.name === "TypeMeta")
      composites.add(v.id.name);
    const call = v.init;
    if (call?.type === "CallExpression" && call.callee.name === "errorSpec")
      specs.set(v.id.name, {
        tag: literal(call.arguments[1]),
        matchers: literal(call.arguments[2]),
        global: literal(call.arguments[3])?.global === true,
      });
  }
  for (const v of all) {
    if (v.init?.type !== "ObjectExpression") continue;
    for (const p of v.init.properties as Node[]) {
      if (p.value?.type === "CallExpression" && /^\w+Field$/.test(p.value.callee.name)) {
        const meta = p.value.arguments.find((a: Node) => a.type === "ObjectExpression");
        const args =
          p.value.callee.name === "scalarField" ? literal(meta)?.argTypes : literal(meta);
        for (const type of Object.values((args ?? {}) as Record<string, string>))
          nested.add(named(type));
      }
      const call = p.value?.type === "ArrowFunctionExpression" ? p.value.body : undefined;
      if (call?.type !== "CallExpression" || !rootHelpers.includes(call.callee.name)) continue;
      // rootLeaf carries a list flag where the others carry a type; positions match.
      const [operation, field, , , kinds, errors, options] = call.arguments as Node[];
      const members = new Map<string, Node>(
        (p.value.params[0]?.typeAnnotation?.typeAnnotation.members ?? []).map((m: Node) => [
          keyOf(m),
          m,
        ]),
      );
      // Older SDKs supply a composite type or list flag without return
      // metadata. Don't infer nullability or a scalar type from that flag.
      const legacy = call.arguments[2];
      const metadata = literal(options);
      const meta = metadata?.type
        ? metadata
        : (options === undefined && call.arguments.length === 6) || metadata?.sensitive === true
          ? { type: legacy.name ?? null }
          : undefined;
      const kind = literal(operation);
      if (
        !["query", "mutation"].includes(kind) ||
        !meta ||
        (meta.type !== null && typeof meta.type !== "string")
      )
        throw Error(file + ": unrecognized root " + keyOf(p));
      const args = Object.entries((literal(kinds) ?? {}) as Record<string, string>).map(
        ([name, type]) => {
          const member = members.get(name);
          if (!member) throw Error(file + ": untyped argument " + keyOf(p) + "." + name);
          members.delete(name);
          return {
            name,
            kind: type,
            required: type.endsWith("!"),
            ts: member.typeAnnotation.typeAnnotation,
          };
        },
      );
      if (members.size) throw Error(file + ": argument without a GraphQL type in " + keyOf(p));
      const result = p.value.returnType?.typeAnnotation?.typeArguments?.params[0];
      // Older clients omit metadata for union-valued roots. Their Query<T>
      // still identifies the possible concrete object types.
      const objectResult = (n: Node): boolean =>
        n.type === "TSUnionType"
          ? n.types.some(objectResult)
          : n.type === "TSTypeReference" && composites.has(n.typeName.name);
      roots.push({
        key: keyOf(p),
        field: literal(field),
        operation: kind,
        type: meta.type,
        result,
        // Upstream reads a union root as a leaf, although GraphQL needs a selection.
        composite:
          call.callee.name !== "rootLeaf" ||
          (meta.type !== null && composites.has(named(meta.type))) ||
          (!!result && objectResult(result)),
        text: meta.check === "string",
        args,
        errors:
          errors.type === "ArrayExpression"
            ? errors.elements.flatMap((e: Node) => {
                if (e.type === "SpreadElement") return [];
                const spec = specs.get(e.name);
                if (!spec) throw Error(file + ": unknown error " + e.name);
                return [spec.tag];
              })
            : [],
      });
    }
  }
  // The generator emits one helper call per root. Anything unread is a new shape.
  const calls = source.match(/\broot(?:List|Connection|Leaf)?\(/g)?.length ?? 0;
  if (!roots.length || calls !== roots.length)
    throw Error(file + ": read " + roots.length + " of " + calls + " GraphQL roots");
  return {
    roots,
    enums,
    aliases,
    inputs: new Map([...interfaces].filter(([name]) => !composites.has(name))),
    errors: [...specs.values()],
    nested,
  };
}

function strings(n: Node): string[] | undefined {
  if (n.type === "TSUnionType") {
    const parts = n.types.map(strings);
    return parts.every(Boolean) ? parts.flat() : undefined;
  }
  return n.type === "TSLiteralType" && typeof n.literal.value === "string"
    ? [n.literal.value]
    : undefined;
}

/** Read the URL suffix from the transport's HTTP request without running it. */
export function readEndpoint(source: string, file = "graphql-transport.ts") {
  const body = parse(source, file);
  if (!imported(body).includes("GqlTransport")) return undefined;
  const found = new Set<string>();
  const names = new Map<string, Node>();
  const posts: Node[] = [];
  const walk = (n: any) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== "object") return;
    if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.init)
      names.set(n.id.name, n.init);
    if (
      n.type === "CallExpression" &&
      n.callee.type === "MemberExpression" &&
      n.callee.object.name === "HttpClientRequest" &&
      n.callee.property.name === "post"
    )
      posts.push(n.arguments[0]);
    for (const [key, value] of Object.entries(n)) if (key !== "parent") walk(value);
  };
  walk(body);
  const suffix = (n: Node | undefined, depth = 0): string | undefined => {
    if (!n || depth > 8) return undefined;
    if (n.type === "Identifier") return suffix(names.get(n.name), depth + 1);
    if (n.type === "CallExpression" && n.callee.type === "Identifier")
      return suffix(names.get(n.callee.name), depth + 1);
    if (n.type === "ArrowFunctionExpression") return suffix(n.body, depth + 1);
    if (n.type === "Literal" && typeof n.value === "string") return new URL(n.value).pathname;
    // Only an origin followed by a fixed path is safe to split.
    if (n.type === "TemplateLiteral" && n.quasis.length === 2 && !n.quasis[0].value.cooked)
      return n.quasis[1].value.cooked;
    return undefined;
  };
  for (const post of posts) {
    const path = suffix(post);
    if (path === undefined || !/^\/[\w./-]*$/.test(path))
      throw Error(file + ": cannot determine the GraphQL endpoint path");
    found.add(path);
  }
  if (found.size !== 1) throw Error(file + ": expected one GraphQL endpoint");
  return [...found][0];
}

const text = (s: string) =>
  '"' +
  s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t")
    .replace(/\$/g, "$$$$") +
  '"';
const named = (kind: string) => kind.replace(/[[\]!]/g, "");
const declared = (code: string) =>
  Array.from(
    code.matchAll(
      /^(?:pub |priv )?(?:extern )?(?:struct|enum|fn|service|layer|trait|const) (\w+)/gm,
    ),
    (m) => m[1],
  );
const files = [...coreFiles.filter((file) => file !== "json.blood"), "graphql.blood"];
// Shadowing one of these would change the meaning of the generated code.
const prelude =
  "Vec Box Option Result Map Set Ordering NotFound Malformed Eq Ord Hash Show Default Copy Clone Discard Storable Portable Shareable Shared Mutex Atomic Channel Sink Self".split(
    " ",
  );

// A back edge of each cycle needs indirection. Keep all other input fields
// as inspectable Blood values, including deeply nested custom scalars.
function recursiveInputs(schema: Schema) {
  const seen = new Set<string>();
  const active = new Set<string>();
  const boxed = new Set<string>();
  function walk(n: Node) {
    if (n.type === "TSTypeReference" && n.typeName.name) visit(n.typeName.name);
    for (const child of Object.values(n)) {
      if (Array.isArray(child)) child.forEach((item) => item?.type && walk(item));
      else if (child?.type) walk(child);
    }
  }
  function visit(name: string) {
    if (active.has(name)) boxed.add(name);
    if (seen.has(name)) return;
    seen.add(name);
    active.add(name);
    for (const m of schema.inputs.get(name) ?? []) walk(m.ts);
    const alias = schema.aliases.get(name);
    if (alias) walk(alias);
    active.delete(name);
  }
  for (const name of schema.inputs.keys()) visit(name);
  for (const name of schema.aliases.keys()) visit(name);
  return boxed;
}

export function renderGraphql(schema: Schema, path: string, revision = pinned) {
  const taken = new Set([
    ...prelude,
    "GraphqlTag",
    "graphql_tag",
    "GRAPHQL_PATH",
    ...files.flatMap((f) => declared(readFileSync(join(runtime, f), "utf8"))),
  ]);
  const claim = (base: string, extra: string) => {
    let name = taken.has(base) ? base + extra : base;
    for (let i = 2; taken.has(name); i++) name = base + extra + i;
    taken.add(name);
    return name;
  };
  // Add inline types to local tables only. Rendering the same schema twice
  // must produce identical names, even for nested custom scalars.
  const inputsByName = new Map(schema.inputs);
  const recursive = recursiveInputs(schema);
  const enumValues = new Map(schema.enums);
  const additional = new Map<string, string>();
  const types = new Map<string, string>();
  for (const name of [...inputsByName.keys(), ...enumValues.keys()])
    types.set(name, claim(name.replace(/^_+/, ""), "Input"));
  const values = new Map<string, string>();
  for (const [name, members] of enumValues) {
    const id = JSON.stringify([...members].sort());
    if (!values.has(id)) values.set(id, name);
  }
  const used = new Set<string>();
  const queue: string[] = [];
  const use = (name: string) => {
    if (!used.has(name)) {
      used.add(name);
      queue.push(name);
    }
    return types.get(name)!;
  };
  const dynamicInputs: string[] = [];
  const dynamicOutputs: string[] = [];
  const outputEnums = new Set<string>();
  const nullable = (n: Node) =>
    n.type === "TSUnionType" && n.types.some((t: Node) => t.type === "TSNullKeyword");
  const optional = (t: string, nullable: boolean) =>
    nullable && t !== json ? "Option<" + t + ">" : t;
  const inline = (at: string) => {
    const type = claim(pascal(at).slice(0, 108) || "GraphqlValue", "Input");
    types.set(type, type);
    return type;
  };

  function enumeration(n: Node, at: string, kind?: string): string | undefined {
    if (kind && enumValues.has(kind)) return use(kind);
    const literals = strings(n);
    if (!literals) return;
    const key = JSON.stringify([...literals].sort());
    let match = values.get(key);
    if (!match) {
      match = inline(at);
      values.set(key, match);
      enumValues.set(match, literals);
    }
    return use(match);
  }

  function object(n: Node, at: string) {
    const index = n.members.find((m: Node) => m.type === "TSIndexSignature");
    const fields = n.members.filter((m: Node) => m.type !== "TSIndexSignature");
    if (
      index &&
      (index.parameters[0]?.typeAnnotation?.typeAnnotation?.type !== "TSStringKeyword" ||
        fields.length + 1 !== n.members.length)
    )
      throw Error(at + ": expected one string index");
    const value = index?.typeAnnotation.typeAnnotation;
    if (!fields.length) return value ? record(value, at) : "GraphqlEmpty";
    const name = inline(at);
    inputsByName.set(
      name,
      fields.map((m: Node) => ({
        name: keyOf(m),
        required: !m.optional,
        ts: m.typeAnnotation.typeAnnotation,
      })),
    );
    if (index) additional.set(name, record(value, at));
    return use(name);
  }

  function record(value: Node, at: string) {
    if (value.type === "TSNeverKeyword") return "GraphqlEmpty";
    const item = input(value, at + ".*", undefined, true);
    return "Map<str, " + optional(item, nullable(value)) + ">";
  }

  /** Map a declared type or reject the upstream change. Only an explicit
   * unknown permits unconstrained JSON, including inside lists and records. */
  function input(n: Node, at: string, kind?: string, nested = false): string {
    if (n.type === "TSUnionType") {
      const parts = n.types.filter(
        (t: Node) => t.type !== "TSNullKeyword" && t.type !== "TSUndefinedKeyword",
      );
      if (parts.length < n.types.length)
        return input(parts.length === 1 ? parts[0] : { ...n, types: parts }, at, kind, nested);
      if (parts.length === 2 && parts.some((t: Node) => t.type === "TSStringKeyword")) {
        const second = parts.find((t: Node) => t.type !== "TSStringKeyword");
        if (second?.literal?.value === false) return "GraphqlStringOrFalse";
        if (second) return "GraphqlStringOr<" + input(second, at, kind, nested) + ">";
      }
    }
    if (n.type === "TSParenthesizedType") return input(n.typeAnnotation, at, kind, nested);
    if (n.type === "TSTypeLiteral") return object(n, at);
    if (n.type === "TSTypeReference") {
      const name = n.typeName.type === "TSQualifiedName" ? n.typeName.right.name : n.typeName.name;
      const inner = n.typeArguments?.params[0];
      if (name === "ReadonlyArray")
        return "Vec<" + optional(input(inner, at, kind, nested), nullable(inner)) + ">";
      if (name === "Record" && inner.type === "TSStringKeyword")
        return record(n.typeArguments.params[1], at);
      // Blood has no redaction wrapper. The caller supplies the plain value.
      if (name === "Redacted" || name === "Readonly") return input(inner, at, kind, nested);
      if (inputsByName.has(name))
        return nested && recursive.has(name) ? "GraphqlNested<" + use(name) + ">" : use(name);
      if (enumValues.has(name)) return use(name);
      const alias = schema.aliases.get(name);
      if (alias) {
        const resolved = input(alias, name, undefined, nested);
        return nested && recursive.has(name) && inputsByName.has(resolved)
          ? "GraphqlNested<" + resolved + ">"
          : resolved;
      }
    }
    const declared = enumeration(n, at, kind);
    if (declared) return declared;
    if (n.type === "TSStringKeyword") return "str";
    if (n.type === "TSBooleanKeyword") return "bool";
    if (n.type === "TSNumberKeyword") return kind === "Int" ? "i64" : "f64";
    if (n.type === "TSUnknownKeyword") {
      dynamicInputs.push(at);
      return json;
    }
    throw Error(at + ": unsupported GraphQL input " + (n.typeName?.name ?? n.type));
  }

  // Newer clients supply GraphQL return metadata. Earlier releases still
  // describe scalar types and nullability in Query<T, E>.
  function output(root: Root, n = root.result): string {
    if (!n) throw Error(root.key + ": missing GraphQL result type");
    if (nullable(n)) {
      const inner = n.types.filter((v: Node) => v.type !== "TSNullKeyword");
      return optional(output(root, inner.length === 1 ? inner[0] : { ...n, types: inner }), true);
    }
    if (n.type === "TSTypeReference") {
      const name = n.typeName.right?.name ?? n.typeName.name;
      const inner = n.typeArguments?.params[0];
      if (name === "ReadonlyArray") return "Vec<" + output(root, inner) + ">";
      if (name === "Redacted" || name === "OpaqueScalar") return output(root, inner);
      if (enumValues.has(name)) {
        outputEnums.add(use(name));
        return use(name);
      }
    }
    const declared = enumeration(n, root.key + "Result", named(root.type ?? ""));
    if (declared) {
      outputEnums.add(declared);
      return declared;
    }
    if (n.type === "TSStringKeyword" || root.text) return "str";
    if (n.type === "TSBooleanKeyword") return "bool";
    if (n.type === "TSNumberKeyword") return named(root.type ?? "") === "Int" ? "i64" : "f64";
    if (n.type === "TSUnknownKeyword") {
      dynamicOutputs.push(root.key);
      return json;
    }
    throw Error(root.key + ": unsupported GraphQL scalar " + (n.typeName?.name ?? n.type));
  }

  function members(
    list: { name: string; required: boolean; ts: Node; kind?: string }[],
    owner: string,
    nested: boolean,
  ) {
    return list.map((m) => {
      const type = input(m.ts, owner + "." + m.name, m.kind && named(m.kind), nested);
      const field = "r#" + m.name;
      const acceptsNull = nullable(m.ts) || m.ts.type === "TSUnknownKeyword";
      const mode = m.required ? "required" : !nested || acceptsNull ? "optional" : "if_present";
      const declaration =
        mode === "required"
          ? optional(type, nested && acceptsNull)
          : mode === "if_present"
            ? "Option<" + type + "> = .None"
            : "GraphqlInput<" + type + "> = .Omit";
      return { ...m, field, mode, line: "    pub " + field + ": " + declaration + "," };
    });
  }

  const operations: {
    name: string;
    operation: string;
    field: string;
    type: string | null;
    selection: boolean;
    response: string;
  }[] = [];
  const calls: string[] = [];
  for (const root of schema.roots) {
    const base = snake(root.key);
    const fn = claim(/^[a-z]/.test(base) ? base : "field_" + base, "_" + root.operation);
    const prepare = claim("prepare_" + fn, "_request");
    const selection = root.composite;
    let response = selection ? "T" : output(root);
    if (
      !selection &&
      root.type !== null &&
      !root.type.endsWith("!") &&
      !response.startsWith("Option<")
    )
      response = optional(response, true);
    const args = members(root.args, root.key, false);
    const struct = args.length ? claim(pascal(fn) + "Args", "Input") : undefined;
    if (struct) calls.push(`pub struct ${struct} {`, ...args.map((a) => a.line), "}", "");
    const params = [
      ...(struct ? ["args: " + struct] : []),
      ...(selection ? ["selection: str"] : []),
    ];
    const pass = [...(struct ? ["args"] : []), ...(selection ? ["selection"] : [])].join(", ");
    calls.push(
      `pub fn r#${prepare}(${params.join(", ")}) -> GraphqlRequest${selection ? " fails { GraphqlError }" : ""} {`,
      ...(selection ? ["    graphql_check_selection(selection)?"] : []),
      "    let bound = GraphqlArguments {}",
      ...args.map(
        (a) =>
          `    graphql_arg${a.required ? "" : "_optional"}(mut bound, ${text(a.name)}, ${text(a.kind!)}, args.${a.field})`,
      ),
      `    graphql_root(${text(root.operation)}, ${text(root.field)}, bound, ${selection ? "selection" : '""'})`,
      "}",
      "",
      `/// ${root.operation} ${root.field}: ${root.type ?? response}`,
      `pub fn r#${fn}${selection ? "<T: std.Json>" : ""}(${["client: Client", ...params].join(", ")}) -> ${response}`,
      "    needs { Transport } fails { GraphqlError } {",
      `    let request = r#${prepare}(${pass})${selection ? "?" : ""}`,
      `    graphql_field${selection ? "<T>" : ""}(client, request, ${text(root.field)})?`,
      "}",
      "",
    );
    operations.push({
      name: fn,
      operation: root.operation,
      field: root.field,
      type: root.type,
      selection,
      response,
    });
  }

  // Nested arguments are written in the document, with GraphqlVariables for the values.
  for (const name of schema.nested) if (types.has(name)) use(name);

  const blocks: string[] = [];
  let inputs = 0;
  let enums = 0;
  while (queue.length) {
    const name = queue.shift()!;
    const type = types.get(name)!;
    const fields = inputsByName.get(name);
    if (fields) {
      inputs++;
      const lines = members(fields, name, true);
      const extra = additional.get(name);
      let extras = "additional";
      while (fields.some((f) => f.name === extras)) extras += "_";
      blocks.push(
        `pub struct ${type} {`,
        ...lines.map((m) => m.line),
        ...(extra ? [`    pub ${extras}: ${extra} = Map.new(),`] : []),
        "}",
        `impl GraphqlWire for ${type} {`,
        `    fn wire(x: ${type}, mut out: str) {`,
        '        out.push("{")',
        ...lines.map((m) => `        graphql_${m.mode}(mut out, ${text(m.name)}, x.${m.field})`),
        ...(extra
          ? [
              `        for i in 0..x.${extras}.len() {`,
              `            let key = x.${extras}.keys_view()[i].clone()`,
              `            if ${fields.map((f) => "key == " + text(f.name)).join(" || ")} { continue }`,
              `            graphql_required(mut out, key, x.${extras}.values_view()[i])`,
              "        }",
            ]
          : []),
        '        out.push("}")',
        "    }",
        "}",
        "",
      );
    } else {
      enums++;
      const list = enumValues.get(name)!;
      if (list.some((v) => !/^[_a-zA-Z]\w*$/.test(v)))
        throw Error(name + ": invalid GraphQL enum value");
      // Only result enums need to preserve new values sent by the server.
      // Keep input-only enums closed and retain every upstream variant name.
      const open = outputEnums.has(type);
      let other = "Unknown";
      while (list.includes(other)) other += "Value";
      const variants = list.map((v) => "r#" + v);
      if (open) variants.push(other + "(str)");
      blocks.push(
        ...(open ? [] : ["@derive(Copy)"]),
        `pub enum ${type} { ${variants.join(", ")} }`,
        `impl GraphqlWire for ${type} {`,
        `    fn wire(x: ${type}, mut out: str) {`,
        "        out.push(match x {",
        ...list.map((v) => `            .r#${v} => ${text(JSON.stringify(v))},`),
        ...(open ? [`            .${other}(v) => std.json.encode(v),`] : []),
        "        })",
        "    }",
        "}",
        "",
      );
      if (open)
        blocks.push(
          `impl std.Json for ${type} {`,
          `    fn to_json(x: ${type}, mut out: [u8], mut at: u64) {`,
          "        let value = match x {",
          ...list.map((v) => `            .r#${v} => ${text(v)},`),
          `            .${other}(v) => v.clone(),`,
          "        }",
          "        std.Json.to_json(value, mut out, mut at)",
          "    }",
          `    fn from_json(bytes: [u8], mut at: u64) -> ${type} fails { std.json.Bad } {`,
          "        std.Json.from_json_at(bytes, mut at, 0)?",
          "    }",
          `    fn absent() -> ${type} fails { std.json.Bad } {`,
          `        fail std.json.Bad { at: 0, expected: "${type}", found: .Missing }`,
          "    }",
          `    fn from_json_at(bytes: [u8], mut at: u64, depth: u64) -> ${type} fails { std.json.Bad } {`,
          "        let value: str = std.Json.from_json_at(bytes, mut at, depth)?",
          "        match value {",
          ...list.map((v) => `            ${text(v)} => .r#${v},`),
          `            _ => .${other}(move value),`,
          "        }",
          "    }",
          "}",
          "",
        );
    }
  }

  const option = (s?: string) => (s === undefined ? ".None" : `.Some(${text(s)})`);
  const errors = schema.errors.flatMap((error) => {
    const fields = [
      ...new Set(schema.roots.filter((r) => r.errors.includes(error.tag)).map((r) => r.field)),
    ];
    if (!error.global && !fields.length) return [];
    const lines = error.matchers
      .filter((m) => Object.keys(m).length)
      .map(
        (m) =>
          `graphql_match(mut best, .${error.tag}, code, message, ${option(m.code)}, ${option(m.message)}, ${option(m.messageIncludes)})`,
      );
    return error.global
      ? lines.map((l) => "    " + l)
      : [
          `    if ${fields.map((f) => "field == " + text(f)).join(" || ")} {`,
          ...lines.map((l) => "        " + l),
          "    }",
        ];
  });
  const source = [
    "// Generated from Distilled " + revision + ".",
    "namespace sdk",
    "",
    `priv const GRAPHQL_PATH: str = ${text(path)}`,
    "",
    "@derive(Copy, Eq)",
    `pub enum GraphqlTag { ${["Unknown", ...schema.errors.map((e) => e.tag)].join(", ")} }`,
    "",
    "priv fn graphql_tag(field: str, code: str, message: str) -> GraphqlTag {",
    "    let best = GraphqlMatch { score: 0, tag: .Unknown }",
    ...errors,
    "    best.tag",
    "}",
    "",
    ...blocks,
    ...calls,
  ].join("\n");
  return {
    source,
    operations,
    fallbacks: [] as string[],
    dynamicInputs,
    dynamicOutputs,
    inputs,
    enums,
  };
}

/** Find and generate every GraphQL client at the pinned revision. */
export function generateGraphql(
  repo: string,
  out: string,
  revision = pinned,
  providers?: readonly string[],
): GraphqlStats[] {
  if (providers && !providers.length) return [];
  const paths = (providers ?? ["*"]).map((provider) => "packages/" + provider + "/src/*.ts");
  const found = git(repo, "grep", "-l", "-F", library, revision, "--", ...paths)
    .trim()
    .split("\n")
    .map((line) => line.slice(revision.length + 1));
  const packages = new Map<
    string,
    { schemas: [string, Schema][]; endpoints: [string, string][] }
  >();
  for (const file of found) {
    const [, provider, ...rest] = file.split("/");
    const source = git(repo, "show", revision + ":" + file);
    // Runtime adapters and code generators mention the library without being clients.
    const schema = readSchema(source, file);
    const endpoint = readEndpoint(source, file);
    if (!schema && endpoint === undefined) continue;
    let entry = packages.get(provider);
    if (!entry) packages.set(provider, (entry = { schemas: [], endpoints: [] }));
    if (schema) entry.schemas.push([rest.join("/"), schema]);
    if (endpoint !== undefined) entry.endpoints.push([rest.join("/"), endpoint]);
  }
  const expected =
    providers ??
    catalog(repo, revision)
      .filter((p) => p.graphql)
      .map((p) => p.name);
  for (const name of expected)
    if (!packages.get(name)?.schemas.length)
      throw Error(name + " generates GraphQL, but no client was found");

  // Render everything first so an unsupported upstream change keeps the old output.
  const jobs = [...packages]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([provider, entry]) =>
      entry.schemas.map(([source, schema]) => {
        const near = entry.endpoints.filter(
          ([file]) => file.replace(/[^/]*$/, "") === source.replace(/[^/]*$/, ""),
        );
        const paths = new Set((near.length ? near : entry.endpoints).map(([, path]) => path));
        if (paths.size !== 1) throw Error(provider + "/" + source + ": no unambiguous transport");
        const [path] = paths;
        const slug = source
          .replace(/^src\//, "")
          .replace(/\.ts$/, "")
          .replace(/[^\w-]+/g, "-");
        const name = slug === "graphql" ? provider : provider + "." + slug;
        const result = renderGraphql(schema, path, revision);
        const stats: GraphqlStats = {
          provider,
          source,
          package: name,
          path,
          queries: schema.roots.filter((r) => r.operation === "query").length,
          mutations: schema.roots.filter((r) => r.operation === "mutation").length,
          emitted: result.operations.length,
          inputs: result.inputs,
          enums: result.enums,
          errors: schema.errors.length,
          dynamicSelections: result.operations.filter((op) => op.selection).length,
          dynamicInputs: result.dynamicInputs.length,
          dynamicOutputs: result.dynamicOutputs.length,
          fallbacks: result.fallbacks.length,
        };
        return { stats, result };
      }),
    );
  const root = join(out, "graphql");
  if (!providers) rmSync(root, { recursive: true, force: true });
  for (const { stats, result } of jobs) {
    const destination = join(root, stats.package);
    if (providers) rmSync(destination, { recursive: true, force: true });
    writeGraphql(destination, result, stats, revision, "blood");
  }
  return jobs.map((job) => job.stats);
}

export function writeGraphql(
  dir: string,
  result: ReturnType<typeof renderGraphql>,
  stats?: GraphqlStats,
  revision = pinned,
  backend: Backend = "core",
) {
  mkdirSync(dir, { recursive: true });
  for (const file of files) copyFileSync(join(runtime, file), join(dir, file));
  writeHttp(dir, backend);
  writeFileSync(join(dir, "api.blood"), result.source);
  writeFileSync(
    join(dir, "operations.json"),
    JSON.stringify(
      {
        revision,
        ...stats,
        operations: result.operations,
        fallbacks: result.fallbacks,
        dynamicInputPaths: result.dynamicInputs,
        dynamicOutputRoots: result.dynamicOutputs,
      },
      null,
      2,
    ) + "\n",
  );
}
