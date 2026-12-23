// Turn Distilled's generated GraphQL clients into Blood packages. The generated
// module is the source because it already contains every upstream schema patch.
import { copyFileSync, mkdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseSync } from "oxc-parser";
import { snake, pascal } from "./model.ts";
import { catalog, git, revision as pinned } from "./upstream.ts";

const library = "@distilled.cloud/core/graphql";
const rootHelpers = ["root", "rootList", "rootConnection", "rootLeaf"];
const runtime = resolve(import.meta.dir, "../runtime");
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
  type: string;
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
  /** Input members that take raw JSON or untyped text. */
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
      const meta = literal(options)?.type
        ? literal(options)
        : (options === undefined && call.arguments.length === 6) ||
            literal(options)?.sensitive === true
          ? { type: legacy.name ?? "JSON" }
          : undefined;
      const kind = literal(operation);
      if (!["query", "mutation"].includes(kind) || typeof meta?.type !== "string")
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
      roots.push({
        key: keyOf(p),
        field: literal(field),
        operation: kind,
        type: meta.type,
        // Upstream reads a union root as a leaf, although GraphQL needs a selection.
        composite: call.callee.name !== "rootLeaf" || composites.has(named(meta.type)),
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
    code.matchAll(/^(?:pub |priv )?(?:struct|enum|fn|service|layer|trait|const) (\w+)/gm),
    (m) => m[1],
  );
const files = ["runtime.blood", "graphql.blood"];
// Shadowing one of these would change the meaning of the generated code.
const prelude =
  "Vec Box Option Result Map Set Ordering NotFound Malformed Eq Ord Hash Show Default Copy Clone Discard Storable Portable Shareable Shared Mutex Atomic Channel Sink Self".split(
    " ",
  );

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
  // Public input names stay the same as upstream; argument structs move aside.
  const types = new Map<string, string>();
  for (const name of [...schema.inputs.keys(), ...schema.enums.keys()])
    types.set(name, claim(name.replace(/^_+/, ""), "Input"));
  // Nested inputs inline their enum values. Equal enums are the same on the wire.
  const values = new Map<string, string>();
  for (const [name, members] of schema.enums) {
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
  const fallbacks: string[] = [];

  /** Map an input's TypeScript type. The GraphQL name, when known, is more exact. */
  function input(n: Node, at: string, kind?: string, nested = false): string {
    if (n.type === "TSUnionType") {
      const parts = n.types.filter(
        (t: Node) => t.type !== "TSNullKeyword" && t.type !== "TSUndefinedKeyword",
      );
      if (parts.length < n.types.length)
        return input(parts.length === 1 ? parts[0] : { ...n, types: parts }, at, kind, nested);
    }
    if (n.type === "TSParenthesizedType") return input(n.typeAnnotation, at, kind, nested);
    if (n.type === "TSTypeReference") {
      const name = n.typeName.type === "TSQualifiedName" ? n.typeName.right.name : n.typeName.name;
      const inner = n.typeArguments?.params[0];
      if (name === "ReadonlyArray") {
        const item = input(inner, at, kind, nested);
        const nullable =
          inner.type === "TSUnionType" && inner.types.some((t: Node) => t.type === "TSNullKeyword");
        return "Vec<" + (nullable ? "Option<" + item + ">" : item) + ">";
      }
      // Blood has no redaction wrapper. The caller supplies the plain value.
      if (name === "Redacted") return input(inner, at, kind, nested);
      // Filters refer back to each other. The wrapper breaks every such cycle.
      if (schema.inputs.has(name)) return nested ? "GraphqlNested<" + use(name) + ">" : use(name);
      if (schema.enums.has(name)) return use(name);
    }
    if (kind && schema.enums.has(kind)) return use(kind);
    const literals = strings(n);
    if (literals) {
      const match = values.get(JSON.stringify([...literals].sort()));
      if (match) return use(match);
      fallbacks.push(at + ": unnamed literal union");
      return "str";
    }
    if (n.type === "TSStringKeyword") return "str";
    if (n.type === "TSBooleanKeyword") return "bool";
    if (n.type === "TSNumberKeyword") return kind === "Int" ? "i64" : "f64";
    fallbacks.push(at + ": raw JSON");
    return json;
  }

  function output(root: Root, kind = root.type): string {
    const required = kind.endsWith("!");
    const inner = required ? kind.slice(0, -1) : kind;
    const type = inner.startsWith("[")
      ? "Vec<" + output(root, inner.slice(1, -1)) + ">"
      : ((
          { String: "str", ID: "str", Int: "i64", Float: "f64", Boolean: "bool" } as Record<
            string,
            string
          >
        )[inner] ?? (root.text ? "str" : json));
    // A JSON value can already represent null.
    return required || type === json ? type : "Option<" + type + ">";
  }

  function members(
    list: { name: string; required: boolean; ts: Node; kind?: string }[],
    owner: string,
    nested: boolean,
  ) {
    return list.map((m) => {
      const type = input(m.ts, owner + "." + m.name, m.kind && named(m.kind), nested);
      const field = "r#" + m.name;
      return {
        ...m,
        field,
        line: m.required
          ? `    pub ${field}: ${type},`
          : `    pub ${field}: GraphqlInput<${type}> = .Omit,`,
      };
    });
  }

  const operations: {
    name: string;
    operation: string;
    field: string;
    type: string;
    selection: boolean;
  }[] = [];
  const calls: string[] = [];
  for (const root of schema.roots) {
    const base = snake(root.key);
    const fn = claim(/^[a-z]/.test(base) ? base : "field_" + base, "_" + root.operation);
    const prepare = claim("prepare_" + fn, "_request");
    const selection = root.composite;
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
      `/// ${root.operation} ${root.field}: ${root.type}`,
      `pub fn r#${fn}${selection ? "<T: std.Json>" : ""}(${["client: Client", ...params].join(", ")}) -> ${selection ? "T" : output(root)}`,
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
    const fields = schema.inputs.get(name);
    if (fields) {
      inputs++;
      const lines = members(fields, name, true);
      blocks.push(
        `pub struct ${type} {`,
        ...lines.map((m) => m.line),
        "}",
        `impl GraphqlWire for ${type} {`,
        `    fn wire(x: ${type}, mut out: str) {`,
        '        out.push("{")',
        ...lines.map(
          (m) =>
            `        graphql_${m.required ? "required" : "optional"}(mut out, ${text(m.name)}, x.${m.field})`,
        ),
        '        out.push("}")',
        "    }",
        "}",
        "",
      );
    } else {
      enums++;
      const list = schema.enums.get(name)!;
      blocks.push(
        "@derive(Copy)",
        `pub enum ${type} { ${list.map((v) => "r#" + v).join(", ")} }`,
        `impl GraphqlWire for ${type} {`,
        `    fn wire(x: ${type}, mut out: str) {`,
        "        out.push(match x {",
        ...list.map((v) => `            .r#${v} => ${text(JSON.stringify(v))},`),
        "        })",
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
  return { source, operations, fallbacks, inputs, enums };
}

/** Find and generate every GraphQL client at the pinned revision. */
export function generateGraphql(repo: string, out: string, revision = pinned): GraphqlStats[] {
  const found = git(repo, "grep", "-l", "-F", library, revision, "--", "packages/*/src/*.ts")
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
  for (const p of catalog(repo, revision))
    if (p.graphql && !packages.get(p.name)?.schemas.length)
      throw Error(p.name + " generates GraphQL, but no client was found");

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
          fallbacks: result.fallbacks.length,
        };
        return { stats, result };
      }),
    );
  const root = join(out, "graphql");
  rmSync(root, { recursive: true, force: true });
  for (const { stats, result } of jobs)
    writeGraphql(join(root, stats.package), result, stats, revision);
  return jobs.map((job) => job.stats);
}

export function writeGraphql(
  dir: string,
  result: ReturnType<typeof renderGraphql>,
  stats?: GraphqlStats,
  revision = pinned,
) {
  mkdirSync(dir, { recursive: true });
  for (const file of files) copyFileSync(join(runtime, file), join(dir, file));
  writeFileSync(join(dir, "package.blood"), 'Package { name: "sdk" }\n');
  writeFileSync(join(dir, "api.blood"), result.source);
  writeFileSync(
    join(dir, "operations.json"),
    JSON.stringify(
      { revision, ...stats, operations: result.operations, fallbacks: result.fallbacks },
      null,
      2,
    ) + "\n",
  );
}
