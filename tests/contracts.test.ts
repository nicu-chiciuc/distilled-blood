import { fixtures } from "./blood.ts";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "bun:test";
import { contracts } from "../src/contracts.ts";

const parse = (types: string, input = "In", output = "Out", kind = "OperationMethod") =>
  contracts(
    "demo.ts",
    `${types}\nexport const getThing: API.${kind}<${input}, ${output}, Err, Ctx> = API.make(() => ({}));`,
  )[0]!;

const types = `
  export type Kind = "a" | "b";
  export interface In {
    /** exact names */
    accountId: string;
    type?: Kind | (string & {}) | undefined;
    note?: string | null | undefined;
    parent: string | null;
    "x-$id"?: number | undefined;
    self?: boolean | undefined;
    secret: string | Redacted.Redacted<string>;
  }
  export interface Node { id: string; children?: Node[] | undefined }
  export type Attr =
    | { S: string; L?: undefined; B?: undefined }
    | { S?: undefined; L: Attr[]; B?: undefined }
    | { S?: undefined; L?: undefined; B: Uint8Array };
  export interface Out {
    at?: Date | undefined;
    tags?: { [key: string]: string | undefined } | undefined;
    tree: Node;
    item?: Attr | undefined;
    any: unknown;
    mixed?: string | number | null | undefined;
    gone: string | null | undefined;
  }`;

test("SDK names, optionality and explicit nulls survive", () => {
  const c = parse(types, "In & RegionInput");
  expect(c).toMatchObject({ name: "getThing", kind: "OperationMethod" });
  expect([c.input, c.output]).toEqual(["GetThingInput", "GetThingOutput"]);
  for (const line of [
    "pub r#accountId: str",
    "pub r#type: Option<str>",
    "pub r#note: Option<Option<str>>",
    "pub r#parent: Option<str>",
    'rename: "x-$$id")\n    pub r#f_x_id: Option<f64>',
    "pub r#secret: str",
    "pub r#region: Option<str>",
    "pub r#tags: Option<Map<str, str>>",
    "pub r#children: Option<Vec<GetThingOutput_Node>>",
    "pub r#L: Option<Vec<GetThingOutput_Item>>",
    "pub r#any: Option<std.json.Value>",
    "pub r#gone: Option<str>",
  ])
    expect(c.code).toContain(line);
  expect(c.fallbacks).toEqual([
    "output.at: type Date",
    "output.any: unknown",
    "output.mixed: union",
    "output.item.B: type Uint8Array",
  ]);
});

test("heritage, Omit and inline objects are flattened", () => {
  const c = parse(
    `interface Base { id: string; name: string }
     interface In extends Omit<Base, "id"> { opts: { deep: boolean } }
     type Out = Base[];`,
    undefined,
    undefined,
    "PaginatedOperationMethod",
  );
  expect(c.kind).toBe("PaginatedOperationMethod");
  expect(c.code).not.toContain("Input {\n    pub r#id");
  expect(c.code).toContain("pub r#opts: GetThingInput_Opts");
  expect(c.output).toBe("Vec<GetThingOutput_Base>");
  expect(c.fallbacks).toEqual([]);
});

test("intersections narrow properties and overloads keep a raw output", () => {
  const c = parse(`interface Item { id?: string; tag?: string }
    interface List { items?: Item[]; next?: string }
    interface In { a: string } type Out = List & { items: (Item & { id: string })[] };`);
  expect(c.fallbacks).toEqual([]);
  expect(c.code).toContain("{\n    pub r#items: Vec<GetThingOutput_ItemsItem>");
  expect(c.code).toContain("{\n    pub r#id: str,\n    @std.Json(omit_empty: true)\n    pub r#tag");
  const sig = (out: string) => `API.OperationMethod<In, ${out}, E, C>`;
  const [over] = contracts(
    "demo.ts",
    `interface In { a: string }
     export const get: ${sig("In")} & ${sig("string")} = make();`,
  );
  expect(over).toMatchObject({ input: "GetInput", output: "std.json.Value" });
  expect(over!.fallbacks).toEqual(["output: overloaded"]);
});

test("unsupported roots and infinitely sized types stay raw JSON", () => {
  const c = parse(
    `interface In {}
     type Out = Stream.Stream<string>;`,
  );
  expect([c.input, c.output, c.code]).toEqual(["std.json.Value", "std.json.Value", ""]);
  expect(c.fallbacks).toEqual(["input: empty object", "output: type Stream.Stream"]);
  const loop = parse("interface In { next?: In } type Out = Out[] | null;");
  expect(loop.code).toContain("pub r#next: Option<std.json.Value>");
  expect(loop.fallbacks).toEqual(["input.next: recursive value", "output[]: recursive alias"]);
});

test("the budget degrades deep types, not the outermost ones", () => {
  const deep = Array.from({ length: 40 }, (_, i) => `interface T${i} { a: string; n: T${i + 1} }`);
  const c = parse(`${deep.join("\n")} interface T40 { a: string } type In = T0; type Out = T0;`);
  expect(c.code.match(/pub struct/g)).toHaveLength(24);
  expect(c.fallbacks.every((f) => f.endsWith(": type budget"))).toBe(true);
});

test("operations in a module never share a type name", () => {
  const op = "API.OperationMethod<In, In, E, C> = API.make(() => ({}));";
  const all = contracts(
    "demo.ts",
    `interface In { a: string } const hidden: ${op}
     export const getUser: ${op} export const GetUser: ${op} export const get_user: ${op}`,
  );
  const structs = all.flatMap((c) => [...c.code.matchAll(/struct (\w+)/g)].map((m) => m[1]));
  expect(all).toHaveLength(3);
  expect(new Set(structs).size).toBe(6);
});

const blood = resolve(import.meta.dir, "../.cache/blood/blood");
test.skipIf(!existsSync(blood))(
  "the compiler accepts the types and round-trips JSON",
  async () => {
    const c = parse(types);
    const cache = resolve(import.meta.dir, "../.cache/contracts-test");
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "run-"));
    // Blood renders whole f64 values as 1.0, which JSON.parse reads back as 1.
    const input = `{"accountId":"a","type":"b","note":null,"parent":null,"x-$id":1.5,"self":false,"secret":"s"}`;
    const output = `{"tags":{"k":"v"},"tree":{"id":"r","children":[{"id":"c"}]},"item":{"L":[{"S":"s"}]},"mixed":2}`;
    const literal = (s: string) => JSON.stringify(s).replaceAll("$", "$$$$");
    const omitted = `{"accountId":"a","parent":null,"secret":"s"}`;
    try {
      writeFileSync(join(dir, "package.blood"), 'Package { name: "probe", entry: "probe.main" }\n');
      writeFileSync(
        join(dir, "main.blood"),
        `namespace probe\n\n${c.code}\n\npub fn main() {}\n
test "output" {
    let v = std.json.decode<${c.output}>(${literal(output)})?
    assert std.json.encode(v) == ${literal(output)}
}
test "omitted" {
    let v = std.json.decode<${c.input}>(${literal(omitted)})?
    assert std.json.encode(v) == ${literal(omitted)}
}
test "null" {
    let v = std.json.decode<${c.input}>(${literal(input)})?
    v.note = .Some(.None)
    assert std.json.encode(v) == ${literal(input)}
}
`,
      );
      await fixtures(blood, dir, 3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60_000,
);
