import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { finishSnapshot } from "../generator/sync.ts";
import { cache } from "../generator/upstream.ts";

test("only successful checks replace a snapshot and clear its failure report", async () => {
  mkdirSync(cache, { recursive: true });
  const base = mkdtempSync(join(cache, "sync-test-"));
  const dest = join(base, "snapshot"),
    failure = dest + "-failure.json";
  const summary = { revision: "test", check: true, smithy: { failedModules: 0 }, graphql: [] };
  const attempt = async (checked: boolean, replay: () => Promise<unknown>) => {
    const stage = mkdtempSync(join(base, "stage-"));
    try {
      mkdirSync(join(stage, "out"));
      writeFileSync(
        join(stage, "out", "all-checks.json"),
        JSON.stringify({ modules: [{ key: "actions", checked }] }),
      );
      await finishSnapshot(
        stage,
        dest,
        { ...summary, smithy: { failedModules: checked ? 0 : 1 } },
        replay,
      );
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  };
  try {
    mkdirSync(dest);
    const prior = join(dest, "prior");
    writeFileSync(prior, "old");
    const success = async () => ({ ok: true });
    await expect(attempt(false, success)).rejects.toThrow("Compiler checks failed");
    expect(JSON.parse(readFileSync(failure, "utf8"))).toMatchObject({
      stage: "compiler",
      failed: [{ key: "actions", checked: false }],
    });
    await expect(
      attempt(true, async () => {
        throw Error("wrong status");
      }),
    ).rejects.toThrow("Protocol checks failed");
    expect(JSON.parse(readFileSync(failure, "utf8"))).toMatchObject({
      stage: "protocol",
      revision: "test",
      error: "wrong status",
      checks: { modules: [{ key: "actions", checked: true }] },
    });
    expect(readFileSync(prior, "utf8")).toBe("old");
    await attempt(true, success);
    expect(existsSync(failure)).toBe(false);
    expect(existsSync(prior)).toBe(false);
    expect(JSON.parse(readFileSync(join(dest, "protocol.json"), "utf8"))).toEqual({ ok: true });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
