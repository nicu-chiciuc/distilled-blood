import { expect, test } from "bun:test";
import { checkOperations } from "../generator/upstream-worker";

const list = "r2.stable#listBuckets:PaginatedOperationMethod";
const get = "r2.stable#getBucket:OperationMethod";

test("matching modules can arrive in a different order", () => {
  expect(() => checkOperations([list, get], [get, list])).not.toThrow();
});

test("empty, incomplete and duplicate operation sets are rejected", () => {
  expect(() => checkOperations([], [])).toThrow("SDK mismatch");
  expect(() => checkOperations([list], [list, get])).toThrow("Missing: " + get);
  expect(() => checkOperations([get, list], [list])).toThrow("Extra: " + get);
  expect(() => checkOperations([list, list], [list, list])).toThrow("SDK mismatch");
});

test("moving a route, changing its stability or dropping pagination breaks parity", () => {
  for (const changed of [
    list.replace("r2.", "workers."),
    list.replace(".stable", ".unstable"),
    list.replace("Paginated", ""),
  ])
    expect(() => checkOperations([changed], [list])).toThrow("SDK mismatch");
});
