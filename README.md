# Distilled Blood

Generate a [Blood](https://blood-lang.org/) SDK from a revision of [Distilled](https://github.com/alchemy-run/distilled). Import it into a Blood application, provide a transport and call a function.

```blood
namespace app

pub fn find_bucket(client: sdk.Client, request: sdk.GetBucketRequest) -> Option<sdk.ModelGetBucketResponse>
    needs { sdk.Transport } fails { sdk.GetBucketError } {
    try {
        .Some(sdk.get_bucket(client, request)?)
    } catch {
        sdk.GetBucketError.NoSuchBucket => .None,
        _ => ?
    }
}
```

The application supplies the endpoint and credentials. For example, with a token already in scope the call site can use the native transport.

```blood
let client = sdk.Client {
    base_url: "https://api.cloudflare.com/client/v4",
    authorization: "Bearer $token",
}
provide { sdk.LibHttp, sdk.NativeHttp } {
    let bucket = find_bucket(client, .{ account_id: account_id, bucket_name: "media" })?
}
```

Blood implements the request builders, codecs, response matching, service layers, and supported AWS and Tencent signers. A small C adapter links system libcurl for HTTP and TLS. A compiled request launches no other process. Bun runs the generator, build commands and offline TypeScript comparisons. Generated packages need neither the TypeScript SDKs nor a JavaScript runtime.

This is an experiment. Blood 0.0.19 is pre-alpha. Its maintainers document gaps in ownership checking and unaudited cryptography. Treat the signing code as experimental and use test credentials.

## First call

Install Bun, Git, curl, tar, a C toolchain and libcurl development headers. The installer checks the downloaded Blood compiler against pinned hashes on macOS arm64 and Linux arm64 or x86-64. The verified host is macOS arm64.

```sh
bun install --frozen-lockfile
bun run setup
bun run consumer
bun run generate --select cloudflare 'r2.stable#getBucket' --check
```

The consumer command builds a two-package Blood workspace. It verifies that the app depends on the SDK, runs native tests, and executes the compiled app with an empty executable search path. It prints `media in weur` and `Bucket missing` from local fixtures.

Selection prints the generated package directory. Copy that whole directory into your Blood workspace as a member named `sdk`. Include the C source and the FFI declaration. The consumer example shows how to declare the local dependency. Select multiple operations together to share types and avoid a large service import.

```sh
bun run generate --select cloudflare 'accounts.stable#listAccounts' 'r2.stable#listBuckets' 'r2.stable#getBucket' --check
bun run demo
```

The demo runs fixtures and builds the read-only example. With a scoped CLOUDFLARE_API_TOKEN in the environment, `bun run demo --live` reads the first page of accounts, zones, R2 buckets and Workers. The last two require an account. The optional `--wrangler` flag uses an existing local Wrangler login before starting the binary. It never passes the token on the command line. No command deploys or modifies a resource.

## Follow upstream

The development pin and the npm release lock are independent. The first command below extracts and checks the development snapshot. The next two use the locked release. The last checks a candidate from the npm latest channel.

```sh
bun run sync --all --check
bun run sync --release --check --trust-converters
bun run generate --select cloudflare 'r2.stable#getBucket' --release --check
bun run sync --latest --check --trust-converters
```

- Without a provider filter, sync discovers all SDK and GraphQL generators in the selected revision, including nested APIs and unstable services. Use provider names instead of `--all` for a smaller run.
- The npm version must match the upstream tag's core version. A release can also be selected with `--ref` and a version tag or full commit SHA. For a later selection from an already synced candidate, pass its full SHA to the generate command with `--ref`.
- A new converter executes code from upstream. Review the source before passing `--trust-converters`. The built-in development pin is trusted by default. Set DISTILLED_REPO to an existing checkout with the relevant commits to avoid fetching them. A complete run uses several GB. BLOOD_JOBS sets compiler parallelism and defaults to three.
- The extractor compares module, tier, operation name and method kind to the actual TypeScript exports. A mismatch stops the refresh. Reuse requires matching converter inputs, service trees, mirror and generator fingerprints, plus model checksums. New wire protocols still require an implementation.
- Each module has a manifest with the original name, Blood function or explicit skip reason, open data and unresolved error matchers. Very large packages split between operations. Each part has the complete dependency graph for its operations. A selected operation always gets its whole graph.
- Generation stages a revision in isolation. Failed compiler checks leave the previous published directory intact and produce a failure report. Unchecked runs only measure generation. Compiler verdicts are cached by compiler binary and every source input. The generated output is local and ignored by Git.
- To update the release lock explicitly, append `--accept` to a complete successful latest check. The checked-in GitHub workflow is read-only and opt-in. A manual run or setting TRACK_DISTILLED_RELEASES to true authorizes upstream converter execution on the hosted runner. The workflow uploads reports and never changes the lock or opens a PR.

## What the types mean

A request uses required fields, optional values, typed collections, enums and tagged unions. A missing optional property is omitted. For an optional nullable property, `.Some(.None)` sends null. Required non-nullable fields reject null. On reads, null for an optional non-nullable field is treated as missing. This occurs on Cloudflare account responses.

The codecs keep original wire keys, including renamed fields and keys containing punctuation. They read objects once to index their properties, then decode each declared member. Known structures have no field budget. Unknown enum values can round-trip, while closed discriminator enums reject them. A union with multiple successful equally specific decoders fails decoding. Some member combinations are indistinguishable at generation time and are skipped.

A modeled Document can contain arbitrary JSON. It maps to `std.json.Value`. A model that permits extra properties keeps its declared fields and a map of those extra values. These are the open-data counts in the reports. An unresolved type blocks the operation. Selecting that operation explicitly produces an error. For example, a large typed request can still contain user-defined metadata with no schema.

Simple recursion uses a box. For intersecting cycles, generated reference types accept only the target type through `.new(value)`. The decoder validates the entire nested value before retaining its private encoded representation. Calling `.get()?` decodes that value again. This bounds the type graph the compiler must walk. It adds work on access. The negative fixtures reject invalid nested values and attempts to construct a reference from raw bytes.

An operation has one error enum. A modeled case such as `NoSuchBucket` carries a tag. Shared service errors retain the category, status and numeric code. Unmatched failures retain the HTTP status and available numeric code. Decode and transport failures are distinct. The SDK does not expose raw provider messages or guarantee parity with every provider's custom error logic.

## Coverage and limits

The development and release coverage reports separate matched declarations, emitted calls, compiler checks, open data, unmatched error rules and skipped operations. A compiler check establishes that a package type-checks. Only fixture comparisons and live reads verify behavior for particular cases.

- The ordinary path handles JSON, URL-encoded forms, path labels, query styles, headers and selected response envelopes. Supply the correct base URL, API version headers and credentials. OAuth refresh, endpoint discovery, provider-specific transformations, retries and automatic pagination are incomplete or absent. Pass page tokens explicitly. Continuations stay within the configured base URL.
- AWS JSON 1.0 and 1.1 use a caller-provided host, signing region and credentials. Supply stable idempotency tokens where required. The signer includes Content-Type among its signed headers. Other AWS protocols including Query, REST-XML and RPCv2 CBOR are skipped. Tencent Cloud TC3 supports the default service domain.
- Streaming, gRPC, multipart uploads, binary responses, some dynamic endpoints and some complex error matchers are unsupported. HTTP responses are buffered, limited to 16 MiB of UTF-8 body and 256 KiB of headers. Requests time out after 30 seconds. Redirects are disabled.
- GraphQL supports typed root arguments and typed scalar results where specified. Composite roots need a selection string and a caller-supplied result type. The server validates field names. Use a full document for nested variables. No subscriptions, automatic page traversal or complete upstream redaction behavior.
- The package workflow has been tested with a local Blood workspace dependency. Remote installation and end-to-end compatibility across providers remain unverified.

## Reproduce the checks

After syncing the development snapshot and the release with compiler checks, run the following.

```sh
DISTILLED_REAL_MODELS=1 bun run verify
bun run width
bun run sizes
bun run differential
bun run report --both
```

The size survey counts direct fields separately from distinct reachable structures across every possible branch. The width check exercises the largest real schemas with sparse values. The comparison harness executes hand-written Blood calls and the pinned TypeScript SDK on synthetic data. The TypeScript side uses mock HTTP and dummy credentials. It checks request paths, payloads, selected headers, decoded values and typed failures for Cloudflare, Resend, GitHub and Stripe. Separate native tests cover the AWS and Tencent signing paths.
