// The original Vitest run discovers every case, including helpers and parameterized
// tests. Only reviewed exceptions may be missing from the Blood run.
const gaps = {
  "other credentials or base URL": [
    "a global API key sends X-Auth-Key and X-Auth-Email instead",
    "OAuth credentials send the access token as Bearer",
    "a custom apiBaseUrl replaces the default host",
  ],
  "validation modes": [
    "strict mode fails a mismatched payload with CloudflareParseError",
    "strict mode passes a matching payload",
    "additionalProperties passes a payload key the schema does not model",
    "strict ignores the envelope's own keys",
    "lenient mode returns a mismatched payload as read",
    "a non-JSON 2xx body: lenient returns the text, strict fails",
    "strict fails a payload key the schema does not model, at its key",
  ],
  "write operations": [
    "a JSON body carries declared members; unknown keys go snake_case unless the dictionary knows them",
    "a member-supplied Authorization header is Bearer-prefixed and overrides the credential header",
    "a top-level message lets an operation matcher on message match",
    "a rejected rate limiting rule is a typed error, not throttling",
    "event keys are sent exactly as given, never renamed by the key dictionary",
  ],
  "other response shapes": [
    "EnvelopePayloadRoot outputs return `result` directly",
    "binary outputs stream the raw body and project typed headers",
    "binary outputs still decode error statuses through the envelope",
    "envelope outputs project typed headers next to the result, parsing numbers",
  ],
  "K2 operations": [
    "a host-marked operation goes to its own origin, filled from the label",
    "a custom apiBaseUrl does not move a host-marked operation",
    "operations without a host keep the API base URL",
    "the code inside `error` selects the typed class",
    "an append with an unknown outcome (503 / 10212) is never retried",
    "a batch K2 did not store (503 / 10211) is retryable",
  ],
};

export type Assertion = { title: string; ancestorTitles: string[]; status: string };
export const fullName = (c: Assertion) => [...c.ancestorTitles, c.title].join(" > ");

export function selectedNames(reference: Assertion[], exclusions = Object.values(gaps).flat()) {
  if (!reference.length) throw Error("Empty Distilled test report");
  for (const test of reference)
    if (test.status !== "passed") throw Error("Upstream did not pass: " + fullName(test));
  for (const title of exclusions)
    if (reference.filter((t) => t.title === title).length !== 1)
      throw Error("Missing or ambiguous exclusion: " + title);
  const names = reference.filter((t) => !exclusions.includes(t.title)).map(fullName);
  if (!names.length || new Set(names).size !== names.length)
    throw Error("Empty or ambiguous selection");
  return names.sort();
}

export function pattern(names: string[]) {
  const escaped = names.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return "^(?:" + escaped.join("|") + ")$";
}
