# distilled-blood

An experiment: [Distilled](https://github.com/alchemy-run/distilled)'s SDKs in
[Blood](https://github.com/anomalyco/blood). It is unofficial, unfinished, and not published
anywhere. Blood itself is pre-alpha.

```blood
let page = try { resend.list_domains(.{ limit: .Some(10) })? } catch {
    resend.ListDomainsError.InvalidApiKey { message } => ...,
    distilled.CallError.Unsent(u) => ...,
    _ => ...,
}
```

## How it works

Distilled already knows how each API behaves: its schemas say where every value goes, and its
error classes say which responses mean what. This repository takes that as data and has one
engine that acts on it.

- `src/describe.ts` reads a live Distilled operation and writes it down as data. It refuses,
  by name, anything it can't describe in full.
- `engine/` is the only code that builds a request, reads a response, matches an error or
  retries. It follows Distilled's `restProtocol`.
- `src/emit.ts` writes the Blood types of an SDK, from the same data and from Distilled's
  TypeScript declarations. A generated function is one call to the engine. An operation's data
  is a constant, read while the SDK compiles, so data the engine can't read stops the build.
- `src/model.ts` runs Distilled's own converter on the API's spec, to tell whole numbers from
  decimals. TypeScript has only one kind of number, so the published code no longer says.
- `sdks/<name>/<name>.blood` is written by hand, as it is in Distilled: where the API is, how
  it authenticates and how it words its errors.

To add an SDK, write that one file and run `bun run generate <name>`. The first run downloads the
API's spec, at the commit Distilled uses.

## How it is tested

Distilled is the reference, so the expected results are Distilled's.
`bun install && bun run setup && bun run test` runs everything:

- `bun run test:engine [file ...]` runs Distilled's own test files, unmodified, with the Blood
  engine in place of theirs. A test that needs something Blood lacks is listed with the reason.
- `bun run test:sdk [name]` calls every generated function and the same function in Distilled,
  with inputs, answers and failures made from the schemas, and compares what was sent and what
  came back. It also looks up every number in the API's spec.
- `bun run test:web` uses a generated SDK over real connections that drop, fail and refuse.
- `bun run test:blood` covers the few things that exist only in Blood.

### What Distilled's tests do and don't show

Distilled's tests are TypeScript, so `tests/upstream/protocol-rest.ts` stands between them and
Blood. It turns a call into JSON for the Blood program and turns the answer back into the
objects the tests expect. Two controls keep it honest, on every run:

- Distilled's own engine is replaced by one that throws, so it can't do the work.
- Each test also runs with a stub that always succeeds and one that always fails. A test that
  a stub can pass isn't counted.

These parts are still Distilled's in those tests, so they say nothing about Blood's versions:

- Sending the request, redirects included. `test:web` covers Blood's.
- Counting the retry budget. `bun run test:blood` covers Blood's.
- An SDK's address, credentials and error wording. `test:sdk` covers Blood's.
- Filling in idempotency keys. `bun run test:blood` covers Blood's.
- The loop that walks through pages. Blood has none yet.
- The rule for what to retry, when a test passes its own policy.

The compiler version is in `src/blood.ts`, the Distilled revision in `src/distilled.ts`.

## What is missing

- Uploading or downloading files, multipart forms and streamed responses.
- Walking through pages. A caller asks for the next page by hand.
- Errors that Distilled matches with a regular expression.
- Following redirects.
- SDKs with a protocol of their own instead of `restProtocol`, Cloudflare and AWS among them.
- Types with over 200 members, which Blood can't derive JSON for yet.

When an SDK is generated, an operation that needs files, streams, such a pattern or such a type
is left out and named. Nothing is generated in a form that only partly works.
