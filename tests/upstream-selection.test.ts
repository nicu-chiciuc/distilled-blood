import { expect, test } from "bun:test";
import { protocolTests } from "./vitest/select.ts";

test("discover shifted, repeated and parameterized upstream calls without editing the suite", () => {
  const suite = [
    "// getNamespace(ns) in a comment",
    'test("getNamespace(ns) in a title", () => unrelated());',
    'test("new 🩸 case", () => { getNamespace(ns); getNamespace(ns) });',
    "for (const code of codes) test(`code ${code}`, () => globalCase(code));",
    'test("a global API key sends X-Auth-Key and X-Auth-Email instead", () => getNamespace(ns));',
    "getNamespace(ns);",
  ].join("\n");
  expect(protocolTests(suite)).toEqual([3, 4]);
  expect(protocolTests("\n\n" + suite)).toEqual([5, 6]);
});

test("missing and malformed test sources fail discovery", () => {
  expect(() => protocolTests("")).toThrow("No supported");
  expect(() => protocolTests("test(")).toThrow();
});
