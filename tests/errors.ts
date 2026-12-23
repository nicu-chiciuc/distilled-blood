import { equal } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { Effect, Layer, Redacted } from "effect";
import * as Http from "effect/http/HttpClient";
import * as Res from "effect/http/HttpClientResponse";

// Global cases from Distilled's Cloudflare protocol tests, applied to an operation
// with no operation-specific error classes. Also exercise message boundaries.
const cases: [number, number, string][] = [
  [200, 971, "Please wait and consider throttling your request speed"],
  ...[6003, 9103, 9106, 9109].map((code): [number, number, string] => [
    400,
    code,
    "Invalid request headers",
  ]),
  [403, 10000, "Authentication error"],
  [403, 10000, "Invalid API Token"],
  [403, 10001, "internal error"],
  [403, 10001, "Unable to authenticate request"],
  [403, 10001, "Method not allowed for token"],
  [400, 7003, "Could not route to /zones/z"],
  [400, 1000, "Request timeout"],
  [400, 1000, "Internal server error"],
  [400, 1000, "Invalid user"],
  [400, 1000, "Timeouts are disabled"],
  [200, 424242, "You have been rate limited"],
  [200, 424242, "RateLimit!"],
  [400, 424242, "Throttling your request speed"],
  [400, 424242, "prorate limit"],
  [400, 424242, "rate limiter"],
  [400, 424242, "rate limiting"],
  [400, 424242, "Rate limit_exceeded"],
  [400, 424242, "authentication error"],
  [403, 10001, "rate limited"],
  [200, 424242, "something new"],
];

function probe(bin: string, reply: { status: number; body: string }) {
  return execFileSync(bin, [], {
    input: JSON.stringify(reply) + "\n",
    encoding: "utf8",
    env: {},
    timeout: 5000,
  }).trim();
}

export async function compareErrors(root: string, bin: string, baseline?: string) {
  const { listZones } = await import(join(root, "services/zones.ts"));
  const auth = await import(join(root, "credentials.ts"));
  const retry = await import(join(root, "retry.ts"));
  const category = await import(join(root, "../../core/src/category.ts"));
  const credentials = auth.fromApiToken({ apiToken: Redacted.make("fixture") });
  const envelopes = cases.map(([status, code, message]) => ({
    status,
    body: JSON.stringify({
      success: false,
      errors: [{ code, message }],
      result: null,
      messages: [],
    }),
  }));
  const statuses = Array.from({ length: 200 }, (_, i) => ({
    status: 400 + i,
    body: "unclassified failure",
  }));
  const variants = [
    { status: 403, body: "You have been rate limited" },
    { status: 400, body: JSON.stringify({ success: false, errors: [], message: "Rate limited" }) },
    { status: 400, body: JSON.stringify({ success: false, errors: [], result: "rate limited" }) },
    {
      status: 403,
      body: JSON.stringify({ success: false, error: { code: 10001, message: "internal error" } }),
    },
    {
      status: 400,
      body: JSON.stringify({
        success: false,
        errors: [
          { code: 424242, message: "Bad input" },
          { code: 971, message: "rate limited" },
        ],
      }),
    },
  ];
  for (const [group, replies] of Object.entries({ envelopes, statuses, variants })) {
    const failures: string[] = [];
    let oldMisses = 0;
    for (const reply of replies) {
      const mock = Http.make((req) =>
        Effect.succeed(Res.fromWeb(req, new Response(reply.body, { status: reply.status }))),
      );
      const cause = await Effect.runPromise(
        Effect.flip(listZones({})).pipe(
          retry.none,
          Effect.provide(Layer.merge(credentials, Layer.succeed(Http.HttpClient, mock))),
        ) as Effect.Effect<{ _tag: string }>,
      );
      const expected = cause._tag + " " + category.isTransientError(cause);
      const actual = probe(bin, reply);
      const old = baseline && probe(baseline, reply);
      if (baseline && old !== cause._tag) oldMisses++;
      if (actual !== expected || (old && old !== cause._tag)) {
        const line = [
          reply.status,
          reply.body,
          "Distilled",
          expected,
          "Blood",
          actual,
          ...(old ? ["previous class", old] : []),
        ].join(" ");
        console.log(line);
        if (actual !== expected) failures.push(line);
      }
    }
    if (baseline)
      console.log(
        group,
        "previous error classes",
        replies.length - oldMisses,
        "of",
        replies.length,
        "(retry flag unavailable)",
      );
    equal(
      failures.length,
      0,
      "Cloudflare classification or retry mismatches: " + failures.join("\n"),
    );
    console.log(group, "matched", replies.length, "Cloudflare error classes and retry flags");
  }
}
