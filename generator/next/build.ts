import { join } from "node:path";
import { writeFileSync, copyFileSync } from "node:fs";
import { load } from "../generate.ts";
import { git, revision } from "../upstream.ts";
import { repository } from "../snapshot.ts";
import { structHelpers } from "../struct.ts";
import { workspace, out } from "./workspace.ts";
import { render } from "./emit.ts";

export const selection = {
  "stripe/stripe.stable": ["CreateEntitlementsFeature"],
  "aws/dynamodb.stable": ["getItem"],
  "cloudflare/zones.stable": ["listZones"],
  "cloudflare/accounts.stable": ["listAccounts"],
  "cloudflare/secrets_store.unstable": ["listSecrets"],
  "cloudflare/r2.stable": ["getBucket", "createTemporaryCredentials"],
};
export function build(dir = out) {
  const packages = Object.entries(selection).map(([path, ops]) => {
    const [provider, key] = path.split("/");
    const model = load(provider, key);
    const service =
      (model.tier === "stable" ? "" : "unstable-") + "services/" + model.resource + ".ts";
    const source = git(repository, "show", revision + ":packages/" + provider + "/src/" + service);
    const name =
      provider +
      "." +
      (model.tier === "stable" ? "" : "unstable.") +
      (provider === model.resource ? "api" : model.resource);
    return { name, ...render(model, source, ops, name) };
  });
  const version = /^export const API_VERSION = "(\d{4}-\d{2}-\d{2}\.[a-z]+)";/m.exec(
    git(repository, "show", revision + ":packages/stripe/src/api-version.ts"),
  )?.[1];
  if (!version) throw Error("Stripe API version is missing");
  workspace(
    dir,
    packages.map((pkg) => pkg.name),
  );
  writeFileSync(
    join(dir, "stripe/version.blood"),
    'namespace stripe\n\npub fn version() -> str { "' + version + '" }\n',
  );
  writeFileSync(join(dir, "sdk/fields.blood"), "namespace sdk\n\n" + structHelpers("pub") + "\n");
  for (const pkg of packages) {
    writeFileSync(join(dir, pkg.name, "api.blood"), pkg.source);
    writeFileSync(
      join(dir, pkg.name, "contract.json"),
      JSON.stringify({ revision, operations: pkg.plans }, null, 2) + "\n",
    );
  }
  copyFileSync(
    join(import.meta.dir, "../../next/replay/main.blood"),
    join(dir, "replay/main.blood"),
  );
  for (const file of ["tests.blood", "main.blood"])
    copyFileSync(join(import.meta.dir, "../../next/app", file), join(dir, "app", file));
}
if (import.meta.main) build();
