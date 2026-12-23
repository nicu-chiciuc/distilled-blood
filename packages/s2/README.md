# s2

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

[Install a service](../../README.md) using its namespace and the Git path below. Each service includes its Blood dependencies in its package manifest.

| Blood namespace | Git path | Calls |
| --- | --- | ---: |
| [s2.access_tokens](src/services/access_tokens/) | `packages/s2/src/services/access_tokens` | 3 |
| [s2.basins](src/services/basins/) | `packages/s2/src/services/basins` | 6 |
| [s2.locations](src/services/locations/) | `packages/s2/src/services/locations` | 3 |
| [s2.metrics](src/services/metrics/) | `packages/s2/src/services/metrics` | 3 |
| [s2.network_policies](src/services/network_policies/) | `packages/s2/src/services/network_policies` | 4 |
| [s2.streams](src/services/streams/) | `packages/s2/src/services/streams` | 6 |

## Skipped operations

| Service | Operation | Reason |
| --- | --- | --- |
| records.stable | append | complex URL or header parameter: com.s2.records#StreamConfig |
| records.stable | checkTail | complex URL or header parameter: com.s2.records#StreamConfig |
| records.stable | read | complex URL or header parameter: com.s2.records#StreamConfig |
