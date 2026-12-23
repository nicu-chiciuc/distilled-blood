# Distilled Blood

Native Blood clients for [Distilled](https://github.com/alchemy-run/distilled). This branch implements **ten operations across Cloudflare, Stripe and AWS**. The full catalog remains on [main](https://github.com/nicu-chiciuc/distilled-blood/tree/main). Its generation percentage measures a different implementation.

## Try the Zones client

The [example](examples/zones/main.blood) and [its dependencies](examples/zones/package.blood) are checked in. With Blood 0.0.19 and a C toolchain, start from the checkout root.

```sh
cd examples/zones
blood pkg fetch
blood run app.main
```

The default run prints `Offline zone count: 1` using a fixture. The optional `--live` argument reads zones with CLOUDFLARE_API_TOKEN. Blood 0.0.19 describes its TLS and cryptography as pre-alpha and unaudited. Use scoped test credentials only.

```blood
let zones = cloudflare.zones.list_zones_items(.{ per_page: .Some(20) })
let count = 0u64
loop {
    let .Some(_) = zones.next()? else { break }
    count += 1
}
```

The first call to `next()` sends the first request. Stop iterating and later pages stay unfetched. Use `list_zones` for one response or `list_zones_pages` to inspect each page. The same client works with a fixture or live transport supplied by the caller. Blood application calls run entirely in Blood.

[Follow one request through Cloudflare](packages/cloudflare/README.md) to see what gets generated, what the shared runtime does and which rules the upstream tests cover.

## Regenerate and verify

Use Bun 1.3.13, Node 26 for Vitest, Git, curl, tar and a C toolchain. Setup installs a checksum-pinned Blood compiler on Apple Silicon or Linux arm64 and x86-64. It also fetches the pinned Distilled revision and runs its model converters for the selected providers.

```sh
bun install --frozen-lockfile
bun run setup
bun run verify
```

The [selection](generator/generate.ts) controls which operations become clients. Extraction counts all operations found in the selected providers. Only the ten below become callable here. Run `bun run generate` after changing the selection or generator. Verification checks that committed output matches a fresh render, runs the generator and [native tests](tests/native/tests.blood), exercises the example and [compares both SDKs](tests/parity.ts) using mocked HTTP. No provider credentials are required.

Run `bun run smithy` to repeat the [AWS JSON conformance run](tests/smithy/README.md) on its own. It uses Distilled’s original runner, which builds temporary Smithy services for testing. Those services are separate from the ten SDK operations listed below.

CI also runs `bun run mutations` to confirm the tests [catch ten deliberate regressions](packages/cloudflare/README.md#how-we-check-the-adapters) in a temporary copy of the Blood SDK.

The generator reads HTTP bindings and shapes from Distilled's converted Smithy models. The [declaration reader](generator/contract.ts) inspects the TypeScript syntax tree at the same revision to find the factory, protocol, retry policy, errors and pagination strategy selected for each operation. It rejects unknown strategies and conflicting pagination metadata. The [printer](generator/emit.ts) turns the checked descriptions into Blood types and functions. Each generated service includes a JSON record of its inputs and known differences, used for review only.

## Evidence and limits

| Operation | What is exercised |
| --- | --- |
| Cloudflare listZones | Single page, populated 10 + 10 + 5 traversal, omitted and invalid parameters, code 10001, token refresh, throttling and retry limits |
| Cloudflare listAccounts | Starting at a caller-selected page and suppressing a repeated page |
| Cloudflare getZone | Two upstream cases for declared error precedence and global fallbacks |
| Cloudflare listNamespaces | Three upstream cases for query keys, page metadata and omitted result information |
| Cloudflare getNamespace | 27 unchanged upstream protocol tests covering bearer authentication, request paths, response decoding, error details and retry hints |
| Cloudflare listSecrets | Seven upstream page-mode cases including short pages with remaining items |
| Cloudflare getBucket | Shared credentials, typed NoSuchBucket and precedence over a retryable HTTP status |
| Cloudflare createTemporaryCredentials | Sensitive values redact on JSON encoding and require explicit reveal. POST does not replay |
| Stripe CreateEntitlementsFeature | Form bytes, version header, explicit idempotency key and response decoding |
| DynamoDB getItem | Fixed-time signature from Distilled's signer with all headers signed, typed key and binary response |

The default policy permits three attempts for classified Cloudflare GET failures. Each attempt resolves credentials again. The runtime uses Blood's schedule driver and respects integer Retry-After hints up to 30 seconds. Longer or unreadable hints stop replay. The Once layer disables retries. Transport errors currently propagate immediately. Custom transports are responsible for avoiding a second retry loop.

All POSTs currently execute once. DynamoDB GetItem uses POST despite being a read. Its upstream retry budget is visible in the contract but disabled until replay safety is established. AWS callers provide a resolved host and signing region. Stripe callers supply a nonempty idempotency key. Cloudflare jurisdiction is available per request. The event hook reports operation, status, code, attempt and retry decision. It does not implement full tracing. Redaction protects ordinary JSON and display output, not in-memory copies or the trusted transport.

This branch uses local workspace dependencies. It has no release packaging, live conformance claim, automatic migration of the catalog, cursor pagination, general credential chain or complete provider error tables. Extend one behavior at a time. Require a failing example, a shared implementation, and a comparison with pinned Distilled before widening the selection.

## License

[Apache-2.0](LICENSE). See [NOTICE](NOTICE) for attribution.
