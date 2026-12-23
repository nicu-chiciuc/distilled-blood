# bunny

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

[Install a service](../../README.md) using its namespace and the Git path below. Each service includes its Blood dependencies in its package manifest.

| Blood namespace | Git path | Calls |
| --- | --- | ---: |
| [bunny.containers](src/services/containers/) | `packages/bunny/src/services/containers` | 60 |
| [bunny.core](src/services/core/) | `packages/bunny/src/services/core` | 124 |
| [bunny.database](src/services/database/) | `packages/bunny/src/services/database` | 15 |
| [bunny.logging](src/services/logging/) | `packages/bunny/src/services/logging` | 2 |
| [bunny.origin_errors](src/services/origin-errors/) | `packages/bunny/src/services/origin-errors` | 1 |
| [bunny.scripting](src/services/scripting/) | `packages/bunny/src/services/scripting` | 26 |
| [bunny.shield](src/services/shield/) | `packages/bunny/src/services/shield` | 65 |
| [bunny.storage](src/services/storage/) | `packages/bunny/src/services/storage` | 3 |
| [bunny.stream](src/services/stream/) | `packages/bunny/src/services/stream` | 28 |

## Skipped operations

| Service | Operation | Reason |
| --- | --- | --- |
| storage.stable | uploadFile | mixed body bindings |
| stream.stable | setVideoThumbnail | conflicting binary payload binding |
