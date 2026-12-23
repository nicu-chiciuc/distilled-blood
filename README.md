# Distilled Blood

Native Blood clients for [Distilled](https://github.com/alchemy-run/distilled). Start with **Cloudflare Workers KV**. The SDK covers all 14 operations in [Distilled’s pinned KV service](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/src/services/kv.ts). Your app calls typed Blood functions. Blood handles the request, pagination and errors. Bun and Node are only needed to work on the generator and tests.

**Upgrading from the original catalog?** This SDK changes the calling convention and currently ships [22 operations](#evidence-and-limits). The [previous generator and its 162,980 type-checked operations](https://github.com/nicu-chiciuc/distilled-blood/tree/v0.1.0-experimental) remain available at `v0.1.0-experimental`. Keep your existing lockfile or replace `branch: "main"` with `tag: "v0.1.0-experimental"` in old Git dependencies to stay on that API.

## Run a standalone app

With Blood 0.0.19, Git and a C toolchain, start in a directory outside this checkout. These commands download the [example](examples/kv/main.blood) and its [package manifest](examples/kv/package.blood). Blood fetches the SDK from Git and records the resolved commit in the app's lockfile.

```sh
mkdir kv-demo && cd kv-demo
base=https://raw.githubusercontent.com/nicu-chiciuc/distilled-blood/main/examples/kv
curl -fsSLO "$base/package.blood"
curl -fsSLO "$base/main.blood"
blood pkg lock
blood run
```

You should see `events`. The default run uses a fixture and needs no credentials. Commit the lockfile to pin your app to the resolved SDK revision.

```blood
let ns = cloudflare.kv.get_namespace(.{ account_id: "account", namespace_id: "ns" })?
std.sys.Stdio.write_out("${ns.title}\n")?
```

The example also handles `GetNamespaceError.NamespaceNotFound` and iterates over namespaces with `list_namespaces_items`. Inspect the installed signatures, error variants and pagination options with `blood show --docs cloudflare.kv.get_namespace cloudflare.kv.list_namespaces`.

For an optional read from a test account, set `CLOUDFLARE_API_TOKEN` in the environment with read access to Workers KV. Blood 0.0.19 describes its TLS and cryptography as pre-alpha and unaudited. Use scoped test credentials only.

```sh
blood run -- --live ACCOUNT_ID
blood run -- --live ACCOUNT_ID NAMESPACE_ID
blood run -- --live ACCOUNT_ID NAMESPACE_ID KEY
```

These calls list namespaces, show a namespace title or report a key’s byte count. The example never prints the key’s value.

## Use Cloudflare KV

The following excerpt reads binary data and iterates over keys with a prefix. Use it with the [example’s live credentials and error handlers](examples/kv/main.blood).

```blood
let value = cloudflare.kv.get_key(.{
    account_id: "account", namespace_id: "ns", key_name: "assets/logo"
})?
std.sys.Stdio.write_out("${value.body.len()} bytes\n")?
let keys = cloudflare.kv.list_keys_items(.{
    account_id: "account", namespace_id: "ns", prefix: .Some("assets/")
})
loop {
    let .Some(key) = keys.next()? else { break }
    std.sys.Stdio.write_out("${key.name}\n")?
}
```

See the [KV guide](packages/cloudflare/README.md) for writes, metadata, bulk results, errors and the [runnable lifecycle](tests/live/main.blood). Downloads buffer up to 25 MiB. Blood validates the response against the return type and rejects malformed data.

**How we check it.** CI installs the candidate SDK from Git. It runs 50 unchanged Cloudflare tests, compares 15 real loopback HTTP requests across all 13 current KV operations with Distilled’s encoder, and exercises KV pagination using 16 upstream scenarios. The deprecated bulk delete has an offline test. [Coverage and exclusions](packages/cloudflare/README.md#running-distilleds-tests-against-blood) explain each count.

## Explore pagination with Zones

The [example](examples/zones/main.blood) and [its dependencies](examples/zones/package.blood) are checked in. With Blood 0.0.19 and a C toolchain, start from the checkout root.

```sh
cd examples/zones
blood pkg fetch
blood run app.main
```

The default run prints `Offline zone count: 1` using a fixture. The optional `--live` argument reads zones with `CLOUDFLARE_API_TOKEN`.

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

The [selection](generator/generate.ts) controls which operations become clients. Extraction counts all operations found in the selected providers. KV selects the entire service. New operations are included when the pin advances, and an unsupported contract stops generation. Other services select individual operations. Run `bun run generate` after changing the selection or generator. Verification checks that committed output matches a fresh render, runs the generator and [native tests](tests/native/tests.blood), exercises the example and [compares both SDKs](tests/parity.ts) using mocked HTTP. No provider credentials are required.

Run `bun run smithy` to repeat the [AWS JSON conformance run](tests/smithy/README.md) on its own. It uses Distilled’s original runner, which builds temporary Smithy services for testing. Those services are separate from the 22 SDK operations listed below.

CI also runs `bun run mutations` to confirm the tests [catch 15 deliberate regressions](packages/cloudflare/README.md#how-we-check-the-adapters) in a temporary copy of the Blood SDK.

The generator reads HTTP bindings and shapes from Distilled's converted Smithy models. The [declaration reader](generator/contract.ts) inspects the TypeScript syntax tree at the same revision to find the factory, protocol, retry policy, errors and pagination strategy selected for each operation. It rejects unknown strategies and conflicting pagination metadata. The [printer](generator/emit.ts) turns the checked descriptions into Blood types and functions. Each generated service includes a JSON record of its inputs and known differences, used for review only.

## Track upstream releases

[Check Distilled releases](https://github.com/nicu-chiciuc/distilled-blood/actions/workflows/distilled.yml) runs daily at 07:19 UTC and on manual dispatch. Run `bun run check:release` locally to compare the latest `@distilled.cloud/core` version on npm with the [reviewed release](sdk.lock.json). A change produces a workflow warning and a comparison link. Set the repository variable `TRACK_DISTILLED_RELEASES` to `false` to disable the daily check.

The [source revision used for generation](generator/upstream.ts) is pinned separately. The release check leaves it untouched and never executes a new release's converters.

## Evidence and limits

These **22 operations** use one shared Blood core. The previous catalog's compilation percentage applies only to the archived implementation.

| Operation | What is exercised |
| --- | --- |
| Cloudflare listZones | Single page, populated 10 + 10 + 5 traversal, omitted and invalid parameters, code 10001, token refresh, throttling and retry limits |
| Cloudflare listAccounts | Starting at a caller-selected page and suppressing a repeated page |
| Cloudflare getZone | Two upstream cases for declared error precedence and global fallbacks |
| Cloudflare KV namespaces (5) | Create, read, rename, list and delete. 35 upstream cases exercise getNamespace and three exercise listNamespaces. |
| Cloudflare KV keys (5) | Binary put and get, read metadata, list by cursor and delete. Three upstream cases cover reads. |
| Cloudflare KV bulk (4) | Write, get with or without metadata, delete and the deprecated delete route. Partial failures are returned to the caller. |
| Cloudflare listSecrets | Seven upstream page-mode cases including short pages with remaining items |
| Cloudflare getBucket | Shared credentials, typed NoSuchBucket and precedence over a retryable HTTP status |
| Cloudflare createTemporaryCredentials | Sensitive values redact on JSON encoding and require explicit reveal. POST does not replay |
| Stripe CreateEntitlementsFeature | Form bytes, version header, explicit idempotency key and response decoding |
| DynamoDB getItem | Fixed-time signature from Distilled's signer with all headers signed, typed key and binary response |

The default policy permits three attempts for classified Cloudflare GET failures. Each attempt resolves credentials again. The runtime uses Blood's schedule driver and respects integer Retry-After hints up to 30 seconds. Longer or unreadable hints stop replay. The Once layer disables retries. Transport errors currently propagate immediately. Custom transports are responsible for avoiding a second retry loop.

POST, PUT and DELETE each execute once. DynamoDB GetItem uses POST despite being a read. Its upstream retry budget is visible in the contract but disabled until replay safety is established. AWS callers provide a resolved host and signing region. Stripe callers supply a nonempty idempotency key. Cloudflare jurisdiction is available per request. The event hook reports operation, status, code, attempt and retry decision. It does not implement full tracing. Redaction protects ordinary JSON and display output, not in-memory copies or the trusted transport.

The KV example resolves `main` through Git. CI needs no provider credentials. The optional live check creates and removes a temporary namespace. Streaming downloads, automatic credential discovery and complete provider error tables remain open.

## License

[Apache-2.0](LICENSE). See [NOTICE](NOTICE) for attribution.
