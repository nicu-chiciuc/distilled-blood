# e2b

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

[Install a service](../../README.md) using its namespace and the Git path below. Each service includes its Blood dependencies in its package manifest.

| Blood namespace | Git path | Calls |
| --- | --- | ---: |
| [e2b.unstable.admin](src/unstable-services/admin/) | `packages/e2b/src/unstable-services/admin` | 1 |
| [e2b.api_keys](src/services/api_keys/) | `packages/e2b/src/services/api_keys` | 4 |
| [e2b.auth](src/services/auth/) | `packages/e2b/src/services/auth` | 2 |
| [e2b.unstable.auth](src/unstable-services/auth/) | `packages/e2b/src/unstable-services/auth` | 2 |
| [e2b.envd](src/services/envd/) | `packages/e2b/src/services/envd` | 12 |
| [e2b.events](src/services/events/) | `packages/e2b/src/services/events` | 2 |
| [e2b.filesystem](src/services/filesystem/) | `packages/e2b/src/services/filesystem` | 8 |
| [e2b.health](src/services/health/) | `packages/e2b/src/services/health` | 1 |
| [e2b.process](src/services/process/) | `packages/e2b/src/services/process` | 4 |
| [e2b.sandboxes](src/services/sandboxes/) | `packages/e2b/src/services/sandboxes` | 15 |
| [e2b.unstable.sandboxes](src/unstable-services/sandboxes/) | `packages/e2b/src/unstable-services/sandboxes` | 1 |
| [e2b.secrets](src/services/secrets/) | `packages/e2b/src/services/secrets` | 5 |
| [e2b.snapshots](src/services/snapshots/) | `packages/e2b/src/services/snapshots` | 1 |
| [e2b.tags](src/services/tags/) | `packages/e2b/src/services/tags` | 7 |
| [e2b.templates](src/services/templates/) | `packages/e2b/src/services/templates` | 13 |
| [e2b.unstable.unstable](src/unstable-services/unstable/) | `packages/e2b/src/unstable-services/unstable` | 4 |
| [e2b.volume_content](src/services/volume_content/) | `packages/e2b/src/services/volume_content` | 7 |
| [e2b.volumes](src/services/volumes/) | `packages/e2b/src/services/volumes` | 4 |
| [e2b.webhooks](src/services/webhooks/) | `packages/e2b/src/services/webhooks` | 7 |

## Skipped operations

| Service | Operation | Reason |
| --- | --- | --- |
| envd.stable | writeFiles | multipart whole-body upload |
| process.stable | sendProcessInput | binary data: smithy.api#Blob |
