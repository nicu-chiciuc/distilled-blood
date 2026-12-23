// Opt-in after extracting the Reddit Ads and GitLab Instance models.
// Compile the widest real structures as complete types, with sparse examples.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Shapes } from "./decode.ts";
import { blood, load, render, writePackage } from "./generate.ts";
import type { Model } from "./model.ts";
import { cache } from "./upstream.ts";

function verify() {
  const graph = new Shapes(new Set());
  const tests: string[] = [];
  const widths: Record<string, number> = {};
  function roundTrip(model: Model, id: string, payload: object, assertions: string[]) {
    graph.begin();
    const name = graph.resolve(model, id);
    widths[id] = Object.keys(model.shapes[id].members ?? {}).length;
    tests.push(`test "round trip ${name}" {
    let raw = ${JSON.stringify(JSON.stringify(payload))}
    let item = std.json.decode<${name}>(raw)?
${assertions.map((check) => "    assert " + check).join("\n")}
    assert std.json.encode(item) == raw
}`);
  }

  roundTrip(
    load("reddit", "ads.stable"),
    "com.reddit.ads#ComponentsSchemaReportMetric",
    {
      ad_id: "a",
      app_install_add_payment_info_count: null,
      language: "b",
    },
    [
      'item.ad_id is .Some("a")',
      "item.app_install_add_payment_info_count is .Some(.None)",
      'item.language is .Some(.Some("b"))',
    ],
  );
  const gitlab = load("gitlab", "instance.stable");
  roundTrip(
    gitlab,
    "com.gitlab.instance#PutApplicationSettingsRequest",
    {
      admin_mode: null,
      auto_duo_code_review_on_push_enabled: "a",
    },
    [
      "item.admin_mode is .Some(.None)",
      'item.auto_duo_code_review_on_push_enabled is .Some(.Some("a"))',
    ],
  );
  roundTrip(
    gitlab,
    "com.gitlab.instance#APIEntitiesApplicationSetting",
    {
      id: "x",
      lock_ai_governance_mcp_auditing_enabled: true,
    },
    ['item.id is .Some("x")', "item.lock_ai_governance_mcp_auditing_enabled is .Some(true)"],
  );

  // Exercise the same resolver and Nested<T> runtime on a recursive model.
  const node = "example#Node";
  roundTrip(
    {
      provider: "fixture",
      resource: "tree",
      tier: "stable",
      shapes: {
        [node]: {
          type: "structure",
          members: { next: { target: node }, id: { target: "smithy.api#String" } },
        },
      },
      operations: [],
    },
    node,
    { next: { next: { id: "c" }, id: "b" }, id: "a" },
    ["item.next is .Some(_)", 'item.id is .Some("a")'],
  );

  const pkg = render([]);
  const cwd = mkdtempSync(join(cache, "width-check-"));
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    BLOOD_NO_VERDICT_CACHE: "1",
  };
  try {
    pkg.source += [graph.code(), ...tests].join("\n\n") + "\n";
    writePackage(cwd, pkg);
    execFileSync(blood, ["check"], { cwd, env, stdio: "inherit" });
    const verdict = JSON.parse(
      execFileSync(blood, ["test", "--engine", "native", "--json"], { cwd, env, encoding: "utf8" }),
    );
    if (!verdict.ok || verdict.executed !== tests.length || verdict.passed !== tests.length)
      throw Error("Incomplete native round trips: " + JSON.stringify(verdict));
    console.log({ revision: pkg.revision, widths, nativeRoundTrips: verdict.passed });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (import.meta.main) verify();
