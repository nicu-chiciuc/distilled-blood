import { expect, test } from "bun:test";
import { pattern, selectedNames } from "./vitest/select.ts";

const example = { title: "get(1) [GET]?", ancestorTitles: ["suite"], status: "passed" };

test("new upstream cases run by default and test names match literally", () => {
  const names = selectedNames([example, { ...example, title: "other" }], ["other"]);
  const match = new RegExp(pattern(names));
  expect(match.test("suite > get(1) [GET]?")).toBe(true);
  expect(match.test("suite > get(1) [GET]? extra")).toBe(false);
  expect(match.test("suite > other")).toBe(false);
});

test("skips, missing exclusions and ambiguous upstream cases require review", () => {
  expect(() => selectedNames([], [])).toThrow("Empty");
  expect(() => selectedNames([{ ...example, status: "pending" }], [])).toThrow("did not pass");
  expect(() => selectedNames([example], ["gone"])).toThrow("Missing");
  expect(() => selectedNames([example, example], [])).toThrow("ambiguous");
});
