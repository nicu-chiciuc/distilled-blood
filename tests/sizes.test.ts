import { expect, test } from "bun:test";
import { reachable, smithyGraph, typescriptGraph } from "../generator/sizes.ts";

test("Smithy follows lists, maps and every union arm, counting a recursive shape once", () => {
  const graph = smithyGraph({
    provider: "unit",
    resource: "things",
    tier: "stable",
    operations: [],
    shapes: {
      Input: {
        type: "structure",
        members: {
          array: { target: "List" },
          mapping: { target: "Map" },
          choice: { target: "Choice" },
        },
      },
      List: { type: "list", member: { target: "Item" } },
      Map: { type: "map", value: { target: "Item" } },
      Choice: {
        type: "union",
        members: { item: { target: "Item" }, related: { target: "Related" } },
      },
      Item: {
        type: "structure",
        members: { next: { target: "Item" }, parent: { target: "Input" } },
      },
      Related: { type: "structure", members: { title: { target: "smithy.api#String" } } },
    },
  });
  expect(graph.direct("Input")).toBe(3);
  expect(reachable(graph.defs, "Input")).toEqual({ fields: 6, structures: 3, variants: 2 });
});

test("SDK overloads, aliases and type references keep direct and reachable counts distinct", () => {
  const graph = typescriptGraph(
    "things.ts",
    `
interface Base { id: string }
interface Input extends Base { children: Array<Input>; detail: Detail | undefined; shared: Detail }
type Detail = { item: string; other?: undefined } | { item?: never; other: string };
interface Output { rows: Input[]; info?: ImportedPagination }
export const read: API.OperationMethod<Input & { id2: string }, Output, Err, Ctx> & API.OperationMethod<Input,string,Err,Ctx> = call();
`,
  );
  expect(graph.operations.length).toBe(2);
  const op = graph.operations[0]!;
  expect(graph.direct(op.input)).toBe(5);
  expect(graph.direct(op.output)).toBe(2);
  expect(graph.direct("Detail")).toBe(1);
  expect(reachable(graph.defs, op.input)).toEqual({ fields: 7, structures: 5, variants: 0 });
  expect(reachable(graph.defs, op.output)).toEqual({
    fields: 8,
    structures: 5,
    variants: 0,
    external: ["ImportedPagination"],
  });
});
