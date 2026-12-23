# Distilled Blood

Generate [Blood](https://blood-lang.org/) clients from [Distilled](https://github.com/alchemy-run/distilled). The release tracker follows the operations Distilled ships. It discovers new provider packages, nested services, unstable APIs and GraphQL clients without a list of provider names.

There are two ways to run a client.

- **Follow Distilled releases** for broad coverage. Blood owns the types and the call site. An explicit Bun host runs the matching Distilled SDK for signing, protocol handling and retries. GraphQL clients use the Blood HTTP transport. See the [compatibility report](COMPATIBILITY.md).
- **Generate standalone clients** from the underlying Smithy models when a native executable is the priority. This path has narrower protocol support. See the [native report](COVERAGE.md).

## Follow a release

Install Bun, Git, curl, tar and a C toolchain. The compiler installer supports macOS arm64 and Linux arm64 or x86-64. Allow several GB for sources, generated packages and checks.

```sh
bun install --frozen-lockfile
bun run setup --compiler-only
bun run sync --latest --check
```

The last command reads the npm latest tag for @distilled.cloud/core, resolves the matching Git tag and compares it with the pinned release. It stages a complete SDK snapshot per commit, including the matching upstream TypeScript sources. A new declaration in an existing format needs no generator edit. Unknown operation kinds, missing provider outputs and mismatches with the declarations in Git stop the run.

The command prints the snapshot directory. Its summary gives the inventory. The changes report lists added and removed operation identifiers and modified modules, including stability changes. Moving or renaming a module appears as removals and additions. A module change can include documentation edits. The reports do not classify breaking type changes.

The check imports each SDK service in an isolated child process, compares operation exports, runs offline protocol fixtures and checks the largest module in each service tree plus every GraphQL package with Blood. This executes upstream code. Use trusted revisions. The fixture HTTP client has no network transport. It checks Cloudflare query parameters, AWS and Tencent Cloud signing headers, and a bounded X event stream. The DynamoDB example compiles and calls the SDK from Blood.

```sh
# Use the locked release, or adopt npm latest locally after the checks pass
bun run sync
bun run sync --latest --accept

# Inspect a particular upstream commit alongside the locked release
bun run sync --ref ebc61927b9e227464cc09bad4ed161171bae63ed --check

# Check every emitted package in the locked release with Blood
bun run audit --all
```

An optional GitHub Actions workflow can run manually or check daily when the repository variable TRACK_DISTILLED_RELEASES is true. It uploads reports to that repository. It cannot change the pin, create a PR or publish a package. No schedule runs on the developer machine.

## Call a generated SDK

Each service is a Blood package. The operation manifest gives the function name, original export, input and output types, and fallback reasons. Use one generated package as the working directory and add a main function. The [DynamoDB fixture](examples/distilled/main.blood) and [Cloudflare read](examples/distilled/cloudflare.blood) show the whole call site. The application supplies the Bun executable and that snapshot’s host script. To run the offline DynamoDB example after generating the pinned release, use `bun run smoke`.

```blood
provide { BunSdk(bun, host) } {
    let result = list_tables(.{ Limit: .Some(4.0) })?
}
```

The host checks the revision, module and operation against the generated manifest. It starts a process per call, reads input on stdin, and returns JSON over stdout. It inherits the application's environment and uses Distilled's environment credential layers. Provide only the environment needed for the service. Providers that require a connection, a special credential layer or extra context may need an application adapter. Treat an ambiguous failure or timeout on a write as an unknown outcome. Upstream retry policies still apply.

- Optional input fields default to omitted. For a nullable optional field, `.Some(.None)` sends an explicit null. Unsupported unions, very wide structures, and complex nested types retain JSON values. SDK numbers use f64.
- Raw values can use single-key tags for $bytes (base64), $bigint (decimal), $date (ISO) and $secret (redacted input). Use $object to escape a literal tag object. The host refuses redacted outputs and nested binary streams. It limits buffered responses to 16 MiB and the Blood child process to 35 seconds.
- Server-streaming methods use a take_ prefix and take a limit of 1–1,000 events. These return a finite batch. Long-lived subscriptions and incremental delivery need another transport.
- GraphQL generates query and mutation helpers with typed arguments. The caller supplies the selection string and response type for objects. Nested variables can use the lower-level graphql function. The server checks field names. Use the GraphQL origin and appropriate Authorization header for the provider. Other auth headers, subscriptions and automatic pagination are outside this client.
- The inventory covers generated service operations and GraphQL roots. Handwritten utilities, alternate entry points and all behavior of Effect itself are outside that count. Compiler checks and export matches cannot establish live compatibility. Only Cloudflare reads have been exercised live.

## Try the standalone Cloudflare client

The first example reads the first page of accounts and zones, then lists R2 buckets and Workers in the first account. It prints counts and makes four GET requests when an account is present. The demo never asks for a write permission.

```blood
provide { Curl } {
    let accounts = list_accounts(client, .{})?
    if accounts.value.len() > 0 {
        let account = accounts.value[0].id
        let page = list_buckets(client, .{ account_id: account.clone() })?
        std.sys.Stdio.write_out("Buckets on this page: ${page.value.buckets.len()}\n")?
    }
}
```

### Build and verify

Tested with Bun 1.3.13 and Blood 0.0.19 on Apple Silicon. Install Git, curl, tar and the Xcode command line tools first. The installer also recognizes Linux x86-64 and arm64 release archives. Linux requires Clang 16 or later and glibc 2.27 or later.

```sh
bun install --frozen-lockfile
bun run setup
bun run verify
```

Setup downloads a checksum-pinned Blood compiler into the local cache, fetches the pinned Distilled commit into a bare repository, and runs the Cloudflare converter against its pinned API mirror. It leaves the system PATH alone. Set BLOOD_BIN or DISTILLED_REPO to absolute paths to reuse an existing compiler or repository. Verification works offline after setup. It runs TypeScript tests, Blood fixtures and a native build.

For a live read, export CLOUDFLARE_API_TOKEN in your shell, or use a signed-in Wrangler installation. Use a token with read access to the accounts, zones, R2 buckets and Workers you intend to query. A restricted token may return fewer resources or deny an operation.

```sh
bun run demo --live
# Alternatively, use Wrangler when no token is set
bun run demo --live --wrangler
```

The CLI passes a credential to the compiled demo only for a live run. The transport feeds the authorization header to curl over stdin. The example uses the public Cloudflare API origin. Use only trusted origins with your own clients.

### Choose the standalone API surface

Generate a single package containing specific operations, or generate a separate SDK package per service and stability tier. The selectors use upstream operation names. Generation prints the destination or a report path. Each package includes an operation manifest listing omitted parameters, JSON fallbacks and skipped operations.

```sh
bun run generate --select cloudflare 'accounts.stable#listAccounts' 'r2.stable#listBuckets'
bun run generate cloudflare --check
```

Each generated package owns the sdk namespace. Use a selection when your program needs several services together. Generated files are disposable. Edit the generator or examples and regenerate.

### Reproduce the standalone catalog

```sh
bun run setup --all
bun run generate --all
bun run generate cloudflare convex opencode x github google/storage_v1.stable --check
bun run report
```

Allow several GB for the full run. The generator processes only extracted models. The last command combines the full generation inventory with the most recent targeted check. See the per-provider report in COVERAGE.md. Generated, compiler-checked and live-tested are separate milestones. Only the four Cloudflare reads above have been tested live.

### Standalone design

1. Run each pinned Distilled converter in its own process and temporary directory. Capture the operation callback after patches, stability splitting, naming and pagination checks. Require an exact match against the shipped operation declarations by module, name, stability and operation kind.
2. Generate Blood request builders, output types, transport calls and error enums. The Cloudflare adapter checks the success envelope and maps simple exact numeric error codes. Unknown errors preserve the HTTP status and first API error code. The response page retains result metadata.
3. Use Blood's Transport service to switch between curl and an offline fixture. Tests exercise URL encoding, JSON request bodies, missing fields, typed errors and pagination metadata. The live demo includes only the list operations. The create-bucket example only builds a request in the fixture suite.

### Standalone boundaries

This is a pre-alpha language experiment. Inspect the generated bindings before using them. Avoid production workloads and live writes.

- The 166 Smithy-based root generators share an extraction path. GraphQL-only packages and additional nested generators are outside this inventory. AWS and Tencent Cloud are inventoried but need protocol and signing adapters.
- Generic clients assume buffered JSON and an explicitly supplied base URL and authorization value. Provider-specific protocols, signing, retry policies, automatic pagination, binary transfers and streaming are incomplete or unsupported. A successful type check cannot validate the provider's wire format.
- Complex request fields and some response shapes use raw JSON. Some optional bindings are omitted. Enums often use strings. The generator skips operations with unsupported required bindings. Check the operation manifest, including before using any generated write.
- Each live exchange starts system curl with a 30-second timeout and a 16 MiB buffered UTF-8 response limit. Redirects and proxies are disabled. HTTP is allowed only for explicit loopback hosts. This avoids using Blood's pre-alpha TLS implementation.
- Blood and Distilled are pinned because both change quickly. The standalone model pin is independent of the SDK release tracker.

## Acknowledgements

Distilled provides the converters, corrected service models and operation definitions. Blood provides the compiler, JSON support and service model. This project is unaffiliated with either upstream. Provider specifications and generated SDK redistribution may have their own terms.
