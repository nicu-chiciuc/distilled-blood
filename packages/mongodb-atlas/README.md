# mongodb-atlas

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

[Install a service](../../README.md) using its namespace and the Git path below. Each service includes its Blood dependencies in its package manifest.

| Blood namespace | Git path | Calls |
| --- | --- | ---: |
| [mongodb_atlas.atlas](src/services/atlas/) | `packages/mongodb-atlas/src/services/atlas` | 474 |

## Skipped operations

| Service | Operation | Reason |
| --- | --- | --- |
| atlas.stable | createGroupClusterOnlineArchive | unbounded recursive union: com.mongodbatlas.api#OnlineArchiveSchedule |
| atlas.stable | createGroupStreamConnection | unbounded recursive union: com.mongodbatlas.api#SchemaRegistryAuthentication |
| atlas.stable | createGroupStreamWorkspace | unbounded recursive union: com.mongodbatlas.api#StreamsConnectionOutput |
| atlas.stable | deleteGroupClusterBackupSchedule | unbounded recursive union: com.mongodbatlas.api#DiskBackupCopyPolicyItem |
| atlas.stable | getGroupClusterBackupSchedule | unbounded recursive union: com.mongodbatlas.api#DiskBackupCopyPolicyItem |
| atlas.stable | getGroupClusterOnlineArchive | unbounded recursive union: com.mongodbatlas.api#OnlineArchiveSchedule |
| atlas.stable | getGroupStreamConnection | unbounded recursive union: com.mongodbatlas.api#StreamsConnectionOutput |
| atlas.stable | getGroupStreamWorkspace | unbounded recursive union: com.mongodbatlas.api#StreamsConnectionOutput |
| atlas.stable | listGroupClusterOnlineArchives | unbounded recursive union: com.mongodbatlas.api#OnlineArchiveSchedule |
| atlas.stable | listGroupStreamConnections | unbounded recursive union: com.mongodbatlas.api#StreamsConnectionOutput |
| atlas.stable | listGroupStreamWorkspaces | unbounded recursive union: com.mongodbatlas.api#StreamsConnectionOutput |
| atlas.stable | updateGroupClusterBackupSchedule | unbounded recursive union: com.mongodbatlas.api#DiskBackupCopyPolicyItemInput |
| atlas.stable | updateGroupClusterOnlineArchive | unbounded recursive union: com.mongodbatlas.api#OnlineArchiveSchedule |
| atlas.stable | updateGroupStreamConnection | unbounded recursive union: com.mongodbatlas.api#SchemaRegistryAuthentication |
| atlas.stable | updateGroupStreamWorkspace | unbounded recursive union: com.mongodbatlas.api#StreamsConnectionOutput |
| atlas.stable | withGroupStreamSampleConnections | unbounded recursive union: com.mongodbatlas.api#StreamsConnectionOutput |
