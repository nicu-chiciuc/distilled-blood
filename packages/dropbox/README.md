# dropbox

Generated from [Distilled ebc61927b9](https://github.com/alchemy-run/distilled/tree/ebc61927b9e227464cc09bad4ed161171bae63ed).

[Install a service](../../README.md) using its namespace and the Git path below. Each service includes its Blood dependencies in its package manifest.

| Blood namespace | Git path | Calls |
| --- | --- | ---: |
| [dropbox.account](src/services/account/) | `packages/dropbox/src/services/account` | 2 |
| [dropbox.auth](src/services/auth/) | `packages/dropbox/src/services/auth` | 2 |
| [dropbox.check](src/services/check/) | `packages/dropbox/src/services/check` | 2 |
| [dropbox.contacts](src/services/contacts/) | `packages/dropbox/src/services/contacts` | 2 |
| [dropbox.file_properties](src/services/file-properties/) | `packages/dropbox/src/services/file-properties` | 16 |
| [dropbox.file_requests](src/services/file-requests/) | `packages/dropbox/src/services/file-requests` | 9 |
| [dropbox.files](src/services/files/) | `packages/dropbox/src/services/files` | 38 |
| [dropbox.openid](src/services/openid/) | `packages/dropbox/src/services/openid` | 1 |
| [dropbox.paper](src/services/paper/) | `packages/dropbox/src/services/paper` | 1 |
| [dropbox.sharing](src/services/sharing/) | `packages/dropbox/src/services/sharing` | 40 |
| [dropbox.team_log](src/services/team-log/) | `packages/dropbox/src/services/team-log` | 2 |
| [dropbox.team](src/services/team/) | `packages/dropbox/src/services/team` | 89 |
| [dropbox.users](src/services/users/) | `packages/dropbox/src/services/users` | 5 |

## Skipped operations

| Service | Operation | Reason |
| --- | --- | --- |
| account.stable | getPhoto | complex URL or header parameter: com.dropbox.account#AccountAccountPhotoGetArg |
| files.stable | download | complex URL or header parameter: com.dropbox.files#FilesDownloadArg |
| files.stable | downloadZip | complex URL or header parameter: com.dropbox.files#FilesDownloadZipArg |
| files.stable | Export | complex URL or header parameter: com.dropbox.files#FilesExportArg |
| files.stable | getPreview | complex URL or header parameter: com.dropbox.files#FilesPreviewArg |
| files.stable | getThumbnail | complex URL or header parameter: com.dropbox.files#FilesThumbnailArg |
| files.stable | getThumbnailV2 | complex URL or header parameter: com.dropbox.files#FilesThumbnailV2Arg |
| files.stable | paperCreate | complex URL or header parameter: com.dropbox.files#FilesPaperCreateArg |
| files.stable | paperUpdate | complex URL or header parameter: com.dropbox.files#FilesPaperUpdateArg |
| files.stable | upload | complex URL or header parameter: com.dropbox.files#FilesUploadArg |
| files.stable | uploadSessionAppendBatch | complex URL or header parameter: com.dropbox.files#FilesUploadSessionAppendBatchArg |
| files.stable | uploadSessionAppendV2 | complex URL or header parameter: com.dropbox.files#FilesUploadSessionAppendArg |
| files.stable | uploadSessionFinish | complex URL or header parameter: com.dropbox.files#FilesUploadSessionFinishArg |
| files.stable | uploadSessionStart | complex URL or header parameter: com.dropbox.files#FilesUploadSessionStartArg |
| sharing.stable | getSharedLinkFile | complex URL or header parameter: com.dropbox.sharing#SharingApiv2GetSharedLinkMetadataArg |
