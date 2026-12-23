import { appendFileSync } from "node:fs";
import release from "../sdk.lock.json";
import { latest } from "./snapshot.ts";
import { revision } from "./upstream.ts";

// The audited development revision can differ from the last reviewed npm tag.
// Checking the release channel must never run a new converter or update either pin.
const version = await latest();
const changed = version !== release.version;
const upstream = "https://github.com/alchemy-run/distilled";
const message = changed
  ? `Distilled changed from ${release.version} to ${version} on npm. Review the release before updating the SDK.`
  : `Distilled ${version} is still the latest release on npm.`;
const report = [
  message,
  "",
  `[Reviewed release](${upstream}/tree/${release.revision}) · [SDK source pin](${upstream}/tree/${revision})`,
  ...(changed
    ? [`[Compare upstream changes](${upstream}/compare/${release.revision}...v${version})`]
    : []),
].join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
  if (changed) console.log("::warning title=Distilled release changed::" + message);
}
