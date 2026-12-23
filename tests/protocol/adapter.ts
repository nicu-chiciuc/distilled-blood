// Only the fixture plumbing changes. The operation arguments, canned responses
// and assertions in the selected upstream test callbacks are executed verbatim.
import { expect } from "bun:test";
import { execFileSync } from "node:child_process";
import { deepStrictEqual, equal, ok } from "node:assert/strict";

type Operation = { op: string; input: Record<string, unknown> };
type Reply = { status?: number; body?: string | null };
type Sent = { method: string; url: string; headers: Record<string, string>; body: string };
type Fixture = Reply & { calls: unknown[] };
type Register = (name: string, run: () => Promise<void>) => void;
export const suites = {
  google: {
    operations: [
      "getProjectsLocationsSecrets",
      "getObjects",
      "listProjectsSecrets",
      "testIamPermissionsBuckets",
      "createProjectsSecrets",
      "deleteProjectsSecrets",
      "allocateIdsProjects",
    ],
    helpers: [],
    cases: [
      "sends the access token",
      "prefixes the per-service",
      "{+name} reserved expansion keeps '/'",
      "{+name} reserved expansion keeps %XX",
      "plain {param}",
      "scalar query",
      "array query",
      "request body fields",
      "requests without a body",
      "header members",
      "a JSON body is returned",
      "an empty body (Empty response)",
    ],
  },
  cloudflare: {
    operations: ["getNamespace", "listNamespaces"],
    helpers: ["ns", "namespace", "envelope"],
    cases: [
      "an API token sends",
      "query members use",
      "struct outputs are read",
      "a body without",
      "the paginated protocol maps",
      "the paginated protocol omits",
    ],
  },
};

function execute(bin: string, { op, input }: Operation, { status = 200, body }: Reply) {
  const lines = execFileSync(bin, [], {
    env: {},
    encoding: "utf8",
    timeout: 30000,
    input: JSON.stringify({ op, input: JSON.stringify(input), status, body: body ?? "" }),
  })
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const result = lines.shift();
  const page = op === "listNamespaces" ? lines.shift() : undefined;
  const sent: Sent | undefined = lines.shift();
  equal(lines.length, 0);
  return { result, page, sent };
}

// The public Blood models encode wire keys. Distilled's Cloudflare JS API
// exposes camelCase for namespace fields and page metadata.
function cloudflareKeys(data: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]),
  );
}

export function adapter(bin: string, provider: keyof typeof suites, test: Register) {
  const operations = Object.fromEntries(
    suites[provider].operations.map((op) => [op, (input: Operation["input"]) => ({ op, input })]),
  );
  function google(call: Operation, fixture: Fixture) {
    const { sent, result } = execute(bin, call, fixture);
    ok(sent);
    fixture.calls.push({ ...sent, url: new URL(sent.url), body: sent.body || undefined });
    return result;
  }
  function cloudflare(call: Operation, reply: Reply) {
    const { sent, result, page } = execute(bin, call, reply);
    ok(sent);
    const request = new Request(sent.url, {
      method: sent.method,
      headers: sent.headers,
      body: sent.body || undefined,
    });
    const value =
      call.op === "listNamespaces"
        ? {
            result: result.map(cloudflareKeys),
            ...(page
              ? {
                  resultInfo: cloudflareKeys(
                    Object.fromEntries(Object.entries(page).filter(([, v]) => v !== null)),
                  ),
                }
              : {}),
          }
        : cloudflareKeys(result);
    return { requests: [request], promise: Promise.resolve(value) };
  }
  return {
    ...operations,
    expect,
    test,
    run: provider === "google" ? google : cloudflare,
    fakeGoogle(status = 200, body = "{}") {
      const calls: unknown[] = [];
      return { calls, layer: { status, body, calls } };
    },
    succeed: (call: Operation, reply: Reply) => cloudflare(call, reply).promise,
  };
}

// Different error representations. Exercise the corresponding native variants
// separately instead of manufacturing JavaScript exception objects.
export function nativeErrors(bin: string) {
  const op = "getProjectsLocationsSecrets";
  for (const segment of ["%2E%2e", "..", ".%2e"]) {
    const input = { name: "projects/p/secrets/" + segment };
    deepStrictEqual(execute(bin, { op, input }, { body: "{}" }), {
      result: "InvalidRequest",
      sent: undefined,
      page: undefined,
    });
  }
  for (const [message, expected] of [
    ["Project hasn't accepted Retail data use terms.", "RetailDataUseTermsNotAccepted"],
    ["Unrelated validation error", "Http"],
  ]) {
    const { sent, result } = execute(
      bin,
      {
        op: "getAttributesConfigProjectsLocationsCatalogs",
        input: { name: "projects/p/locations/global/catalogs/c/attributesConfig" },
      },
      { status: 400, body: JSON.stringify({ error: { message } }) },
    );
    ok(sent);
    equal(result, expected);
  }
  for (const status of [200, 404]) {
    const { sent, result } = execute(
      bin,
      { op: "getNamespace", input: { accountId: "acc", namespaceId: "ns" } },
      {
        status,
        body: JSON.stringify({
          success: false,
          errors: [{ code: 10013, message: "namespace not found" }],
        }),
      },
    );
    ok(sent);
    equal(result, "NamespaceNotFound");
  }
}

// Include the paths that originally diverged from Distilled, plus an edge
// case combining Unicode, a malformed escape and valid escapes.
export function googleUrls(bin: string) {
  const quota =
    "projects/123/services/compute.googleapis.com/consumerQuotaMetrics/compute.googleapis.com%2Fcpus";
  const cases: [string, Operation["input"], string][] = [
    [
      "getServicesConsumerQuotaMetrics",
      { name: quota },
      "https://serviceusage.googleapis.com/v1beta1/" + quota + "?alt=json",
    ],
    [
      "getGroups",
      { groupUniqueId: "team@example.org" },
      "https://www.googleapis.com/groups/v1/groups/team%40example.org?alt=json",
    ],
    [
      "getProjectsSecrets",
      { name: "projects/123/secrets/test" },
      "https://secretmanager.googleapis.com/v1/projects/123/secrets/test?alt=json",
    ],
    [
      "getProjectsSecrets",
      { name: "/projects/é/secrets/a%3f%q%25" },
      "https://secretmanager.googleapis.com/v1/projects/%C3%A9/secrets/a%3f%25q%25?alt=json",
    ],
  ];
  const upload = execute(bin, { op: "createFiles", input: {} }, { body: "{}" });
  equal(upload.sent?.method, "POST");
  equal(
    upload.sent.url,
    "https://www.googleapis.com/upload/drive/v3/files?alt=json&uploadType=media",
  );
  equal(upload.sent.headers["content-type"], "application/octet-stream");
  equal(upload.sent.body, "file contents");
  for (const [op, input, url] of cases) {
    const { sent } = execute(bin, { op, input }, { body: "{}" });
    equal(sent?.method, "GET");
    equal(sent.url, url);
  }
  return [...cases.map(([op]) => op), "createFiles"];
}
