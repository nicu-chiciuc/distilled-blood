# Distilled Blood

Typed [Blood](https://blood-lang.org/) clients generated from [Distilled](https://github.com/alchemy-run/distilled). Install a service with Blood 0.0.19 and Git. Your app sends requests through Blood’s HTTP client. Bun is used to generate the SDKs and run comparison tests.

> **[Native SDK redesign · draft PR #1](https://github.com/nicu-chiciuc/distilled-blood/pull/1)**
>
> Eight operations across Cloudflare, Stripe and AWS now share a Blood core on the redesign branch. [Follow a Cloudflare request](https://github.com/nicu-chiciuc/distilled-blood/blob/redesign/native-sdk/packages/cloudflare/README.md) to see how we run Distilled’s own tests against both SDKs. The full generated catalog and installation instructions below apply to `main`.

**[Browse all providers](packages/)** · [Cloudflare](packages/cloudflare/) · [AWS](packages/aws/) · [Convex](packages/convex/) · [Google](packages/google/) · [GitHub](packages/github/) · [Stripe](packages/stripe/) · [Apache 2.0](LICENSE)

## Current status

**Experimental.** [Offline tests](#what-the-tests-prove) include 18 upstream Google and Cloudflare cases and 87 AWS Query and EC2 Query cases. Live testing so far covers a few read-only Cloudflare calls.

Blood 0.0.19 type-checked bindings for **99.47%** of the service operations in the [Distilled snapshot used here](COVERAGE.md) (162,980 of 163,845). The compiler also checked 1,550 GraphQL root fields, counted separately. The percentage measures compilation only.

| What’s missing | What to expect |
| --- | --- |
| [865 skipped operations](COVERAGE.md#first-reason-for-each-skipped-operation) | The largest gaps are S3 endpoint selection and signing (212), non-JSON media (168) and binary data (112). Each [provider page](packages/) lists its skipped calls and reasons. |
| Streaming and uploads | REST buffers bodies and limits responses to 16 MiB. Some multipart uploads and AWS event streams are unsupported. |
| Pagination and authentication | Handle page tokens, credential refresh and retries in your app. Some services also need an explicit endpoint. |
| GraphQL | Supply the selection and result type for object results. Subscriptions are unsupported. |

Use test credentials only. Blood 0.0.19 describes its [TLS and cryptography](https://github.com/anomalyco/blood/blob/v0.0.19/pkg/http/README.md) as pre-alpha and unaudited.

## Install a service

Each provider lists the Blood namespace and Git path for each service. Services are separate packages so that an application can install just R2, or combine it with Zones. Choose a stable service unless you need an unstable API. Large services may have several parts. Their provider pages list the methods in each part.

Start with the [standalone R2 app](examples/installed/). Copy that directory into an empty folder, including its lockfile. Its [package manifest](examples/installed/package.blood) points at the [R2 service](packages/cloudflare/src/services/r2/) via Git and includes the grants for Blood's HTTP and TLS packages. Git needs read access to this repository. Run these commands from the app directory.

```sh
blood pkg fetch --frozen
blood run
blood test --engine native
```

The example prints `media in weur` and `Bucket missing` using in-memory responses. It requires no Cloudflare account. For a read-only test against Cloudflare, set CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and R2_BUCKET, then run `blood run -- --live`. Use scoped test credentials only.

```blood
provide { cloudflare.r2.Live } {
    let bucket = cloudflare.r2.get_bucket(cloudflare.r2.cloudflare(token), .{
        account_id: account_id, bucket_name: "media"
    })?
}
```

For an existing project, copy the dependency and grants from the manifest. In a workspace, put the grants in the workspace manifest. Run `blood pkg lock` and `blood pkg fetch` from that project. Blood pins the resolved Git commit in the application's lockfile. Commit that lockfile and use `blood pkg update` when you want to move it forward. If you already have R2 installed you can add Zones alongside it.

```sh
blood pkg add https://github.com/nicu-chiciuc/distilled-blood.git --branch main \
  --name cloudflare.zones --path packages/cloudflare/src/services/zones \
  --caps Clock,Fs,Net,Process,Random,Scheduler
```

## Repository layout

- [Packages](packages/) contains the generated Blood clients, grouped by provider and service. For example, see the [R2 API](packages/cloudflare/src/services/r2/api.blood) and its [runtime](packages/cloudflare/src/services/r2/runtime.blood).
- [Core](packages/core/) contains the shared Blood sources. Each service includes the runtime modules it needs in its own namespace. Applications use different client types for different services.
- [Generator](generator/) captures Distilled's models and produces the packages. [Examples](examples/) include standalone applications and local fixture tests.
- To refresh the checked-in catalog, run `bun run sync --all --check --protocol`, then `bun run packages`. Run `bun run packages --check` to compare the current files against a fresh rendering of that snapshot. For the pinned npm release, use `--release` on both sync and packages. Intermediate models and compiler output stay local.

## Generate a smaller SDK

The rest of this guide uses the optional selection workflow. It builds a local Blood package named `sdk` with only the calls you choose. For example, a package with one R2 operation exposes the following call.

```blood
provide { sdk.Live } {
    let bucket = sdk.get_bucket(sdk.cloudflare(token), .{
        account_id: account_id, bucket_name: "media"
    })?
}
```

The compiler checks the request fields and the errors the caller must handle. Here is the lookup from the [starter app](examples/consumer/app/main.blood). It treats a missing bucket as an ordinary lookup result and propagates every other failure.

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

The same function works with an in-memory fixture. This test needs no network or credentials.

```blood
test "missing bucket" {
    let client = sdk.cloudflare("fixture")
    let request = sdk.GetBucketRequest { account_id: "example", bucket_name: "missing" }
    provide { sdk.Fixture(404, r#"{"success":false,"errors":[{"code":10006}]}"#) } {
        assert find_bucket(client, request)? is .None
    }
}
```

`sdk.Live` groups DNS, a task pool and [Blood’s first-party HTTP client](https://github.com/anomalyco/blood/blob/v0.0.19/pkg/http/client/live.blood) with the SDK transport. Provide it once around a batch of calls in `main` to reuse connections. Application functions only need `sdk.Transport`. To supply an HTTP policy or inspect outgoing requests, provide your own `http.Client` and `sdk.BloodHttp` instead.

Blood handles requests, responses, HTTP and TLS in one process. The generated code has no JavaScript dependency and the default build does not link libcurl. Bun runs the generator and reference tests.

Select `--curl` for the optional system libcurl adapter if you need system TLS. Request signing still uses Blood cryptography.

### Build the selected client

Install Bun, Git, curl, tar and a C toolchain for the Blood compiler. The optional curl adapter and its tests also need libcurl development headers. The installer checks the downloaded Blood compiler against pinned hashes on macOS arm64 and Linux arm64 or x86-64. The verified host is macOS arm64.

```sh
bun install --frozen-lockfile
bun run setup
bun run consumer --out my-first-client
bun run generate --select cloudflare 'r2.stable#getBucket' --check
```

The consumer command builds and tests a two-package Blood workspace. The compiled app prints `media in weur` and `Bucket missing` from local fixtures with an empty executable search path. The optional `--out` flag saves the editable workspace in a new directory. It refuses to overwrite an existing directory.

In the printed app directory, use `blood run` and `blood test` with Blood 0.0.19. The default run ignores credentials. For one read-only request, set CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and R2_BUCKET, then use `blood run -- --live`. The example only prints whether it found the bucket.

Selection prints a complete package directory. It fetches first-party HTTP dependencies from the pinned lock. AWS packages also fetch Blood’s XML or CBOR package when a selected operation needs it. Select multiple operations together to share types.

```sh
bun run generate --select cloudflare 'r2.stable#getObject' 'r2.stable#getBucket' --check
bun run generate --select cloudflare 'pages.stable#createDeployment' 'ai.stable#createAiToMarkdown' --workspace --check
bun run demo --anonymous
```

- For an existing REST workspace use `--workspace` and add the result as the `sdk` member. Blood requires the workspace owner to grant access to the transitive HTTP dependencies. The blood-http example includes the workspace grants, the app manifest and a complete consumer. Run `blood pkg lock` at the workspace root. The integration test builds this layout and exercises R2, raw uploads, typed errors and multipart files on loopback.
- The full service catalog uses a transport-neutral core. The compiler can check every binding without installing a separate copy of the HTTP stack in thousands of directories. Use `--select` to include an HTTP provider in a working client. GraphQL clients include Blood HTTP.
- The anonymous demo sends one read-only request to Cloudflare over Blood TLS and expects a typed rejection. Its executable has no environment access. The credentialed demo uses `--live` with the optional curl adapter, reads the first page of accounts, zones, R2 buckets and Workers, and requires a scoped CLOUDFLARE_API_TOKEN. Its optional `--wrangler` flag reads an existing login. The demos never modify resources.

## How requests travel

The `Transport.exchange` service takes a byte vector and returns a `WireResponse`. Custom transports must preserve bytes, duplicate response headers and non-success status codes. Text operations decode the body as UTF-8. RPC v2 CBOR keeps success and error bodies binary. A successful `sdk.get_object` returns the R2 object in `body: Vec<u8>` alongside typed metadata such as `etag` and `content_length`. A missing key still yields `GetObjectError.NoSuchKey`.

For uploads, raw payload members take `Vec<u8>`. A multipart file takes `sdk.Upload { filename: "a.bin", data: [0, 255] }`. The SDK encodes field names and file lists according to the model, checks for boundary collisions, and rejects newlines in part headers. The encoder is independent of Cloudflare. [Blood's URL functions](https://github.com/anomalyco/blood/blob/v0.0.19/std/url/codec_query.blood) handle component and URL-encoded form escaping. The first-party HTTP client handles body framing and delivery.

## Choosing the client

The first argument selects where the SDK sends credentials. Each generated operation declares the client type it needs.

- `sdk.cloudflare(token)` supplies the Cloudflare v4 endpoint. Google services have individual constructors such as `sdk.google_storage_v1(token)` that preserve the service path from the model. Pass a raw bearer token. These helpers use global endpoints. Use an explicit `sdk.Client` for a regional endpoint, a custom host or a different authorization scheme.
- Azure operations with host labels have a service-specific client. For example, `AzureIotcentralDataClient { subdomain: "example", authorization: "Bearer $token" }` resolves to the IoT Central API. Supply a full URL for a URL placeholder such as a Key Vault base URL. DNS labels inside an authority reject path separators. Pagination links stay under the configured base. Supply authorization explicitly. SAS query strings in the endpoint are rejected.
- `UnifiClient` takes an API key and a console location. Use `.Local("https://console.example")` for a console origin or `.Remote("console-id")` for the [cloud connector](https://developer.ui.com/network/v10.5.67/connectorget).
- LinkedIn REST operations take `LinkedInClient` with an explicit six-digit API version and authorization. The client encodes nested [Rest.li](https://linkedin.github.io/rest.li/) lists, records and keys. The OAuth token exchange stays separate. Existing LinkedIn callers should update their client argument.
- For Kubernetes and Grafana patches, choose a content type and supply one representation. Typed merge fields require the merge-patch media type. The upstream Document field accepts a raw patch. Mixing the two fails before sending.
- `GoogleMediaClient` uses the model's upload origin by default. Pass bytes as `media` and optionally set `media_content_type`. A metadata body selects [multipart/related](https://developers.google.com/drive/api/guides/manage-uploads). Omitting media uses the ordinary JSON route. These are buffered, single-request uploads. Resumable sessions and chunking are unavailable.

## Calling AWS

Generate one package that uses three wire protocols.

```sh
bun run generate --select aws 'iam.stable#listUsers' 'cloudwatch.stable#listMetrics' 'cloudwatch.stable#putMetricData' 'eventbridgev2.stable#listEventBuses' --workspace --check
```

With a configured `sdk.AwsClient` and the `sdk.Transport` and `std.sys.Clock` services in scope, a Query call looks like this.

```blood
let page = sdk.list_users(iam, .{ max_items: .Some(5) })?
for user in page.users {
    std.sys.Stdio.write_out("${user.user_name}\n")?
}
```

The caller supplies the service host, signing region, credentials and any idempotency tokens. The example above also needs `std.sys.Stdio` and propagates write errors. The mixed AWS example uses Blood's HTTP stub and dummy credentials. Run it and the wire comparisons with `DISTILLED_REAL_MODELS=1 bun test --test-name-pattern 'AWS Query|mixed SDK'` after syncing the development snapshot.

- [AWS Query](https://smithy.io/2.0/aws/protocols/aws-query-protocol.html) and [EC2 Query](https://smithy.io/2.0/aws/protocols/aws-ec2-query-protocol.html) encode the action, service version and modeled fields as form data. Generated readers consume [Blood XML](https://github.com/anomalyco/blood/blob/v0.0.19/pkg/xml/README.md) tokens and construct typed results. Query timestamps use `JsonDateTime`. The XML reader rejects declarations, mismatched tags, extra roots and nesting past 128 elements. [SimpleDB](https://docs.aws.amazon.com/AmazonSimpleDB/latest/DeveloperGuide/HMACAuth.html) uses SigV2. The STS SAML and web identity exchanges take `sdk.AwsPublicClient` with only a host.
- [REST-XML](https://smithy.io/2.0/aws/protocols/aws-restxml-protocol.html) uses Blood XML for CloudFront and Route 53. The generated codecs bind XML elements separately from HTTP headers. REST-JSON supports fixed query parameters, timestamp bindings and explicit payloads, including Lambda invocation with binary input and output. Signed requests use the actual body bytes.
- Operations with an empty auth list take `AwsPublicClient`. Bearer services take `AwsBearerClient` with a host and token. For Glacier, the SDK sets the version header and defaults the account ID to `-`. Operations requiring a tree checksum are skipped.
- Services advertising both AWS JSON and RPC v2 CBOR use the JSON protocol selected by Distilled. CloudWatch and SQS send the Query compatibility header. CloudWatch compresses `putMetricData` requests of 10 KiB or more before signing the compressed bytes.
- [RPC v2 CBOR](https://smithy.io/2.0/additional-specs/protocols/smithy-rpc-v2.html) uses [Blood CBOR](https://github.com/anomalyco/blood/blob/v0.0.19/pkg/cbor/README.md) to encode and decode binary data directly. Bytes stay bytes. Timestamp tag 1 carries epoch seconds. Unsupported shape kinds block generation.

## Modal over HTTP/2

Modal uses [Blood gRPC](https://github.com/anomalyco/blood/blob/v0.0.19/pkg/grpc/README.md). Sync reads the exact schema mirror commit recorded by Distilled, builds [bproto](https://github.com/anomalyco/blood/blob/v0.0.19/apps/bproto/README.md) once from checksum-pinned Blood sources, and generates the Protobuf messages, client methods and stream receivers. The first run downloads the compiler source archive, the mirror's two service schemas and five pinned Protobuf imports. The SDK has no generation or JavaScript dependency at runtime.

```sh
bun run generate --select modal 'app.stable#appCountLogs' --workspace --check
```

The Modal loopback example shows the workspace layout. Add the generated member as `modal`. A selection narrows the operation index and keeps the linked Protobuf package together. Each operation is matched to a generated method by its full RPC path. Methods present only in the mirror are excluded from the count. The generated `_with` methods accept call options with metadata from `modal.call_options`.

The caller opens and closes a reusable channel, chooses TLS roots and sets timeouts. The example permits cleartext only for a local fixture. The public interface uses native Protobuf message types and `grpc.Status`. Distilled's JSON view, provider-specific TypeScript errors, token exchange and retry policies are separate. The HTTP/2 fixture covers unary success and failure. Server streaming has compiler coverage only.

## Follow upstream

The development pin and the npm release lock are independent. The first command below extracts and checks the development snapshot. The next two use the locked release. The last checks a candidate from the npm latest channel.

```sh
bun run sync --all --check --protocol
bun run sync --release --check --protocol --trust-converters
bun run generate --select cloudflare 'r2.stable#getBucket' --release --check
bun run sync --latest --check --protocol --trust-converters
```

- Without a provider filter, sync discovers all SDK and GraphQL generators in the selected revision, including nested APIs and unstable services. Use provider names instead of `--all` for a smaller run.
- The npm version must match the upstream tag's core version. A release can also be selected with `--ref` and a version tag or full commit SHA. For a later selection from an already synced candidate, pass its full SHA to the generate command with `--ref`.
- A new converter executes code from upstream. Review the source before passing `--trust-converters`. The built-in development pin is trusted by default. Set DISTILLED_REPO to an existing checkout with the relevant commits to avoid fetching them. A complete run uses several GB. BLOOD_JOBS sets compiler parallelism and defaults to three.
- The extractor compares module, tier, operation name and method kind to the actual TypeScript exports. A mismatch stops the refresh. Reuse requires matching converter inputs, service trees, mirror and generator fingerprints, plus model checksums. New wire protocols still require an implementation.
- Each module has a manifest with the original name, Blood function or explicit skip reason, open data and unresolved error matchers. Very large packages split between operations. Each part has the complete dependency graph for its operations. A selected operation always gets its whole graph.
- Generation stages a revision in isolation. Failed compiler checks leave the previous published directory intact and produce a failure report. Unchecked runs only measure generation. Compiler verdicts are cached by compiler binary and every source input. The full build stays local until the packages command exports service sources into the tracked catalog.
- To update the release lock explicitly, append `--accept` to a complete successful latest check. The release workflow is read-only and opt-in. It syncs the pinned development models, runs the real-model tests and then checks the candidate. A manual run or setting TRACK_DISTILLED_RELEASES to true authorizes upstream converter execution on the hosted runner. The workflow uploads reports and never changes the lock or opens a PR.

## What the types mean

A request uses required fields, optional values, typed collections, enums and tagged unions. A missing optional property is omitted. For an optional nullable property, `.Some(.None)` sends null. Required non-nullable fields reject null. On reads, null for an optional non-nullable field is treated as missing. This occurs on Cloudflare account responses.

The codecs keep original wire keys, including renamed fields and keys containing punctuation. They read objects once to index their properties, then decode each declared member. Known structures have no field budget. REST enums and generated GraphQL result enums preserve unknown values. Input-only GraphQL enums and closed union discriminators reject unknown variants. A union with multiple successful equally specific decoders fails decoding. Some member combinations are indistinguishable at generation time and are skipped.

A modeled Document can contain arbitrary JSON. It maps to `std.json.Value`. A model that permits extra properties keeps its declared fields and a map of those extra values. These are the open-data counts in the reports. An unresolved type blocks the operation. Selecting that operation explicitly produces an error. For example, a large typed request can still contain user-defined metadata with no schema.

Simple recursion uses a box. For intersecting cycles, generated reference types accept only the target type through `.new(value)`. The decoder validates the entire nested value before retaining its private encoded representation. Calling `.get()?` decodes that value again. This bounds the type graph the compiler must walk. It adds work on access. The negative fixtures reject invalid nested values and attempts to construct a reference from raw bytes.

An operation has one error enum. A modeled case such as `NoSuchBucket` carries a tag. Shared service errors carry the category, status and numeric code. Unmatched HTTP errors carry the status and available numeric code when the SDK can parse the response. Decode and transport failures are distinct. The SDK does not expose raw provider messages or guarantee parity with every provider's custom error logic.

## Coverage and limits

The [development report](COVERAGE.md) covers the checked-in packages. The [release report](COMPATIBILITY.md) covers Distilled 1.0.0-rc.24, where 157,239 of 158,331 service operations (99.31%) type-checked.

The report command writes a filterable CSV of skipped operations into each checked snapshot with the provider, module, operation and exact reason. The development and release coverage reports separate matched declarations, emitted calls, compiler checks, open data, unmatched error rules and skipped operations. A compiler check establishes that a package type-checks. Only fixture comparisons and live reads verify behavior for particular cases.

- The ordinary path handles JSON, URL-encoded forms, path labels, query styles, headers and selected response envelopes. Supply the correct base URL, API version headers and credentials. OAuth refresh, endpoint discovery, provider-specific transformations, retries and automatic pagination are incomplete or absent. Pass page tokens explicitly. Continuations stay within the configured base URL.
- [AWS JSON](https://smithy.io/2.0/aws/protocols/aws-json-1_1-protocol.html) 1.0 and 1.1 use `POST /` and an operation target header. [REST-JSON](https://smithy.io/2.0/aws/protocols/aws-restjson1-protocol.html) uses each operation’s HTTP bindings. The shared SigV4 signer signs the serialized body, encoded path, sorted query pairs, host and modeled headers. Supply the host, signing region, credentials and stable idempotency tokens. Static host prefixes apply before signing. S3 endpoint resolution and signing, input-dependent AWS host prefixes and custom checksums still block some operations. Tencent Cloud TC3 supports the default service domain.
- The REST transport buffers uploads and downloads with a 16 MiB response limit. REST streaming, some whole-body multipart mappings, storage XML and some complex error matchers remain unsupported. The first-party client supplies timeout and network policy. The curl adapter has a 30-second timeout and 256 KiB header limit. Neither default follows redirects.
- GraphQL supports typed root arguments and typed scalar results where specified. Composite roots need a selection string and a caller-supplied result type. The server validates field names. Use a full document for nested variables. No subscriptions, automatic page traversal or complete upstream redaction behavior.
- The installation test imports R2 and Zones together by Git path. A separate clean install from GitHub fetched the R2 sources, manifest, lockfile, license and notice, plus Git metadata and Blood dependencies. The full catalog has not been tested end to end.

### Integer types

Distilled's OpenAPI conversion can give IDs, byte counts and smaller numbers the same integer type. Outside AWS, generated Blood clients use `i64` for these integers. If you upgrade from the earlier bindings and pass an explicitly typed `i32`, widen it with `.to_i64()`. Each API still enforces its own limits. AWS Smithy `Integer` remains `i32` and `Long` remains `i64`.

## What the tests prove

These offline regressions exercise generated clients and their shared runtime.

- **GitHub Actions** passes artifact ID 4,294,967,297 through the URL and response, and decodes a 2 GiB byte count.
- **CloudWatch** checks the request one byte below and exactly at the 10 KiB gzip threshold using Blood’s HTTP stub. A separate fixture checks signing and decompresses the body.
- **AWS** preserves the status of unreadable JSON, XML and CBOR error responses. A recognized AWS JSON error header takes precedence. Malformed success payloads still fail decoding.
- **Google Drive** sends a media upload to the versioned upload URL on both snapshots. The stub checks its method, content type and bytes.
- **Google Retail** checks that a matching 400 response selects `RetailDataUseTermsNotAccepted` on both development (`google`) and [rc.24](COMPATIBILITY.md) (`gcp`). An unrelated 400 stays generic.

`bun run protocol` replays upstream examples offline. Use `--release` or `--ref` with a synced commit SHA to exercise another snapshot. The release workflow and `sync --accept` require this check before replacing the catalog or changing the lock. A full sync with `--protocol` records the results in the snapshot’s protocol.json report. Changes to upstream fixture files are flagged for review. The runner executes only selected test callbacks at the fixed development pin.

- **Google and Cloudflare.** The runner extracts 12 [Google](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/google/test/protocol.test.ts) and six [Cloudflare](https://github.com/alchemy-run/distilled/blob/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/cloudflare/test/protocol.test.ts) test bodies, including their original assertions. A separate Blood app calls eleven generated operations through `sdk.BloodHttp` and Blood’s `http.Client.Stub`. The test adapter maps the recorded HTTP requests and typed results into the shapes the tests expect. Additional native checks cover rejected path segments, escaped resource names, default URLs, Drive upload bytes, Google Retail errors and typed errors inside Cloudflare responses.
- **AWS Query and EC2 Query.** The production generator builds the two synthetic services in [Distilled’s Smithy fixture model](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/aws/test/protocol-tests). The runner compares 46 signed requests at the transport boundary by method, path, modeled headers and form pairs. It compares 41 decoded XML or empty success responses. The 44 skipped operation cases have individual reasons, including compression, recursion, timestamp formats and non-finite floats. These checks exclude HTTP framing, error-shape fixtures and other protocol families. The test services stay fixed across SDK releases.

These counts describe scenarios. Many scenarios can exercise one operation. Compiler coverage and live reads are separate measurements.

## Reproduce the checks

Pushes and pull requests run a smaller set of generator and Blood tests without executing upstream converters. A failed protocol replay leaves the last successful snapshot in place and saves the error and compiler results in a separate failure report. A successful checked sync clears that report.

After syncing the development snapshot and the release with compiler checks, run the following.

```sh
DISTILLED_REAL_MODELS=1 bun run verify
bun run width
bun run sizes
bun run differential
bun run protocol
bun run protocol --release
bun run report --both
```

The size survey counts direct fields separately from distinct reachable structures across every possible branch. The width check exercises the largest real schemas with sparse values. The comparison harness executes hand-written Blood calls and the pinned TypeScript SDK on synthetic data. The TypeScript side uses mock HTTP and dummy credentials. It checks request paths, payloads, selected headers, decoded values and typed failures for Cloudflare, Resend, GitHub and Stripe. Separate native tests cover AWS and Tencent signing. The AWS fixtures compare generated requests with Distilled’s serializers and signers using a fixed clock, then exercise response decoding with synthetic payloads. They do not contact AWS.

## License

Distilled Blood is licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. Third-party components retain their own licenses.
