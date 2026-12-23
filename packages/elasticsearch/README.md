# elasticsearch

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

[Install a service](../../README.md) using its namespace and the Git path below. Each service includes its Blood dependencies in its package manifest.

| Blood namespace | Git path | Calls |
| --- | --- | ---: |
| [elasticsearch.elasticsearch](src/services/elasticsearch/) | `packages/elasticsearch/src/services/elasticsearch` | 730 |
| [elasticsearch.unstable.elasticsearch](src/unstable-services/elasticsearch/) | `packages/elasticsearch/src/unstable-services/elasticsearch` | 112 |

## Skipped operations

| Service | Operation | Reason |
| --- | --- | --- |
| elasticsearch.stable | msearch | unbound read argument: body |
| elasticsearch.stable | msearch2 | unbound read argument: body |
| elasticsearch.stable | msearchTemplate | unbound read argument: body |
| elasticsearch.stable | msearchTemplate2 | unbound read argument: body |
| elasticsearch.unstable | fleetMsearch | unbound read argument: body |
| elasticsearch.unstable | fleetMsearch2 | unbound read argument: body |
