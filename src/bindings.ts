import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { contracts } from "./contracts.ts";
import { snake } from "./model.ts";

export const servicePath = /^[\w-]+\/src\/(?:[\w.-]+\/)*(?:unstable-)?services\/[\w.-]+$/;
export function bind(revision: string, path: string, source: string) {
  if (!servicePath.test(path) || !/^[a-f0-9]{40}$/.test(revision))
    throw Error("Invalid SDK identity");
  const declarations = contracts(path + ".ts", source);
  const reference = [...source.matchAll(/^export const ([\w$]+): API\.(\w*OperationMethod)</gm)];
  const represented = new Set(declarations.map((o) => o.name));
  for (const [, name, kind] of reference)
    if (!represented.has(name)) {
      // Intersections of overloads can vary both result and argument types.
      // Keep the SDK operation usable even when we cannot lower the signature.
      declarations.push({
        name,
        kind,
        input: "std.json.Value",
        output: "std.json.Value",
        code: "",
        fallbacks: ["unresolved SDK declaration"],
      });
    }
  const functions = new Set<string>(["run_sdk"]);
  const blocks = ["// Generated from Distilled " + revision, "namespace sdk"];
  const operations = declarations.map(({ code, ...op }) => {
    if (!/^[\w$]+$/.test(op.name)) throw Error("Unexpected SDK name " + op.name);
    const streaming = op.kind === "StreamingOperationMethod";
    if (
      !streaming &&
      !["OperationMethod", "PaginatedOperationMethod", "StreamableOperationMethod"].includes(
        op.kind,
      )
    )
      throw Error("New operation kind " + op.kind);
    const base = ((streaming ? "take_" : "") + (snake(op.name) || "operation"))
      .replace(/^([0-9])/, "op_$1")
      .slice(0, 115);
    let fn = base;
    for (let i = 2; functions.has(fn); i++) fn = base + "_" + i;
    functions.add(fn);
    const id = revision + "/" + path + "#" + op.name;
    blocks.push(
      code,
      `pub fn r#${fn}(input: ${op.input}${streaming ? ", max_items: u64" : ""}) -> ${op.output}
    needs { Distilled } fails { SdkError } {
    ${streaming ? "let payload = std.json.encode(input)\n    " : ""}let json = Distilled.invoke(r"${id}", ${streaming ? '"[$max_items,$payload]"' : "std.json.encode(input)"})?
    try { std.json.decode<${op.output}>(json)? } catch { std.json.Bad { .. } => fail .Decode }
}`,
    );
    return { ...op, fn };
  });
  // Independent declaration count. Don't silently publish a subset when the
  // syntax or the operation constructors change upstream.
  const keys = new Set(operations.map((o) => o.name + ":" + o.kind));
  if (
    keys.size !== operations.length ||
    reference.some(([, name, kind]) => !keys.has(name + ":" + kind)) ||
    (!keys.size && /\bAPI\.(?:make\w*|op\w*)\(/.test(source))
  )
    throw Error("Unmatched SDK exports in " + path);
  return { operations, source: blocks.filter(Boolean).join("\n\n") + "\n" };
}

export function writeBindings(root: string, revision: string, path: string) {
  const source = readFileSync(join(root, "packages", path + ".ts"), "utf8");
  if (!/OperationMethod|\bAPI\.(?:make\w*|op\w*)\(/.test(source)) return [];
  const result = bind(revision, path, source);
  if (!result.operations.length) return [];
  const dir = join(root, "blood", path);
  mkdirSync(dir, { recursive: true });
  const manifest = { revision, path, operations: result.operations };
  writeFileSync(join(dir, "operations.json"), JSON.stringify(manifest) + "\n");
  writeFileSync(join(dir, "package.blood"), 'Package { name: "sdk" }\n');
  copyFileSync(join(import.meta.dir, "../runtime/distilled.blood"), join(dir, "distilled.blood"));
  writeFileSync(join(dir, "api.blood"), result.source);
  return result.operations;
}
