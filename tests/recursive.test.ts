import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Shapes } from "../generator/decode.ts";
import { load, render, writePackage } from "../generator/generate.ts";
import type { Model } from "../generator/model.ts";
import { linksFor } from "../generator/recursive.ts";
import { structRuntime } from "../generator/struct.ts";
import { fixtures } from "./blood.ts";

const required = { "smithy.api#required": {} };
const model: Model = {
  provider: "test",
  resource: "recursive",
  tier: "stable",
  operations: [],
  shapes: {
    Parent: {
      type: "structure",
      members: {
        name: { target: "smithy.api#String", traits: required },
        children: { target: "Children" },
      },
    },
    Children: { type: "list", member: { target: "Child" } },
    Child: {
      type: "structure",
      members: {
        id: { target: "smithy.api#Integer", traits: required },
        owner: { target: "Parent" },
        next: { target: "Child" },
      },
    },
    Single: { type: "structure", members: { parent: { target: "Single" } } },
  },
};

test("Overlapping cycles use the same typed references whichever root is generated first", () => {
  expect(linksFor(model)).toEqual(new Set(["Parent", "Child"]));
  for (const root of ["Parent", "Child"]) {
    const graph = new Shapes(new Set());
    expect(graph.resolve(model, root)).toBe("Model" + root);
    expect(graph.resolve(model, "Parent")).toBe("ModelParent");
    expect(graph.resolve(model, "Child")).toBe("ModelChild");
    expect(graph.code()).toContain("r#children: Option<Vec<ModelChildRef>>");
    expect(graph.code()).toContain("r#owner: Option<ModelParentRef>");
    expect(graph.code()).toContain("r#next: Option<ModelChildRef>");
    expect(graph.code()).not.toContain("std.json.Value");
    graph.resolve(model, "Single");
    expect(graph.code()).toContain("r#parent: Option<Nested<ModelSingle>>");
  }
});

const cache = resolve(import.meta.dir, "../.cache");
const blood = resolve(process.env.BLOOD_BIN ?? join(cache, "blood/blood"));

test.skipIf(!existsSync(blood))(
  "Blood validates recursive values on decode and prevents constructing a reference from raw bytes",
  () => {
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "recursive-test-"));
    try {
      const graph = new Shapes(new Set());
      graph.resolve(model, "Parent");
      writeFileSync(join(dir, "package.blood"), 'Package { name: "sdk" }\n');
      writeFileSync(
        join(dir, "api.blood"),
        `namespace sdk
${structRuntime}
${graph.code()}
`,
      );
      writeFileSync(
        join(dir, "client.blood"),
        `namespace consumer

test "typed constructor and recursive read" {
    let p = sdk.ModelParentRef.new(sdk.ModelParent { name: "p" })
    let a = sdk.ModelChildRef.new(sdk.ModelChild { id: 1, owner: .Some(move p) })
    let b = sdk.ModelChildRef.new(sdk.ModelChild { id: 2, next: .Some(move a) })
    let tree = sdk.ModelParent { name: "root", children: .Some([move b]) }
    let wire = r#"{"name":"root","children":[{"id":2,"next":{"id":1,"owner":{"name":"p"}}}]}"#
    assert std.json.encode(tree) == wire
    let checked = std.json.decode<sdk.ModelParentRef>(wire)?
    let result = checked.get()?
    assert result.name == "root"
    if result.children is .Some(children) {
        assert children[0].get()?.id == 2
    } else { assert false }
    assert std.json.encode(result) == wire
}

test "deep invalid values fail before get" {
    let wrong = r#"{"name":"root","children":[{"id":2,"next":{"id":1,"owner":{"name":false}}}]}"#
    let absent = r#"{"name":"root","children":[{"id":2,"next":{}}]}"#
    assert (try std.json.decode<sdk.ModelParentRef>(wrong)) is .Err(_)
    assert (try std.json.decode<sdk.ModelParentRef>(absent)) is .Err(_)
}
`,
      );
      fixtures(blood, dir, 2);

      writeFileSync(
        join(dir, "forge.blood"),
        `namespace consumer
test "cannot forge a typed reference" {
    let invalid = sdk.ModelParentRef { raw: "123" }
    assert std.json.encode(invalid) == "123"
}
`,
      );
      const path = join(dir, "negative.json");
      const check = spawnSync(
        "/bin/sh",
        ["-c", 'exec "$1" check --json > "$2" 2>&1', "blood-check", blood, path],
        { cwd: dir, timeout: 30_000 },
      );
      expect(check.status).not.toBe(0);
      const verdict = JSON.parse(readFileSync(path, "utf8"));
      expect(verdict.ok).toBe(false);
      expect(verdict.diagnostics.join("\n")).toContain("privacy_violation");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60_000,
);

test.skipIf(process.env.DISTILLED_REAL_MODELS !== "1")(
  "The real Elasticsearch count request accepts a typed recursive bool.must query",
  () => {
    const model = load("elasticsearch", "elasticsearch.stable");
    const dir = mkdtempSync(join(cache, "recursive-test-"));
    try {
      writePackage(dir, render([{ model, pick: ["count"] }]));
      writeFileSync(
        join(dir, "count_test.blood"),
        `namespace sdk

test "recursive bool query in count" {
    let child = ModelTypesQueryDslQueryContainer { r#match_all: .Some(ModelTypesQueryDslMatchAllQuery {}) }
    let link = ModelTypesQueryDslQueryContainerRef.new(child)
    let b = ModelTypesQueryDslBoolQuery { r#must: .Some(.TypesQueryDslQueryContainer(move link)) }
    let q = ModelTypesQueryDslQueryContainer { r#bool: .Some(move b) }
    let req = prepare_count(CountRequest { r#query: .Some(move q) })?
    assert req.path == "/_count"
    assert req.body == r#"{"query":{"bool":{"must":{"match_all":{}}}}}"#
    let nested = std.json.decode<ModelTypesQueryDslQueryContainerRef>(r#"{"match_all":{}}"#)?
    assert nested.get()?.r#match_all is .Some(_)
    assert (try std.json.decode<ModelTypesQueryDslQueryContainerRef>(r#"{"match_all":"bad"}"#)) is .Err(_)
}
`,
      );
      fixtures(blood, dir, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
