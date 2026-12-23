# namespacelabs

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

[Install a service](../../README.md) using its namespace and the Git path below. Each service includes its Blood dependencies in its package manifest.

| Blood namespace | Git path | Calls |
| --- | --- | ---: |
| [namespacelabs.unstable.artifacts](src/unstable-services/artifacts/) | `packages/namespacelabs/src/unstable-services/artifacts` | 6 |
| [namespacelabs.unstable.bazel_cache](src/unstable-services/bazel_cache/) | `packages/namespacelabs/src/unstable-services/bazel_cache` | 1 |
| [namespacelabs.unstable.bazel](src/unstable-services/bazel/) | `packages/namespacelabs/src/unstable-services/bazel` | 2 |
| [namespacelabs.unstable.builder](src/unstable-services/builder/) | `packages/namespacelabs/src/unstable-services/builder` | 4 |
| [namespacelabs.buildkite_jobs](src/services/buildkite_jobs/) | `packages/namespacelabs/src/services/buildkite_jobs` | 1 |
| [namespacelabs.buildkite_queue](src/services/buildkite_queue/) | `packages/namespacelabs/src/services/buildkite_queue` | 3 |
| [namespacelabs.unstable.compute_observability](src/unstable-services/compute_observability/) | `packages/namespacelabs/src/unstable-services/compute_observability` | 1 |
| [namespacelabs.unstable.compute_storage](src/unstable-services/compute_storage/) | `packages/namespacelabs/src/unstable-services/compute_storage` | 10 |
| [namespacelabs.unstable.compute_usage](src/unstable-services/compute_usage/) | `packages/namespacelabs/src/unstable-services/compute_usage` | 5 |
| [namespacelabs.unstable.compute](src/unstable-services/compute/) | `packages/namespacelabs/src/unstable-services/compute` | 15 |
| [namespacelabs.unstable.egress](src/unstable-services/egress/) | `packages/namespacelabs/src/unstable-services/egress` | 5 |
| [namespacelabs.unstable.experimental_compute_reservation](src/unstable-services/experimental_compute_reservation/) | `packages/namespacelabs/src/unstable-services/experimental_compute_reservation` | 5 |
| [namespacelabs.unstable.experimental_remote_results](src/unstable-services/experimental_remote_results/) | `packages/namespacelabs/src/unstable-services/experimental_remote_results` | 2 |
| [namespacelabs.unstable.github_image](src/unstable-services/github_image/) | `packages/namespacelabs/src/unstable-services/github_image` | 1 |
| [namespacelabs.unstable.github_jobs](src/unstable-services/github_jobs/) | `packages/namespacelabs/src/unstable-services/github_jobs` | 1 |
| [namespacelabs.unstable.github_profile](src/unstable-services/github_profile/) | `packages/namespacelabs/src/unstable-services/github_profile` | 5 |
| [namespacelabs.unstable.gradle_cache](src/unstable-services/gradle_cache/) | `packages/namespacelabs/src/unstable-services/gradle_cache` | 2 |
| [namespacelabs.unstable.httpcache](src/unstable-services/httpcache/) | `packages/namespacelabs/src/unstable-services/httpcache` | 2 |
| [namespacelabs.unstable.iam_tenant_membership](src/unstable-services/iam_tenant_membership/) | `packages/namespacelabs/src/unstable-services/iam_tenant_membership` | 2 |
| [namespacelabs.unstable.iam_tenant](src/unstable-services/iam_tenant/) | `packages/namespacelabs/src/unstable-services/iam_tenant` | 21 |
| [namespacelabs.unstable.iam_token](src/unstable-services/iam_token/) | `packages/namespacelabs/src/unstable-services/iam_token` | 7 |
| [namespacelabs.unstable.image](src/unstable-services/image/) | `packages/namespacelabs/src/unstable-services/image` | 4 |
| [namespacelabs.unstable.private_devbox](src/unstable-services/private_devbox/) | `packages/namespacelabs/src/unstable-services/private_devbox` | 36 |
| [namespacelabs.unstable.private_git_manager](src/unstable-services/private_git_manager/) | `packages/namespacelabs/src/unstable-services/private_git_manager` | 2 |
| [namespacelabs.unstable.private_user_sessions](src/unstable-services/private_user_sessions/) | `packages/namespacelabs/src/unstable-services/private_user_sessions` | 4 |
| [namespacelabs.unstable.registry](src/unstable-services/registry/) | `packages/namespacelabs/src/unstable-services/registry` | 9 |
| [namespacelabs.unstable.testing](src/unstable-services/testing/) | `packages/namespacelabs/src/unstable-services/testing` | 3 |
| [namespacelabs.unstable.vault](src/unstable-services/vault/) | `packages/namespacelabs/src/unstable-services/vault` | 5 |

## Skipped operations

| Service | Operation | Reason |
| --- | --- | --- |
| artifacts.unstable | listArtifacts | binary data: smithy.api#Blob |
| audit.unstable | listEntries | binary data: smithy.api#Blob |
| bazel.unstable | listInvocations | binary data: smithy.api#Blob |
| compute_command.unstable | runCommandSync | binary data: smithy.api#Blob |
| compute_observability.unstable | fetchInstanceEgress | binary data: smithy.api#Blob |
| compute_observability.unstable | fetchInstanceLogs | binary data: smithy.api#Blob |
| compute_storage.unstable | listPersistentVolumes | binary data: smithy.api#Blob |
| compute.unstable | createInstance | binary data: smithy.api#Blob |
| compute.unstable | describeInstance | binary data: smithy.api#Blob |
| compute.unstable | getSSHConfig | binary data: smithy.api#Blob |
| compute.unstable | listInstances | binary data: smithy.api#Blob |
| experimental_remote_results.unstable | fetchResult | binary data: smithy.api#Blob |
| experimental_remote_results.unstable | finalizeUploadResult | binary data: smithy.api#Blob |
| experimental_remote_results.unstable | listResults | binary data: smithy.api#Blob |
| experimental_remote_results.unstable | prepareUploadResult | binary data: smithy.api#Blob |
| github_jobs.unstable | listJobs | binary data: smithy.api#Blob |
| iam_token.unstable | listRevokableTokens | binary data: smithy.api#Blob |
| image.unstable | listBlueprints | binary data: smithy.api#Blob |
| private_devbox.unstable | activate | binary data: smithy.api#Blob |
| private_devbox.unstable | fetch | binary data: smithy.api#Blob |
| private_devbox.unstable | list | binary data: smithy.api#Blob |
| private_devbox.unstable | listBlueprints | binary data: smithy.api#Blob |
| private_devbox.unstable | listImages | binary data: smithy.api#Blob |
| private_devbox.unstable | listTemplates | binary data: smithy.api#Blob |
| registry.unstable | listImages | binary data: smithy.api#Blob |
| registry.unstable | listRepositories | binary data: smithy.api#Blob |
| registry.unstable | listTags | binary data: smithy.api#Blob |
| registry.unstable | listTagVersions | binary data: smithy.api#Blob |
