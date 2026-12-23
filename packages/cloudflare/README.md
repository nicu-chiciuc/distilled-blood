# Cloudflare

For the shortest path to a working app, [install Cloudflare KV from Git](../../README.md#run-a-standalone-app). The [example](../../examples/kv/main.blood) needs one direct dependency, `cloudflare.kv`. Its [manifest](../../examples/kv/package.blood) also grants the capabilities required by the shared runtime and Blood's HTTP packages. When adding KV to an existing workspace, put the grants in its workspace manifest.

| Task | Function |
| --- | --- |
| Read a namespace by ID | `cloudflare.kv.get_namespace` |
| Read one page with metadata | `cloudflare.kv.list_namespaces` |
| Iterate over pages | `cloudflare.kv.list_namespaces_pages` |
| Iterate over individual namespaces | `cloudflare.kv.list_namespaces_items` |

The two iterators start work on the first `next()`. Stopping early avoids subsequent requests. A missing namespace can raise `cloudflare.kv.GetNamespaceError.NamespaceNotFound` even when the HTTP status is 200. The [original error test](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts#L300-L308) and the [direct Blood check](../../tests/native/kv.blood) exercise this case.

## Follow a call to listZones

Start with the [Blood example](../../examples/zones/main.blood). It asks for one zone at a time. The [generated functions](src/services/zones/api.blood#L953-L1023) start at `prepare_list_zones`, below the generated types.

| When | Code to read | What to check |
| --- | --- | --- |
| A caller asks for the next item | [ListZonesItems.next](src/services/zones/api.blood#L1013) | Return a buffered item if available. Ask for a page only when the buffer is empty. |
| A page is needed | [ListZonesPages.next](src/services/zones/api.blood#L993) | Set the page number on the request and call the same single-page function available to callers. |
| A request is built | [prepare_list_zones and list_zones](src/services/zones/api.blood#L953-L981) | Send GET to the zones endpoint with the supplied filters. Decode the result into typed zones. |
| Cloudflare replies | [execute](src/runtime/protocol.blood#L142) | Resolve credentials for each attempt, unpack Cloudflare's success or error envelope and decide whether the request can be retried. |
| A page arrives | [Pages.accept](src/runtime/pagination.blood#L16) | Decide whether to return this page and whether there could be another. A repeated page must not duplicate results. |

The last two files are handwritten Blood shared by Cloudflare services. Retry asks for **the same page again** after a failure. Pagination asks for **a different page** after a success.

## Compare with Distilled

[Distilled's declaration](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/src/services/zones.ts#L5134-L5159) passes `cloudflarePaginate` to `API.makePaginated`. Compare those names and the pagination fields with the [generated contract](src/services/zones/contract.json#L8-L45). The declaration says which function to use. Its [implementation](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/src/pagination.ts#L66-L128) contains the rule about short pages.

For example, request 20 zones and receive 10. If the response says there are 25 in total, stopping now loses 15. The [Zones comparison](../../tests/parity.ts) serves 10, 10 and 5 zones to both SDKs, then checks the URLs in order and every returned name.

Distilled's [seven pagination tests](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/pagination.test.ts) use Secrets Store, which shares this page logic. The [test runner](../../tests/vitest/run.ts) runs that file unchanged twice. On the second run a [test adapter](../../tests/vitest/cloudflare.ts) routes the operation to compiled Blood and feeds its requests into the original mock. This checks page traversal and returned items. The adapter collects items before returning them to Vitest, so the suite cannot establish streaming behavior or cancellation.

## Running Distilled's tests against Blood

The [installation check](../../tests/consumer.ts) creates a temporary Git repository from the proposed Blood code. The standalone KV app and a separate [test consumer](../../tests/replay/generated.blood) install that revision through Blood's package manager. The check verifies the locked revision, runs the example and inspects its installed help. CI uses a local Git URL so changes can be tested before publication.

Vitest runs all 64 cases in the original [protocol](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts) and pagination files with Distilled. It then runs 39 against the installed Blood clients. The same test files, mock responses and assertions are used in both runs. On the second run a hook redirects API.make and API.makePaginated to compiled Blood. A [guard](../../tests/vitest/check-native.ts) fails a selected case that never receives a native response.

| Native operation | Cases in these files |
| --- | ---: |
| get_namespace | 27 |
| list_namespaces | 3 |
| get_zone | 2 |
| list_secrets_items | 7 |

For example, the [rate-limit test](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts#L418-L429) supplies a mock response and checks the error class and seven-second delay. The [adapter](../../tests/vitest/cloudflare.ts) passes the request arguments and fake token to the [compiled Blood consumer](../../tests/replay/generated.blood). Its transport sends Blood's request to the original mock and returns the response, including the Retry-After header. Blood selects the error and parses the delay. The adapter translates the result to the JavaScript error class and duration that the original assertions expect. No TypeScript adapter runs in a Blood application.

The [HTTP hook](../../tests/replay/http.blood) runs after [the production transport](../core/blood_http.blood) has constructed the URL and headers. It sends the request to the original fake client and gives its reply to Blood's HTTP stub. This covers request construction and response decoding. Network connections, TLS, and live credentials remain outside the check.

The [25 exclusions](../../tests/vitest/select.ts) cover validation modes, other credentials and endpoints, writes, other response shapes and K2. Every other case that Vitest discovers in these two files must pass on both SDKs and have a recorded native exchange. A missing or ambiguous exclusion fails verification when updating the upstream pin.

## How we check the adapters

Run `bun run mutations` after setup. The [runner](../../tests/mutations.ts) copies the SDK to a temporary workspace and checks that both implementations pass first. It then breaks one behavior at a time and requires a specific test to fail. A missing edit site, compilation error, timeout or unrelated failure cannot satisfy that check.

- Distilled's assertions catch a wrong URL, wrong auth scheme, an overwritten Authorization header in the HTTP transport, a title read from the ID field, a wrong retry delay, a permanent denial marked retryable and a listing that stops after the first of three pages.
- The adapter rejects a generic error carrying a typed error's name and a camelCase key in the serialized Blood result. Earlier versions silently converted both to the expected TypeScript values. [Direct Blood tests](../../tests/native/kv.blood) check the error variant and JSON key independently.
- [Retry](../../tests/native/tests.blood) and [pagination](../../tests/native/pages.blood) tests in Blood catch two cases outside the selected upstream assertions. One disables default retries. The other stops on a short page when the caller requested a larger page and the server reports more items.

When a refactor moves a mutation site, update the edit to reproduce the same fault. These checks cover specific regressions with mocked HTTP. They give no estimate of coverage across the catalog.

## How to tell whether a change helps

Run `bun run compare` after setup in a checkout with commit [b3bc7f88](https://github.com/nicu-chiciuc/distilled-blood/commit/b3bc7f883c49864d371bc35748d922f36c93091b) in its Git history. The command builds the old Zones and R2 packages from that commit in a temporary directory. It leaves the working tree alone. Normal verification runs the current client against pinned Distilled without requiring Git history.

The [error comparison](../../tests/errors.ts) calls the TypeScript and Blood versions of listZones with identical simulated responses. It checks the public error category and whether Distilled considers that failure transient. Retries are disabled during classification. Separate native tests cover actual retry behavior. The old client had no retry flag, so it gets scored only on error category. Its generic HTTP error counts as an unknown category.

The 25 JSON cases include examples adapted from [Distilled's protocol tests](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts#L416-L552) and deliberately tricky wording. Five more cases vary the shape of the response. A separate sweep checks status codes 400 through 599 with the same plain body. Many statuses share a fallback. These cases measure one operation's error handling and say nothing about the percentage of the catalog that works.

The [R2 baseline](../../tests/baseline/r2.blood) and [current native test](../../tests/native/tests.blood) decode the same fake temporary credentials and serialize them to JSON. The baseline reports whether any synthetic secret appeared. The current test also requires explicit access to return the original key and ordinary JSON to contain a redaction marker.
