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
- `web/` sends the requests with Blood's HTTP client.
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

Distilled is the judge. No expected result is written by hand where Distilled can give one.
`bun install && bun run setup && bun run test` runs everything.

**Whole SDKs, side by side** (`bun run test:sdk [name]`). An SDK in Blood and the same SDK in
Distilled are two programs that call one local server, each with its own HTTP client. For every
function, the inputs and the server's answers are made from the operation's schemas: good
answers, every declared failure, answers of the wrong shape, servers that recover, ask for a
wait, move or drop the connection. What arrives at the server, how long each SDK waits and what
the caller gets have to be the same. Only the clock and the dice are fixed.

**Operations from every SDK** (`bun run test:operations`). A typed SDK shows the engine only what
its own API needs. So the same comparison runs operations as plain data, taken from all of
Distilled's SDKs. `tests/sdk/choose.ts` picks the fewest that have, between them, every kind of
member, type and error that any of them has.

**Distilled's own tests** (`bun run test:engine [file ...]`). Its test files run unmodified with
the Blood engine in place of its REST engine. They are TypeScript, so
`tests/upstream/protocol-rest.ts` passes values between the two languages. On every run:

- Distilled's own engine throws if anything calls it.
- Each test also runs with a stub that always succeeds and one that always fails. A test that
  a stub can pass isn't counted.
- A test that needs something Blood lacks is listed with the reason. Any other failure fails
  the run.

In these tests the connection, the retry budget, the idempotency keys and an SDK's address and
credentials are still Distilled's. The side-by-side runs cover Blood's.

**Blood's own tests** (`bun run test:blood`) are for what has no counterpart in Distilled.

**Whether any of this looks at Blood** (`bun run test:faults [file ...]`). A test can pass
because something around it does the work, or because nothing checks the answer. So this breaks
the Blood code in every small way, one at a time: a comparison turned around, a number one
higher, a statement left out. Each fault has to fail one of the tests above. One that nothing
notices fails the run, unless `tests/faults/harmless.txt` says why it makes no difference.
It takes long, so GitHub shares it between machines on every pull request.

The compiler version is in `src/blood.ts`, the Distilled revision in `src/distilled.ts`.

## What is missing

- Uploading or downloading files, multipart forms and streamed responses.
- Walking through pages. A caller asks for the next page by hand.
- Errors that Distilled matches with a regular expression.
- Most header values with a character outside ASCII. Blood's HTTP client refuses to send them.
- Checking an answer against its schema without reading it into a type, as Distilled can.
- SDKs with a protocol of their own instead of `restProtocol`, Cloudflare and AWS among them.
- Types with over 200 members, which Blood can't derive JSON for yet.

When an SDK is generated, an operation that needs files, streams, such a pattern or such a type
is left out and named. Nothing is generated in a form that only partly works.
