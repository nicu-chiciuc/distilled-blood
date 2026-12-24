// The model Distilled generates an SDK from.
//
// The TypeScript it publishes has one kind of number. The model still says which numbers
// are whole. It comes from running Distilled's own converter, so it has Distilled's names
// and Distilled's corrections to the API's spec.
import { basename, join } from "node:path";
import type { Described, Member, Type } from "./describe.ts";
import { sources } from "./distilled.ts";

interface Target {
  target: string;
}
interface Shape {
  type: string;
  members?: Record<string, Target & { traits?: Record<string, unknown> }>;
  /** What a list or a map holds. */
  member?: Target;
  value?: Target;
  input?: Target;
  output?: Target;
}
type Model = Record<string, Shape>;

const converted = new Map<string, Promise<Map<string, Model>>>();
/** An SDK's models, by the name of the service module generated from each. */
export function models(sdk: string): Promise<Map<string, Model>> {
  // The converter is a script, so it runs only the first time it is imported.
  const known = converted.get(sdk) ?? convert(sdk);
  converted.set(sdk, known);
  return known;
}

async function convert(sdk: string): Promise<Map<string, Model>> {
  const root = sources(sdk);
  const { collectModels } = await import(join(root, "../dev/src/codegen/models.ts"));
  // The converter reports its progress.
  const log = console.log;
  console.log = () => {};
  try {
    const written: ReadonlyMap<string, string> = await collectModels(
      () => import(join(root, "scripts/convert.ts")),
    );
    if (!written.size) throw Error("Distilled's converter wrote no model for " + sdk);
    return new Map(
      [...written].map(([file, text]) => [basename(file, ".json"), JSON.parse(text).shapes]),
    );
  } finally {
    console.log = log;
  }
}

const whole = /^(smithy\.api#(Primitive)?(Integer|Long|Short|Byte)|smithy\.api#BigInteger)$/;
const wholeShape = new Set(["integer", "long", "short", "byte", "bigInteger", "intEnum"]);
const decimal = /^smithy\.api#(Primitive)?(Double|Float)$|^smithy\.api#BigDecimal$/;
const decimalShape = new Set(["double", "float", "bigDecimal"]);

/** The same operation with its whole numbers marked, and the numbers the model is silent about. */
export function markWhole(op: Described, model: Model, operation: string) {
  const silent: string[] = [];
  const name = "#" + operation[0]!.toUpperCase() + operation.slice(1);
  const id = Object.keys(model).find((id) => id.endsWith(name) && model[id]!.type === "operation");
  if (!id) throw Error("Distilled's model has no operation for " + operation);
  const types: Type[] = [];
  const memo = new Map<string, number>();

  /** A type beside the shapes it can come from: one, or every alternative of a union. */
  function walk(at: number, from: string[], path: string): number {
    // Each shape once, so that a type containing itself comes back to where it was.
    const targets = [...new Set(from.flatMap((t) => alternatives(t)))].sort();
    const key = at + ":" + targets.join();
    const seen = memo.get(key);
    if (seen !== undefined) return seen;
    const type = { ...op.types[at]! };
    const mine = types.push(type) - 1;
    memo.set(key, mine);
    if (type.kind === "Number") {
      const isWhole = targets.some((t) => whole.test(t) || wholeShape.has(model[t]?.type ?? ""));
      const isDecimal = targets.some(
        (t) => decimal.test(t) || decimalShape.has(model[t]?.type ?? ""),
      );
      if (isWhole && !isDecimal) type.whole = true;
      if (!isWhole && !isDecimal) silent.push(path);
    }
    const shapes = targets.flatMap((t) => model[t] ?? []);
    if (type.members)
      type.members = type.members.map((m) => {
        const found = shapes.flatMap((s) => memberOf(s, m)?.target ?? []);
        return { ...m, of: walk(m.of, found, `${path}.${m.key}`) };
      });
    if (type.item !== undefined) {
      const found = shapes.flatMap((s) => (s.member ?? s.value)?.target ?? []);
      type.item = walk(type.item, found, path + "[]");
    }
    // Which alternative is which isn't recorded, so each is told of them all.
    if (type.arms) type.arms = type.arms.map((arm) => walk(arm, targets, path));
    return mine;
  }

  function alternatives(target: string, above: readonly string[] = []): string[] {
    const shape = model[target];
    if (shape?.type !== "union" || above.includes(target)) return [target];
    return Object.values(shape.members ?? {}).flatMap((m) =>
      alternatives(m.target, [...above, target]),
    );
  }

  /** The model wraps a body that isn't an object in a shape with one member. */
  function body(target: string, at: number) {
    const only = Object.values(model[target]?.members ?? {});
    return op.types[at]!.bare && only.length === 1 ? only[0]!.target : target;
  }
  const { input: asked, output: answered } = model[id]!;
  const input = walk(op.input, [body(asked?.target ?? "", op.input)], operation);
  const output = walk(op.output, [body(answered?.target ?? "", op.output)], operation + "()");
  return { op: { ...op, types, input, output }, silent };
}

/** A member has one name for callers and can have another in the model or on the wire. */
function memberOf(shape: Shape, m: Member) {
  const members = shape.members ?? {};
  if (members[m.key]) return members[m.key];
  const names = new Set([m.key, m.wire, m.name].filter(Boolean));
  return Object.entries(members).find(
    ([name, { traits = {} }]) =>
      names.has(name) ||
      ["jsonName", "httpQuery", "httpHeader"].some((t) => {
        const given = traits["smithy.api#" + t];
        return typeof given === "string" && (names.has(given) || names.has(given.toLowerCase()));
      }),
  )?.[1];
}
