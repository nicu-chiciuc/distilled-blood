# Distilled's AWS JSON protocol tests

Run `bun run smithy` after setup. The command also runs as part of `bun run verify`.

At the [pinned Distilled revision](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed/packages/aws/test/protocol-tests), the upstream runner selects 170 client cases for the JsonRpc10 and JsonProtocol test services. Blood runs 150 of those cases.

| Upstream test service | Requests | Responses | Typed errors | Total |
| --- | ---: | ---: | ---: | ---: |
| JsonRpc10 | 14 | 17 | 13 | 44 |
| JsonProtocol | 48 | 45 | 13 | 106 |

The 20 exclusions cover non-finite numbers (12), compression (4), endpoint base paths (2) and structured error members beyond the message (2). Other services and protocols in the upstream file are outside this count. The [selector](services.ts) reports exclusions, checks that every reference case is accounted for and lets generation fail on unexpected unsupported shapes.

## What runs

1. The [runner](run.ts) extracts the original test file, its Smithy fixtures and the TypeScript SDK sources into a temporary workspace. Vitest executes the TypeScript suite. A hook saves the service models after Distilled generates its test clients, including synthesized input and output shapes.
2. The regular Blood generator reads those models and declarations. It builds temporary clients and typed calls to their public functions. These clients exist only during verification.
3. Vitest runs the same test file with the operation constructor redirected to the [test adapter](../vitest/aws.ts). The [native consumer](main.blood) forwards Blood's request to the upstream mock. Blood decodes the reply and returns its result or typed error. The adapter translates dates, bytes and error classes to the representations the original assertions expect.
4. A [guard](../vitest/check-native.ts) requires a native exchange in every selected test. The runner compares the exact set of passing test names to the selection.

All calls use fake credentials and mocked HTTP. The native signer allows AWS hostnames only, so the adapter uses a fixture AWS hostname in place of the default example.com. The suite does not verify custom endpoints or signature validity. Request cases check the outgoing request. Response and error cases check the decoded result. These results measure the two test services, without establishing live AWS compatibility or coverage of the generated catalog.
