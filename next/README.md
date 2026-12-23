# Native SDK design experiment

This branch exercises seven operations across Cloudflare, Stripe and AWS. The existing catalog still uses the original generator. Its compilation percentage does not describe this experiment.

## Try it

Use the pinned Bun and Blood setup from the main README. From the checkout root, populate the models once, then run the checks.

```sh
bun install --frozen-lockfile
bun run setup --compiler-only
bun run sync cloudflare stripe aws
bun run next:build
bun run next:verify
```

The build writes a separate Blood workspace to the generated directory under the name next. Open its app member and run `blood run app.main`. It uses a local response by default. The optional `--live` argument reads Cloudflare zones using CLOUDFLARE_API_TOKEN. Use scoped test credentials only. Blood 0.0.19 still describes its TLS and cryptography as pre-alpha and unaudited.

The example reads one item at a time. The iterator sends the first request when the consumer asks for a zone. Breaking out of the loop leaves subsequent pages unfetched.

```blood
let zones = cloudflare.zones.list_zones_items(.{ per_page: .Some(20) })
let count = 0u64
loop {
    let .Some(_) = zones.next()? else { break }
    count += 1
}
```

Use `list_zones` for one response and `list_zones_pages` to inspect each page and its metadata. The calls take their credentials and transport from the enclosing Blood layers. A single scope can serve all three providers with separate credentials.

## What belongs where

1. **Extract the wire model and the SDK decisions.** Use Distilled's existing conversion and patches for shapes and HTTP bindings. Parse the exported TypeScript operation with Oxc at the same revision to read the resolved protocol, factory, errors, retry and pagination strategy. Reading declarations does not run the SDK. The offline comparison tests execute a separately pinned reference.
2. **Check the operation before printing code.** Each service gets a contract.json with the upstream decisions, member locations, selected behavior and known differences. A mismatched pagination descriptor, a new protocol, conflicting locations or an unsupported sensitive request stops the build. This check covers the supported subset. It does not prove every nested schema or handwritten provider rule agrees.
3. **Generate the typed boundary.** Emit model codecs, typed request builders, declared error variants and small methods. Blood checks the resulting packages. The printer has no reason to infer a retry policy from a type name or to rewrite previously emitted code.
4. **Write runtime behavior once.** The sdk package owns the HTTP transport, common codecs, redacted strings, attempt events and schedule budget. The Cloudflare package owns envelope handling, error classification and the page state machine. Stripe sets its version header from the pinned source and uses the existing form codec. AWS reuses the existing SigV4 implementation. The shared package currently also contains the older AWS and form helpers. Splitting those helpers into optional dependencies is still open.
5. **Test through a consumer.** The verification command builds a clean local workspace, compiles the consumer, runs native tests, runs the offline example, then replays the seven pinned Cloudflare page examples and a populated Zones example. Both SDKs receive equivalent fixtures. Tests compare request paths in order and all returned names. No Bun process or TypeScript runtime participates in a Blood application call.

## Current evidence and limits

| Operation | What is exercised |
| --- | --- |
| Cloudflare listZones | Single page, populated 10 + 10 + 5 traversal, omitted and invalid parameters, code 10001, token refresh, throttling and retry limits |
| Cloudflare listAccounts | Starting at a caller-selected page and suppressing a repeated page |
| Cloudflare listSecrets | Seven upstream page-mode cases including short pages with remaining items |
| Cloudflare getBucket | Shared credentials, typed NoSuchBucket and precedence over a retryable HTTP status |
| Cloudflare createTemporaryCredentials | Sensitive values redact on JSON encoding and require explicit reveal. POST does not replay |
| Stripe CreateEntitlementsFeature | Form bytes, version header, explicit idempotency key and response decoding |
| DynamoDB getItem | Fixed-time signature from Distilled's signer with all headers signed, typed key and binary response |

The default policy permits three attempts for classified Cloudflare GET failures. Each attempt resolves credentials again. The runtime uses Blood's schedule driver and respects integer Retry-After hints up to 30 seconds. Longer or unreadable hints stop replay. The Once layer disables retries. Transport errors currently propagate immediately. Custom transports are responsible for avoiding a second retry loop.

All POSTs currently execute once. DynamoDB GetItem uses POST despite being a read. Its upstream retry budget is visible in the contract but disabled until replay safety is established. AWS callers provide a resolved host and signing region. Stripe callers supply a nonempty idempotency key. Cloudflare jurisdiction is available per request. The event hook reports operation, status, code, attempt and retry decision. It does not implement full tracing. Redaction protects ordinary JSON and display output, not in-memory copies or the trusted transport.

The experiment uses local workspace dependencies. It has no release packaging, live conformance claim, automatic migration of the catalog, cursor pagination, general credential chain or complete provider error tables. Extend one behavior at a time. Require a failing example, a shared implementation, and a comparison with pinned Distilled before widening the selection.
