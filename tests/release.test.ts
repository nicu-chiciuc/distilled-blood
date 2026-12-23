import { expect, test } from "bun:test";
import { Effect, Redacted, Stream } from "effect";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bind } from "../src/bindings.ts";
import { batch, fromWire, lookup, toWire } from "../src/bridge.ts";
import { delta, inventory, totals } from "../src/inventory.ts";
import { cache } from "../src/upstream.ts";
import { commit } from "../src/snapshot.ts";

const one = "1".repeat(40),
  two = "2".repeat(40);
const source = (op: string, kind = "OperationMethod") => `
export interface Input { a: string; b?: number }
export interface Output { success: boolean }
export const ${op}: API.${kind}<Input,Output,Error,Context> = API.make(() => ({}));`;
const key = "future-api/src/extra/unstable-services/things";
function temp(fn: (dir: string) => void) {
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "release-test-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a new provider, sub-API and stability tier appear without a registry edit", () =>
  temp((dir) => {
    const name = join(dir, "packages", key + ".ts");
    mkdirSync(join(name, ".."), { recursive: true });
    writeFileSync(name, source("old"));
    const before = inventory(dir, one);
    expect(totals(before).emitted).toBe(1);
    writeFileSync(name, source("newName", "PaginatedOperationMethod"));
    const after = inventory(dir, two);
    const changes = delta(before, after);
    expect(changes.added).toEqual([key + "#newName:PaginatedOperationMethod"]);
    expect(changes.removed).toEqual([key + "#old:OperationMethod"]);
    expect(changes.changedModules).toEqual([key]);
    expect(lookup(dir, two + "/" + key + "#newName").op.name).toBe("newName");
    for (const id of [
      one + "/" + key + "#newName",
      two + "/" + key + "#constructor",
      two + "/../" + key + "#newName",
    ])
      expect(() => lookup(dir, id)).toThrow("Unknown operation");
  }));

test("unknown constructors and operation kinds stop generation", () => {
  expect(() => bind(one, key, source("newThing", "DuplexOperationMethod"))).toThrow(
    "New operation kind",
  );
  expect(() => bind(one, key, "export const newThing = API.make(() => ({}));")).toThrow(
    "Unmatched",
  );
  expect(() => commit("--upload-pack")).toThrow("Expected a release tag");
});

test("normalization preserves distinct operations and their source identifiers", () => {
  const api = bind(
    one,
    key,
    source("getURL") +
      "\nexport const getUrl: API.OperationMethod<Input,Output,Error,Context> = API.make(() => ({}));",
  );
  expect(api.operations.map((o) => o.fn)).toEqual(["get_url", "get_url_2"]);
  expect(api.source).toContain(key + "#getURL");
  expect(api.source).toContain(key + "#getUrl");
});

test("typed nulls, byte buffers, dates, integers and literal tag keys survive the boundary", () => {
  const value = {
    a: null,
    b: [1, null],
    d: new Date("2026-02-12T00:00:00Z"),
    bytes: new Uint8Array([44, 0, 8]),
    x: 10000000000000000001n,
    literal: { $bytes: "keep" },
  };
  expect(fromWire(JSON.parse(JSON.stringify(toWire(value))))).toEqual(value);
  expect(() => fromWire({ $bytes: "not_base64" })).toThrow();
  expect(() => toWire({ value: Redacted.make("hidden") })).toThrow("Unsupported SDK value");
  expect(() => toWire(NaN)).toThrow();
});

test("stream methods consume just the requested prefix and reject invalid limits before calling", async () => {
  const service = () => Stream.make("a", "b", "c");
  const effect = batch(service, [2, {}]) as Effect.Effect<unknown>;
  expect(await Effect.runPromise(effect)).toEqual({ items: ["a", "b"] });
  for (const n of [0, 0.5, 1001])
    expect(() =>
      batch(() => {
        throw Error("was called");
      }, [n, {}]),
    ).toThrow("Unsupported SDK value");
  expect(bind(one, key, source("events", "StreamingOperationMethod")).source).toContain(
    "fn r#take_events",
  );
});
