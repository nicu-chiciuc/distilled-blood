# Follow a call to listZones

Start with the [Blood example](../../examples/zones/main.blood). It asks for one zone at a time. The interesting part of the [generated client](src/services/zones/api.blood#L953-L1019) starts at `prepare_list_zones`, below the generated types.

| When | Code to read | What to check |
| --- | --- | --- |
| A caller asks for the next item | [ListZonesItems.next](src/services/zones/api.blood#L1009) | Return a buffered item if available. Ask for a page only when the buffer is empty. |
| A page is needed | [ListZonesPages.next](src/services/zones/api.blood#L990) | Set the page number on the request and call the same single-page function available to callers. |
| A request is built | [prepare_list_zones and list_zones](src/services/zones/api.blood#L953-L979) | Send GET to the zones endpoint with the supplied filters. Decode the result into typed zones. |
| Cloudflare replies | [execute](src/runtime/protocol.blood#L142) | Resolve credentials for each attempt, unpack Cloudflare's success or error envelope and decide whether the request can be retried. |
| A page arrives | [Pages.accept](src/runtime/pagination.blood#L16) | Decide whether to return this page and whether there could be another. A repeated page must not duplicate results. |

The last two files are handwritten Blood shared by Cloudflare services. Retry asks for **the same page again** after a failure. Pagination asks for **a different page** after a success.

## Compare with Distilled

[Distilled's declaration](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/src/services/zones.ts#L5134-L5159) passes `cloudflarePaginate` to `API.makePaginated`. Compare those names and the pagination fields with the [generated contract](src/services/zones/contract.json#L8-L45). The declaration says which function to use. Its [implementation](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/src/pagination.ts#L66-L128) contains the rule about short pages.

For example, request 20 zones and receive 10. If the response says there are 25 in total, stopping now loses 15. The [Zones comparison](../../tests/parity.ts) serves 10, 10 and 5 zones to both SDKs, then checks the URLs in order and every returned name.

Distilled's [seven pagination tests](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/pagination.test.ts) use Secrets Store, which shares this page logic. The [test runner](../../tests/vitest/run.ts) runs that file unchanged twice. On the second run a [test adapter](../../tests/vitest/cloudflare.ts) routes the operation to compiled Blood and feeds its requests into the original mock. This checks page traversal and returned items. The adapter collects items before returning them to Vitest, so the suite cannot establish streaming behavior or cancellation.

## Running Distilled's tests against Blood

At the pinned revision, verification runs 39 of 64 tests across two Cloudflare files. All seven pagination tests run. The other 32 come from the [57 protocol tests](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts). Vitest runs the original files twice, first with Distilled and then with the shared operation constructors (API.make and API.makePaginated) redirected to Blood. The [generator](../../generator/replay.ts) writes typed calls and error matches for supported GET requests. Both runs use the original service declarations, mock HTTP client and assertions. A [guard](../../tests/vitest/check-native.ts) fails any selected test that never receives a native response.

For example, the [rate-limit test](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts#L418-L429) supplies a mock response and checks the error class and seven-second delay. The [adapter](../../tests/vitest/cloudflare.ts) passes the request arguments and fake token to the [compiled Blood consumer](../../tests/replay/generated.blood). Its transport sends Blood's request to the original mock and returns the response, including the Retry-After header. Blood selects the error and parses the delay. The adapter translates the result to the JavaScript error class and duration that the original assertions expect. No TypeScript adapter runs in a Blood application.

The [selector](../../tests/vitest/select.ts) selects calls to generated operations and the upstream globalCase helper. The 25 skipped cases cover other operations, credentials, endpoints or validation modes. Four cases previously passed even though their validation settings never reached Blood. All validation mode tests are now excluded. The adapter rejects unsupported mode overrides at runtime. Passing a test checks the observed behavior of that call. It does not establish identical Effect and Blood APIs, all validation modes or live service behavior.

## How we check the adapters

Run `bun run mutations` after setup. The [runner](../../tests/mutations.ts) copies the SDK to a temporary workspace and checks that both implementations pass first. It then breaks one behavior at a time and requires a specific test to fail. A missing edit site, compilation error, timeout or unrelated failure cannot satisfy that check.

- Distilled's assertions catch a wrong URL, wrong auth scheme, a title read from the ID field, a wrong retry delay, a permanent denial marked retryable and a listing that stops after the first of three pages.
- The adapter rejects a generic error carrying a typed error's name and a camelCase key in the serialized Blood result. Earlier versions silently converted both to the expected TypeScript values. [Direct Blood tests](../../tests/native/kv.blood) check the error variant and JSON key independently.
- [Retry](../../tests/native/tests.blood) and [pagination](../../tests/native/pages.blood) tests in Blood catch two cases outside the selected upstream assertions. One disables default retries. The other stops on a short page when the caller requested a larger page and the server reports more items.

When a refactor moves a mutation site, update the edit to reproduce the same fault. These checks cover specific regressions with mocked HTTP. They give no estimate of coverage across the catalog.

## How to tell whether a change helps

Run `bun run compare` after setup in a checkout with commit [b3bc7f88](https://github.com/nicu-chiciuc/distilled-blood/commit/b3bc7f883c49864d371bc35748d922f36c93091b) in its Git history. The command builds the old Zones and R2 packages from that commit in a temporary directory. It leaves the working tree alone. Normal verification runs the current client against pinned Distilled without requiring Git history.

The [error comparison](../../tests/errors.ts) calls the TypeScript and Blood versions of listZones with identical simulated responses. It checks the public error category and whether Distilled considers that failure transient. Retries are disabled during classification. Separate native tests cover actual retry behavior. The old client had no retry flag, so it gets scored only on error category. Its generic HTTP error counts as an unknown category.

The 25 JSON cases include examples adapted from [Distilled's protocol tests](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts#L416-L552) and deliberately tricky wording. Five more cases vary the shape of the response. A separate sweep checks status codes 400 through 599 with the same plain body. Many statuses share a fallback. These cases measure one operation's error handling and say nothing about the percentage of the catalog that works.

The [R2 baseline](../../tests/baseline/r2.blood) and [current native test](../../tests/native/tests.blood) decode the same fake temporary credentials and serialize them to JSON. The baseline reports whether any synthetic secret appeared. The current test also requires explicit access to return the original key and ordinary JSON to contain a redaction marker.
