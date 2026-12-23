import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// Keep the structured verdict separate from Bun's test output capture.
export function fixtures(blood: string, cwd: string, count: number) {
  const path = join(cwd, "verdict.json");
  const result = spawnSync(
    "/bin/sh",
    ["-c", 'exec "$1" test --json > "$2" 2>&1', "blood-test", blood, path],
    {
      cwd,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        BLOOD_NO_VERDICT_CACHE: "1",
      },
    },
  );
  const log = readFileSync(path, "utf8");
  expect(result.status, log).toBe(0);
  expect(JSON.parse(log)).toMatchObject({
    ok: true,
    executed: count,
    passed: count,
    failed: 0,
    refused: 0,
  });
}
