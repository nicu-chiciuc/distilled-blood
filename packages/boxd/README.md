# boxd

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

[Install a service](../../README.md) using its namespace and the Git path below. Each service includes its Blood dependencies in its package manifest.

| Blood namespace | Git path | Calls |
| --- | --- | ---: |
| [boxd.boxd](src/services/boxd/) | `packages/boxd/src/services/boxd` | 146 |

## Skipped operations

| Service | Operation | Reason |
| --- | --- | --- |
| boxd.stable | agentEvents | streaming |
| boxd.stable | computerAction | binary data: smithy.api#Blob |
| boxd.stable | downloadFile | binary data: smithy.api#Blob |
| boxd.stable | downloadFileStream | streaming |
| boxd.stable | fsList | streaming |
| boxd.stable | fsMkdir | binary data: smithy.api#Blob |
| boxd.stable | fsRead | streaming |
| boxd.stable | fsRealpath | binary data: smithy.api#Blob |
| boxd.stable | fsRemove | binary data: smithy.api#Blob |
| boxd.stable | fsRename | binary data: smithy.api#Blob |
| boxd.stable | fsStat | binary data: smithy.api#Blob |
| boxd.stable | streamLogs | streaming |
| boxd.stable | uploadFile | binary data: smithy.api#Blob |
