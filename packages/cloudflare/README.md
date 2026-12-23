# Cloudflare

For the shortest path to a working app, [install Cloudflare KV from Git](../../README.md#run-a-standalone-app). The [example](../../examples/kv/main.blood) needs one direct dependency, `cloudflare.kv`. Its [manifest](../../examples/kv/package.blood) also grants the capabilities required by the shared runtime and Blood's HTTP packages. When adding KV to an existing workspace, put the grants in its workspace manifest.

| Task | Function |
| --- | --- |
| Read a namespace by ID | `cloudflare.kv.get_namespace` |
| Read one page with metadata | `cloudflare.kv.list_namespaces` |
| Iterate over pages | `cloudflare.kv.list_namespaces_pages` |
| Iterate over individual namespaces | `cloudflare.kv.list_namespaces_items` |
| Manage a namespace | `create_namespace`, `update_namespace`, `delete_namespace` |
| Store bytes with optional JSON metadata | `put_key` |
| Read bytes, content type and expiration | `get_key` |
| Read arbitrary JSON metadata | `get_metadata` |
| List keys by cursor | `list_keys`, `list_keys_pages`, `list_keys_items` |
| Remove a key | `delete_key` |
| Work in batches | `bulk_put_keys`, `bulk_get_keys`, `bulk_delete_keys` |
| Call the legacy DELETE route | `delete_bulk_deprecated` |

The iterators start work on the first `next()`. Stopping early avoids subsequent requests. A missing namespace can raise `cloudflare.kv.GetNamespaceError.NamespaceNotFound` even when the HTTP status is 200. The [original error test](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts#L300-L308) and the [direct Blood check](../../tests/native/kv.blood) exercise this case.

## Write and read keys

Use `cloudflare.kv` with each function in the table. This excerpt requires write access and **replaces** the named key. Use a disposable namespace. The [complete program](../../tests/live/main.blood) shows how to provide credentials and handle errors.

```blood
let metadata = std.json.Value.parse(r#"{"owner":"app"}"#)?
cloudflare.kv.put_key(.{
    account_id: "account", namespace_id: "ns", key_name: "assets/logo",
    value: [0, 1, 255], metadata: .Some(move metadata), expiration_ttl: .Some(600)
})?
let file = cloudflare.kv.get_key(.{
    account_id: "account", namespace_id: "ns", key_name: "assets/logo"
})?
```

Pass unescaped key names. The SDK encodes the path and builds [multipart uploads](https://developers.cloudflare.com/api/kv/keys/methods/put/). The response contains `body: Vec<u8>`, optional `content_type` and optional `expiration`. A successful binary response bypasses text decoding even when its contents look like JSON. Downloads are buffered up to 25 MiB. Metadata uses `std.json.Value` because the schema allows arbitrary user JSON.

- `list_keys_items` follows opaque cursors through empty pages. It stops when the token is absent, empty or already requested. [Cloudflare’s limit](https://developers.cloudflare.com/api/kv/keys/methods/list/) is 10 through 1,000. Smaller pages can still carry a next cursor.
- `bulk_get_keys` returns `.Values` or `.WithMetadata` based on the [request flag](https://developers.cloudflare.com/api/kv/keys/methods/bulk-get/). This distinguishes an empty result and JSON stored by a user from a metadata record. Cloudflare returns `null` for a missing key in either mode. The [model corrections](../../generator/cloudflare.ts) preserve that as `.None` inside the result map. For example, `values.get_cloned_str("missing")` yields `.Some(.None)` when the server explicitly returned `null`. Check `unsuccessful_keys` on bulk writes and deletes.
- `sdk.TransportError.InvalidField` names an empty path parameter. `.OutOfRange` carries the parameter and its bounds. `cloudflare.Decode` provides the operation, optional field and expected type without carrying the response body. On namespace reads, `validation: .Strict` also rejects unexpected payload keys. The default tolerates extra fields while requiring the declared types.
- `cloudflare.Bearer` supplies a token. `cloudflare.Static` also accepts OAuth access tokens, global keys with email and a trusted custom base URL. A custom `cloudflare.Credentials` layer can refresh credentials on each attempt. The SDK does not perform an OAuth flow.

## Migrating custom layers

The `cloudflare.Bearer` call stays the same. Custom `cloudflare.Credentials` layers now implement `resolve() -> cloudflare.Access`. See the [refresh example](../../tests/native/tests.blood). Generated Cloudflare `prepare_*` functions return `sdk.BytesRequest`, with a byte vector for the body. Match `cloudflare.Decode { .. }` to ignore its new details.

## Optional live verification

From the repository root after setup, supply `CLOUDFLARE_ACCOUNT_ID` and a test-only `CLOUDFLARE_API_TOKEN` with KV edit access. Run `.cache/blood/blood run kv_live.main -- --temporary-namespace UNIQUE_SUFFIX`, replacing the suffix with a fresh identifier. The program creates a namespace, renames it, writes and reads test data, iterates two pages, then deletes its test keys and namespace. It only targets the namespace ID from its own successful create. If interrupted, check for the namespace named `distilled-blood-test-UNIQUE_SUFFIX` or its renamed version ending in `-renamed`. Never use a production token. Blood 0.0.19 describes its TLS as unaudited.

## Follow a call to listZones

Start with the [Blood example](../../examples/zones/main.blood). It asks for one zone at a time. The [generated functions](src/services/zones/api.blood#L961-L1031) start at `prepare_list_zones`, below the generated types.

| When | Code to read | What to check |
| --- | --- | --- |
| A caller asks for the next item | [ListZonesItems.next](src/services/zones/api.blood#L1021) | Return a buffered item if available. Ask for a page only when the buffer is empty. |
| A page is needed | [ListZonesPages.next](src/services/zones/api.blood#L1001) | Set the page number on the request and call the same single-page function available to callers. |
| A request is built | [prepare_list_zones and list_zones](src/services/zones/api.blood#L961-L989) | Send GET to the zones endpoint with the supplied filters. Decode the result into typed zones. |
| Cloudflare replies | [execute](src/runtime/protocol.blood#L228) | Resolve credentials for each attempt, unpack Cloudflare's success or error envelope and decide whether the request can be retried. |
| A page arrives | [Pages.accept](src/runtime/pagination.blood#L16) | Decide whether to return this page and whether there could be another. A repeated page must not duplicate results. |

The last two files are handwritten Blood shared by Cloudflare services. Retry asks for **the same page again** after a failure. Pagination asks for **a different page** after a success.

## Compare with Distilled

[Distilled's declaration](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/src/services/zones.ts#L5134-L5159) passes `cloudflarePaginate` to `API.makePaginated`. Compare those names and the pagination fields with the [generated contract](src/services/zones/contract.json#L8-L45). The declaration says which function to use. Its [implementation](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/src/pagination.ts#L66-L128) contains the rule about short pages.

For example, request 20 zones and receive 10. If the response says there are 25 in total, stopping now loses 15. The [Zones comparison](../../tests/parity.ts) serves 10, 10 and 5 zones to both SDKs, then checks the URLs in order and every returned name.

Distilled's [seven pagination tests](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/pagination.test.ts) use Secrets Store, which shares this page logic. The [test runner](../../tests/vitest/run.ts) runs that file unchanged twice. On the second run a [test adapter](../../tests/vitest/cloudflare.ts) routes the operation to compiled Blood and feeds its requests into the original mock. This checks page traversal and returned items. The adapter collects items before returning them to Vitest, so the suite cannot establish streaming behavior or cancellation.

## Running Distilled's tests against Blood

The [installation check](../../tests/consumer.ts) creates a temporary Git repository from the proposed Blood code. The standalone KV app and a separate [test consumer](../../tests/replay/generated.blood) install that revision through Blood's package manager. The check verifies the locked revision, runs the example and inspects its installed help. CI uses a local Git URL so changes can be tested before publication.

Vitest runs all 64 cases in the original [protocol](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts) and pagination files with Distilled. It then runs 50 against the installed Blood clients. The same test files, mock responses and assertions are used in both runs. On the second run a hook redirects API.make and API.makePaginated to compiled Blood. A [guard](../../tests/vitest/check-native.ts) fails a selected case that never receives a native response.

| Native operation | Cases in these files |
| --- | ---: |
| get_namespace | 35 |
| get_key | 2 |
| get_metadata | 1 |
| list_namespaces | 3 |
| get_zone | 2 |
| list_secrets_items | 7 |

For example, the [rate-limit test](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts#L418-L429) supplies a mock response and checks the error class and seven-second delay. The [adapter](../../tests/vitest/cloudflare.ts) passes the request arguments and fake token to the [compiled Blood consumer](../../tests/replay/generated.blood). Its transport sends Blood's request to the original mock and returns the response, including the Retry-After header. Blood selects the error and parses the delay. The adapter translates the result to the JavaScript error class and duration that the original assertions expect. No TypeScript adapter runs in a Blood application.

The [HTTP hook](../../tests/replay/http.blood) runs after [the production transport](../core/blood_http.blood) has constructed the URL and headers. It sends the request to the original fake client and gives its reply to Blood's HTTP stub. This covers request construction and response decoding. Network connections, TLS, and live credentials remain outside the check.

The [14 exclusions](../../tests/vitest/select.ts) cover six K2 cases, five write cases, one synthetic header case and two lenient responses. For instance, TypeScript can accept a numeric ID even though the interface promises a string. The typed Blood function returns a decode error. The test that submits arbitrary extra properties to createNamespace also lies outside the typed request API. Every other case that Vitest discovers in these two files must pass on both SDKs and have a recorded native exchange. A missing or ambiguous exclusion fails verification when updating the upstream pin.

Two checks reuse Distilled separately from those 50 tests.

- [Iterator comparison](../../tests/kv-pagination.ts) applies the seven Secrets Store fixtures to KV namespaces and nine [upstream cursor scenarios](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/core/test/pagination.test.ts) to KV keys. It checks each request URL and the ordered items against both the upstream examples and the TypeScript clients.
- [HTTP comparison](../../tests/kv-wire.ts) runs the installed lifecycle program on loopback. Distilled’s own `API.encodeRequest` supplies the reference method, path, query, authorization and body. It compares multipart fields and bytes after parsing boundaries, then supplies synthetic responses to the Blood program. CI never needs a Cloudflare account.

The adapter presents a buffered byte vector to Effect as a single stream chunk. The binary tests check the bytes and response headers. They cannot verify streaming backpressure or cancellation.

## How we check the adapters

Run `bun run mutations` after setup. The [runner](../../tests/mutations.ts) copies the SDK to a temporary workspace and checks that both implementations pass first. It then breaks one behavior at a time and requires a specific test to fail. A missing edit site, compilation error, timeout or unrelated failure cannot satisfy that check.

- The HTTP comparison catches a renamed multipart metadata field. Native checks catch reversed bulk response types. The original protocol tests catch an incorrect expiration header and an incorrect strict-validation error field.
- Distilled's assertions catch a wrong URL, wrong auth scheme, an overwritten Authorization header in the HTTP transport, a title read from the ID field, a wrong retry delay, a permanent denial marked retryable and a listing that stops after the first of three pages.
- The adapter rejects a generic error carrying a typed error's name and a camelCase key in the serialized Blood result. Earlier versions silently converted both to the expected TypeScript values. [Direct Blood tests](../../tests/native/kv.blood) check the error variant and JSON key independently.
- [Retry](../../tests/native/tests.blood) and [pagination](../../tests/native/pages.blood) tests in Blood catch two cases outside the selected upstream assertions. One disables default retries. The other stops on a short page when the caller requested a larger page and the server reports more items.

When a refactor moves a mutation site, update the edit to reproduce the same fault. These checks cover specific regressions with mocked HTTP. They give no estimate of coverage across the catalog.

## How to tell whether a change helps

Run `bun run compare` after setup in a checkout with commit [b3bc7f88](https://github.com/nicu-chiciuc/distilled-blood/commit/b3bc7f883c49864d371bc35748d922f36c93091b) in its Git history. The command builds the old Zones and R2 packages from that commit in a temporary directory. It leaves the working tree alone. Normal verification runs the current client against pinned Distilled without requiring Git history.

The [error comparison](../../tests/errors.ts) calls the TypeScript and Blood versions of listZones with identical simulated responses. It checks the public error category and whether Distilled considers that failure transient. Retries are disabled during classification. Separate native tests cover actual retry behavior. The old client had no retry flag, so it gets scored only on error category. Its generic HTTP error counts as an unknown category.

The 25 JSON cases include examples adapted from [Distilled's protocol tests](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts#L416-L552) and deliberately tricky wording. Five more cases vary the shape of the response. A separate sweep checks status codes 400 through 599 with the same plain body. Many statuses share a fallback. These cases measure one operation's error handling and say nothing about the percentage of the catalog that works.

The [R2 baseline](../../tests/baseline/r2.blood) and [current native test](../../tests/native/tests.blood) decode the same fake temporary credentials and serialize them to JSON. The baseline reports whether any synthetic secret appeared. The current test also requires explicit access to return the original key and ordinary JSON to contain a redaction marker.
