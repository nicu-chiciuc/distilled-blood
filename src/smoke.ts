import { deepStrictEqual } from "node:assert";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { blood } from "./generate.ts";
import { cache } from "./upstream.ts";
import { releaseRoot } from "./snapshot.ts";

export async function smoke(root: string) {
  const { revision } = JSON.parse(readFileSync(join(root, "summary.json"), "utf8"));
  const host = join(import.meta.dir, "fixture-host.ts");
  const tmp = mkdtempSync(join(cache, "smoke-"));
  const env = {
    PATH: process.env.PATH,
    HOME: tmp,
    SDK_SNAPSHOT: root,
    SDK_HOST: host,
    BUN_EXECUTABLE: process.execPath,
  };
  try {
    // Execute each fixture in a fresh process, just like the Blood layer does.
    function fixture(name: string, input: unknown) {
      return JSON.parse(
        execFileSync(process.execPath, ["--no-env-file", host, revision + "/" + name], {
          cwd: tmp,
          encoding: "utf8",
          input: JSON.stringify(input),
          env,
          timeout: 15000,
        }),
      );
    }
    deepStrictEqual(
      fixture("cloudflare/src/services/accounts#listAccounts", { perPage: 2 }).result[0].id,
      "a",
    );
    deepStrictEqual(fixture("tencentcloud/src/services/cvm#describeInstances", {}).TotalCount, 4);
    const events = fixture("x/src/services/x#activityStream", [1, {}]);
    deepStrictEqual(events.items.length, 1);
    deepStrictEqual(events.items[0].data.event_uuid, "first");
    for (const f of ["api.blood", "distilled.blood"])
      copyFileSync(join(root, "blood/aws/src/services/dynamodb", f), join(tmp, f));
    copyFileSync(
      join(import.meta.dir, "../examples/distilled/main.blood"),
      join(tmp, "main.blood"),
    );
    writeFileSync(join(tmp, "package.blood"), 'Package { name: "sdk", entry: "sdk.main" }\n');
    execFileSync(blood, ["build"], {
      cwd: tmp,
      stdio: "inherit",
      env: { ...env, HOME: process.env.HOME },
    });
    execFileSync(join(tmp, "sdk"), [], { cwd: tmp, env, timeout: 40000 });
    console.log(
      "Offline fixtures passed for Cloudflare, Tencent Cloud, X events and compiled Blood → DynamoDB",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const { revision } = JSON.parse(readFileSync(join(import.meta.dir, "../sdk.lock.json"), "utf8"));
  await smoke(process.argv[2] ? resolve(process.argv[2]) : join(releaseRoot, revision));
}
