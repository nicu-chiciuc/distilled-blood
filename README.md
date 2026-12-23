# Distilled Blood

Generate [Blood](https://blood-lang.org/) clients from [Distilled](https://github.com/alchemy-run/distilled)'s patched API models. This independent experiment uses Bun at generation time. The compiled Cloudflare example needs only the executable and system curl.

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

## Try it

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

## Choose the API surface

Generate a single package containing specific operations, or generate a separate SDK package per service and stability tier. The selectors use upstream operation names. Generation prints the destination or a report path. Each package includes an operation manifest listing omitted parameters, JSON fallbacks and skipped operations.

```sh
bun run generate --select cloudflare 'accounts.stable#listAccounts' 'r2.stable#listBuckets'
bun run generate cloudflare --check
```

Each generated package owns the sdk namespace. Use a selection when your program needs several services together. Generated files are disposable. Edit the generator or examples and regenerate.

## Reproduce the catalog

```sh
bun run setup --all
bun run generate --all
bun run generate cloudflare convex opencode x github google/storage_v1.stable --check
bun run report
```

Allow several GB for the full run. The generator processes only extracted models. The last command combines the full generation inventory with the most recent targeted check. See the per-provider report in COVERAGE.md. Generated, compiler-checked and live-tested are separate milestones. Only the four Cloudflare reads above have been tested live.

## Design

1. Run each pinned Distilled converter in its own process and temporary directory. Capture the operation callback after patches, stability splitting, naming and pagination checks. Require an exact match against the shipped operation declarations by module, name, stability and operation kind.
2. Generate Blood request builders, output types, transport calls and error enums. The Cloudflare adapter checks the success envelope and maps simple exact numeric error codes. Unknown errors preserve the HTTP status and first API error code. The response page retains result metadata.
3. Use Blood's Transport service to switch between curl and an offline fixture. Tests exercise URL encoding, JSON request bodies, missing fields, typed errors and pagination metadata. The live demo includes only the list operations. The create-bucket example only builds a request in the fixture suite.

## Boundaries

This is a pre-alpha language experiment. Inspect the generated bindings before using them. Avoid production workloads and live writes.

- The 166 Smithy-based root generators share an extraction path. GraphQL-only packages and additional nested generators are outside this inventory. AWS and Tencent Cloud are inventoried but need protocol and signing adapters.
- Generic clients assume buffered JSON and an explicitly supplied base URL and authorization value. Provider-specific protocols, signing, retry policies, automatic pagination, binary transfers and streaming are incomplete or unsupported. A successful type check cannot validate the provider's wire format.
- Complex request fields and some response shapes use raw JSON. Some optional bindings are omitted. Enums often use strings. The generator skips operations with unsupported required bindings. Check the operation manifest, including before using any generated write.
- Each live exchange starts system curl with a 30-second timeout and a 16 MiB buffered UTF-8 response limit. Redirects and proxies are disabled. HTTP is allowed only for explicit loopback hosts. This avoids using Blood's pre-alpha TLS implementation.
- Blood and Distilled are pinned because both change quickly. Updating either requires repeating the inventory, compiler checks and fixture suite.

## Acknowledgements

Distilled provides the converters, corrected service models and operation definitions. Blood provides the compiler, JSON support and service model. This project is unaffiliated with either upstream. Provider specifications and generated SDK redistribution may have their own terms.
