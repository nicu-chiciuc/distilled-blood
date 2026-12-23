// Usage: bun generator/sizes.ts [models-directory [sdk-packages-directory]]
// This measures generated schemas, not bytes sent in a particular API call.
// Lists visit one item type. Unions visit all alternatives. Each named definition
// contributes once per root even if multiple paths reach it, including cycles.
import { existsSync, mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseSync, type Node, type TSSignature } from "oxc-parser";
import type { Model } from "./model.ts";
import { cache, revision as pinned } from "./upstream.ts";
import { repository, unpack } from "./snapshot.ts";

type Definition = {
  fields: number;
  structures: number;
  targets: string[];
  variants?: number;
};
type Roots = { name: string; input: string; output: string };
type Graph = {
  defs: Map<string, Definition>;
  operations: Roots[];
  direct: (id: string) => number;
  label: (id: string) => string;
};

function empty(): Definition {
  return { fields: 0, structures: 0, targets: [] };
}

export function smithyGraph(model: Model): Graph {
  const defs = new Map<string, Definition>();
  for (const [name, shape] of Object.entries(model.shapes)) {
    const def = empty();
    if (shape.type === "structure" || shape.type === "union") {
      const members = Object.values(shape.members ?? {});
      if (shape.type === "structure") {
        def.fields = members.length;
        def.structures = 1;
      } else def.variants = members.length;
      def.targets = members.map((m) => m.target);
    } else if (shape.member) def.targets.push(shape.member.target);
    else if (shape.value) def.targets.push(shape.value.target);
    defs.set(name, def);
  }
  return {
    defs,
    operations: model.operations,
    direct: (id) => defs.get(id)?.fields ?? 0,
    label: (id) => id,
  };
}

// In SDK unions, 'x?: undefined' is often how a variant excludes a key.
// It is a typing constraint and cannot carry a value in the JSON payload.
function property(m: TSSignature) {
  if (m.type !== "TSPropertySignature") return false;
  const kind = m.typeAnnotation?.typeAnnotation.type;
  return !(m.optional && (kind === "TSUndefinedKeyword" || kind === "TSNeverKeyword"));
}

// Count property declarations in each SDK service module. This is a second,
// independent measurement. Imported types are not expanded across modules.
export function typescriptGraph(file: string, source: string): Graph {
  const parsed = parseSync(file, source, { lang: "ts" });
  if (parsed.errors.length) throw Error(file + ": " + parsed.errors[0].message);
  const defs = new Map<string, Definition>();
  const declarations = new Map<string, Node>();
  const labels = new Map<string, string>();
  const operations: Roots[] = [];
  function walk(n: Node, def: Definition) {
    switch (n.type) {
      case "TSInterfaceDeclaration":
        for (const h of n.extends) walk(h, def);
        walk(n.body, def);
        break;
      case "TSInterfaceBody":
      case "TSTypeLiteral": {
        const members = n.type === "TSInterfaceBody" ? n.body : n.members;
        // Skip index-only maps and the '{}' in open enums like string & {}.
        const width = members.filter(property).length;
        if (width || n.type === "TSInterfaceBody") def.structures++;
        def.fields += width;
        for (const m of members) {
          if ("typeAnnotation" in m && m.typeAnnotation) walk(m.typeAnnotation.typeAnnotation, def);
        }
        break;
      }
      case "TSInterfaceHeritage":
      case "TSTypeReference": {
        const id = n.type === "TSInterfaceHeritage" ? n.expression : n.typeName;
        def.targets.push(id.type === "Identifier" ? id.name : source.slice(id.start, id.end));
        for (const p of n.typeArguments?.params ?? []) walk(p, def);
        break;
      }
      case "TSTypeAliasDeclaration":
      case "TSParenthesizedType":
      case "TSTypeOperator":
      case "TSOptionalType":
      case "TSRestType":
        walk(n.typeAnnotation, def);
        break;
      case "TSUnionType":
      case "TSIntersectionType":
        for (const t of n.types) walk(t, def);
        break;
      case "TSNamedTupleMember":
      case "TSArrayType":
        walk(n.elementType, def);
        break;
      case "TSTupleType":
        for (const t of n.elementTypes) walk(t, def);
        break;
    }
  }
  function add(id: string, node: Node) {
    const def = empty();
    walk(node, def);
    defs.set(id, def);
    declarations.set(id, node);
  }
  for (const statement of parsed.program.body) {
    const d = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (d?.type === "TSInterfaceDeclaration" || d?.type === "TSTypeAliasDeclaration") {
      add(d.id.name, d);
    } else if (statement.type === "ExportNamedDeclaration" && d?.type === "VariableDeclaration") {
      for (const v of d.declarations) {
        if (v.id.type !== "Identifier") continue;
        const t = v.id.typeAnnotation?.typeAnnotation;
        const signatures = t?.type === "TSIntersectionType" ? t.types : [t];
        for (const [i, n] of signatures.entries()) {
          if (
            n?.type !== "TSTypeReference" ||
            n.typeName.type !== "TSQualifiedName" ||
            n.typeName.left.type !== "Identifier" ||
            n.typeName.left.name !== "API" ||
            !n.typeName.right.name.endsWith("OperationMethod")
          )
            continue;
          const name = v.id.name + (i ? "#" + (i + 1) : "");
          const [input, output] = n.typeArguments?.params ?? [];
          if (!input || !output) throw Error("Missing operation types in " + file);
          const root = (kind: string, node: Node) => {
            const key = ":" + name + ":" + kind;
            add(key, node);
            labels.set(key, source.slice(node.start, node.end).replace(/\s+/g, " ").slice(0, 120));
            return key;
          };
          operations.push({ name, input: root("input", input), output: root("output", output) });
        }
      }
    }
  }
  function width(n: Node | undefined, seen: Set<Node>): number {
    if (!n || seen.has(n)) return 0;
    seen.add(n);
    switch (n.type) {
      case "TSTypeAliasDeclaration":
      case "TSParenthesizedType":
        return width(n.typeAnnotation, seen);
      case "TSTypeReference":
      case "TSInterfaceHeritage": {
        const id = n.type === "TSInterfaceHeritage" ? n.expression : n.typeName;
        return id.type === "Identifier" ? width(declarations.get(id.name), seen) : 0;
      }
      case "TSInterfaceDeclaration":
        return width(n.body, seen) + n.extends.reduce((s, h) => s + width(h, seen), 0);
      case "TSInterfaceBody":
        return n.body.filter(property).length;
      case "TSTypeLiteral":
        return n.members.filter(property).length;
      case "TSUnionType":
        return n.types.reduce((s, t) => Math.max(s, width(t, new Set(seen))), 0);
      case "TSIntersectionType":
        return n.types.reduce((s, t) => s + width(t, seen), 0);
      default:
        return 0;
    }
  }
  return {
    defs,
    operations,
    direct: (id) => width(declarations.get(id), new Set()),
    label: (id) => labels.get(id) ?? id,
  };
}

export function reachable(defs: Graph["defs"], root: string) {
  const visited = new Set<string>(),
    stack = [root],
    external = new Set<string>();
  let fields = 0,
    structures = 0,
    variants = 0;
  while (stack.length) {
    const key = stack.pop()!;
    if (visited.has(key)) continue;
    visited.add(key);
    const def = defs.get(key);
    if (!def) {
      if (
        !key.startsWith("smithy.api#") &&
        !["Array", "ReadonlyArray", "Record", "Date", "Uint8Array"].includes(key)
      )
        external.add(key);
      continue;
    }
    fields += def.fields;
    structures += def.structures;
    variants += def.variants ?? 0;
    for (const id of def.targets) stack.push(id);
  }
  return {
    fields,
    structures,
    variants,
    ...(external.size ? { external: [...external].sort() } : {}),
  };
}

function survey() {
  const largest: Record<
    string,
    {
      size: number;
      module: string;
      name: string;
      type?: string;
      detail?: ReturnType<typeof reachable>;
    }
  > = {};
  let modules = 0,
    operations = 0;
  function measure(module: string, g: Graph) {
    modules++;
    for (const [name, def] of g.defs) {
      if (name.startsWith(":")) continue;
      if (def.structures) {
        const width = g.direct(name);
        if (width > (largest.struct?.size ?? 0)) largest.struct = { size: width, module, name };
      }
      if ((def.variants ?? 0) > (largest.union?.size ?? 0))
        largest.union = { size: def.variants!, module, name };
    }
    for (const op of g.operations) {
      if (!op.name.includes("#")) operations++;
      for (const side of ["input", "output"] as const) {
        const detail = reachable(g.defs, op[side]);
        const direct = g.direct(op[side]);
        for (const [label, size] of [
          ["Width", direct],
          ["Fields", detail.fields],
          ["Structures", detail.structures],
        ] as const) {
          const key = side + label;
          if (size > (largest[key]?.size ?? 0))
            largest[key] = { size, module, name: op.name, type: g.label(op[side]), detail };
        }
      }
    }
  }
  return { measure, report: () => ({ modules, operations, largest }) };
}

function scanSmithy(models: string) {
  const result = survey();
  let revision: string | undefined;
  let largestEnum = { size: 0, module: "", name: "" };
  for (const file of [...new Bun.Glob("**/*.json").scanSync({ cwd: models })].sort()) {
    const m: Model & { revision: string } = JSON.parse(readFileSync(join(models, file), "utf8"));
    revision ??= m.revision;
    if (!m.revision || m.revision !== revision) throw Error("Mismatched model revision in " + file);
    const module = file.slice(0, -5);
    for (const [name, s] of Object.entries(m.shapes))
      if (["enum", "intEnum"].includes(s.type)) {
        const size = Object.keys(s.members ?? {}).length;
        if (size > largestEnum.size) largestEnum = { size, module, name };
      }
    result.measure(module, smithyGraph(m));
  }
  const smithy = result.report();
  smithy.largest.enum = largestEnum;
  if (!revision || !smithy.operations) throw Error("No Smithy operations found in " + models);
  return { revision, smithy };
}

function scanServices(packages: string, revision: string) {
  const parent = basename(dirname(packages));
  if (/^[a-f0-9]{40}$/.test(parent) && parent !== revision)
    throw Error("SDK snapshot revision does not match models");
  const result = survey();
  for (const path of [...new Bun.Glob("**/*services/*.ts").scanSync({ cwd: packages })].sort()) {
    if (!/\/(unstable-)?services\//.test(path)) continue;
    const source = readFileSync(join(packages, path), "utf8");
    const declared = [...source.matchAll(/^export const ([\w$]+): API\.\w*OperationMethod</gm)];
    if (!declared.length) continue;
    const graph = typescriptGraph(path, source);
    const got = new Set(graph.operations.map((o) => o.name.split("#")[0]));
    if (got.size !== declared.length || declared.some(([, name]) => !got.has(name)))
      throw Error("Missing operation in " + path);
    result.measure(path.slice(0, -3), graph);
  }
  const sdk = result.report();
  if (!sdk.operations) throw Error("No TypeScript operations found in " + packages);
  return sdk;
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, "../generated");
  mkdirSync(root, { recursive: true });
  const base = join(cache, "native", pinned);
  const { revision, smithy } = scanSmithy(
    resolve(
      process.argv[2] ??
        (existsSync(join(base, "coverage.json")) ? join(base, "models") : join(cache, "models")),
    ),
  );
  const packages = resolve(process.argv[3] ?? join(root, "releases", revision, "packages"));
  let typescript;
  if (process.argv[3] || existsSync(packages)) typescript = scanServices(packages, revision);
  else {
    const tmp = mkdtempSync(join(cache, "survey-"));
    try {
      await unpack(repository, revision, tmp);
      typescript = scanServices(join(tmp, "packages"), revision);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  const report = {
    revision,
    scope:
      "Direct widths count named properties. Reachable totals visit all alternatives and each named definition once. TypeScript counts local declarations, excluding imported types, indices and optional never/undefined keys. Smithy counts union variants separately.",
    typescript,
    smithy,
  };
  console.log(report);
  writeFileSync(join(root, "sizes.json"), JSON.stringify(report, null, 2) + "\n");
}
