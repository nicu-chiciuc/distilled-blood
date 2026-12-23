import { test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, writePackage, blood, load } from "../generator/generate.ts";
import { cache } from "../generator/upstream.ts";
import { fixtures } from "./blood.ts";

test.skipIf(!process.env.DISTILLED_REAL_MODELS || !existsSync(blood))(
  "generated clients bind origins, continuations, Rest.li and alternative patch bodies",
  () => {
    const dir = mkdtempSync(join(cache, "binding-test-"));
    try {
      const modules = [
        ["azure", "iotcentral-data", "ListApiTokens"],
        ["azure", "ai-face", "GetFaceListOperationFaceLists"],
        ["aws", "apiportal", "listManagedApiEvents"],
        ["aws", "backup", "disassociateBackupVaultMpaApprovalTeam"],
        ["azure", "network", "PublicIPAddressesReserveCloudServicePublicIpAddress"],
        ["elasticsearch", "elasticsearch", "count1"],
        ["opensearch", "opensearch", "bulk"],
        ["aws", "cognito-identity", "getId"],
        ["aws", "codecatalyst", "createAccessToken"],
        ["aws", "glacier", "listVaults"],
        ["azure", "cosmos-tables", "DeleteTable"],
        ["github", "actions", "getArtifact"],
        ["google", "drive_v3", "createFiles"],
        ["unifi", "network", "getInfo"],
        ["linkedin", "linkedin", "batchGetPosts", "findPostsByAuthor", "getPost"],
        ["kubernetes", "core", "patchCoreV1NamespacedPod"],
      ].map(([p, k, ...pick]) => ({ model: load(p, k + ".stable"), pick }));
      writePackage(dir, render(modules));
      writeFileSync(
        join(dir, "wire_test.blood"),
        String.raw`namespace sdk

layer Inspect(move url: str, move target: str, move auth: str, move key: str): Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        validate_wire(client, method, path, !data.is_empty())?
        assert client.base_url == url
        assert method == "GET"
        assert target == path
        assert client.authorization == auth
        let headers = Response { status: 200, body: "", headers: client.headers.clone() }
        if !key.is_empty() { assert response_header(headers, "x-api-key") == .Some(key.clone()) }
        if url == "https://api.linkedin.com" {
            assert response_header(headers, "LinkedIn-Version") == .Some("202611")
            assert response_header(headers, "X-Restli-Protocol-Version") == .Some("2.0.0")
            assert response_header(headers, "X-RestLi-Method") == .Some("BATCH_GET")
        }
        fail .Unavailable
    }
}

test "GitHub artifact IDs and byte counts survive both directions" {
    let input = GetArtifactRequest { owner: "a", repo: "b", artifact_id: 4294967297 }
    let req = prepare_get_artifact(input)?
    assert req.path == "/repos/a/b/actions/artifacts/4294967297"
    provide { Fixture(200, r#"{"id":4294967297,"node_id":"n","name":"artifact","size_in_bytes":2147483648,"url":"u","archive_download_url":"a","expired":false,"created_at":null,"expires_at":null,"updated_at":null}"#) } {
        let item = get_artifact(.{ base_url: "https://api.github.com" }, input)?
        assert item.id == input.artifact_id
        assert item.size_in_bytes == 2147483648
    }
}

test "Azure DNS components and continuations keep credentials on the selected endpoint" {
    let client = AzureIotcentralDataClient { subdomain: "test", authorization: "Bearer token" }
    provide { Inspect("https://test.azureiotcentral.com/api", "/apiTokens?api-version=2022-07-31", "Bearer token", "") } {
        assert (try list_api_tokens(client, .{})) is .Err(.Transport(.Unavailable))
        assert (try list_api_tokens(client, .{ next_link: .Some("https://evil.test/api/apiTokens") })) is .Err(.Transport(.InvalidRequest))
        for bad in ["evil.test", "test/other", "test:443", "test?x=", "test@", ""] {
            assert (try list_api_tokens(.{ subdomain: bad.clone() }, .{})) is .Err(.Transport(.InvalidRequest))
        }
    }
    let face = resolve_AzureAiFaceClient(.{ endpoint: "https://face.example/" })?
    assert face.base_url == "https://face.example/face/v1.2"
    for bad in ["https://test@evil.example", "http://external.test", "https://x.test/#fragment", "https://x.test/a/../b"] {
        assert (try resolve_AzureAiFaceClient(.{ endpoint: bad.clone() })) is .Err(.InvalidRequest)
    }
}

test "UniFi connector and local console use different paths with the same API key" {
    provide { Inspect("https://api.ui.com/v1/connector/consoles/abc:123/proxy/network/integration", "/v1/info", "", "secret") } {
        assert (try get_info(.{console: .Remote("abc:123"), api_key: "secret"}, .{})) is .Err(.Transport(.Unavailable))
        assert (try get_info(.{console: .Remote("../x"), api_key: "secret"}, .{})) is .Err(.Transport(.InvalidRequest))
    }
    provide { Inspect("https://console.example/proxy/network/integration", "/v1/info", "", "secret") } {
        assert (try get_info(.{console: .Local("https://console.example/"), api_key: "secret"}, .{})) is .Err(.Transport(.Unavailable))
    }
}

test "Rest.li escapes scalars and preserves the list and record grammar" {
    let client = LinkedInClient { api_version: "202611", authorization: "Bearer token" }
    let ids = std.json.Value.parse(r#"["urn:li:post:(a,b)",{"key":"a/b","ids":[1,2],"skip":null}]"#)?
    provide { Inspect("https://api.linkedin.com", "/rest/posts?ids=List(urn%3Ali%3Apost%3A%28a%2Cb%29,(key:a%2Fb,ids:List(1,2)))", "Bearer token", "") } {
        assert (try batch_get_posts(client, .{ ids: .Some(ids) })) is .Err(.Transport(.Unavailable))
    }
    assert prepare_find_posts_by_author(.{ author: .Some("urn:li:org:1") })?.path == "/rest/posts?q=author&author=urn%3Ali%3Aorg%3A1"
    assert prepare_get_post(.{ post_id: "a:(b,c)" })?.path == "/rest/posts/a%3A%28b%2Cc%29"
}

layer CheckHeaders: Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        validate_wire(client, method, path, !data.is_empty())?
        let headers = Response { status: 200, body: "", headers: client.headers.clone() }
        if path == "/" {
            assert client.authorization.is_empty()
            assert response_header(headers, "X-Amz-Target") == .Some("AWSCognitoIdentityService.GetId")
            assert response_header(headers, "X-Amz-Date") is .None
        } else if path == "/v1/accessTokens" {
            assert client.authorization == "Bearer token"
            assert response_header(headers, "X-Amz-Date") is .None
        } else if path == "/-/vaults" {
            assert client.authorization.starts_with("AWS4-HMAC-SHA256 ")
            assert response_header(headers, "X-Amz-Glacier-Version") == .Some("2012-06-01")
        } else {
            assert path == "/Tables('table')"
            assert response_header(headers, "x-ms-date") == .Some("Thu, 01 Jan 1970 00:00:00 GMT")
            assert response_header(headers, "x-ms-version") == .Some("2019-02-02")
        }
        fail .Unavailable
    }
}

test "public, bearer and signed AWS operations keep different authentication contracts" {
    provide { CheckHeaders, std.sys.Clock.Fixed } {
        assert (try get_id(.{ host: "cognito-identity.us-east-1.amazonaws.com" }, .{ identity_pool_id: "pool" })) is .Err(.Transport(.Unavailable))
        assert (try create_access_token(.{ host: "codecatalyst.global.api.aws", token: "token" }, .{ name: "fixture" })) is .Err(.Transport(.Unavailable))
        assert (try create_access_token(.{ host: "codecatalyst.global.api.aws", token: "" }, .{ name: "fixture" })) is .Err(.Transport(.InvalidRequest))
        let aws = AwsClient { host: "glacier.us-east-1.amazonaws.com", signing_region: "us-east-1", access_key_id: "AKID", secret_access_key: "secret" }
        assert (try list_vaults(aws, .{})) is .Err(.Transport(.Unavailable))
        assert (try delete_table(.{ url: "https://tables.example" }, .{ table: "table" })) is .Err(.Transport(.Unavailable))
    }
}

test "Drive media preserves bytes, metadata and the versioned route" {
    let media = prepare_create_files(.{ fields: .Some("id"), media: .Some([255,0,1]) })?
    assert media.path == "/upload/drive/v3/files?fields=id&alt=json&uploadType=media"
    assert media.headers[0].value == "application/octet-stream"
    assert media.body == [255,0,1]
    let metadata = prepare_create_files(.{ body: .Some(.{ name: .Some("file.txt") }) })?
    assert metadata.path == "/drive/v3/files?alt=json"
    assert std.text.from_utf8_lossy(metadata.body) == r#"{"name":"file.txt"}"#
    let req = prepare_create_files(.{ media: .Some([65,66]), media_content_type: .Some("text/plain"), body: .Some(.{ name: .Some("file.txt") }) })?
    assert req.path == "/upload/drive/v3/files?alt=json&uploadType=multipart"
    let boundary = req.headers[0].value.strip_prefix("multipart/related; boundary=")?
    assert std.text.from_utf8_lossy(req.body) == "--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{\"name\":\"file.txt\"}\r\n--$boundary\r\nContent-Type: text/plain\r\n\r\nAB\r\n--$boundary--"
    assert (try prepare_create_files(.{ media: .Some([65]), media_content_type: .Some("text/plain\r\nBad: value") })) is .Err(.InvalidRequest)
}

test "preserve fixed AWS query flags and encode timestamp parameters as RFC 3339" {
    let removal = prepare_disassociate_backup_vault_mpa_approval_team(.{ backup_vault_name: "my vault" })?
    assert removal.path == "/backup-vaults/my%20vault/mpaApprovalTeam?delete="
    let start = JsonDateTime { value: std.time.parse_rfc3339("2026-02-01T10:30:00Z")? }
    let events = prepare_list_managed_api_events(.{ managed_api_id: "api", started_after: .Some(start) })?
    assert events.path == "/managedapis/api/events?startedAfter=2026-02-01T10%3A30%3A00Z"
}

test "preserve string booleans, omitted GET bodies, populated GET bodies and pre-encoded NDJSON" {
    let reserve = prepare_public_ip_addresses_reserve_cloud_service_public_ip_address(.{
        subscription_id: "s", resource_group_name: "g", public_ip_address_name: "ip", is_rollback: false
    })?
    assert reserve.body == r#"{"isRollback":"false"}"#
    assert prepare_count1(.{})?.body == ""
    let filtered = prepare_count1(.{ query: .Some(.{ match_all: .Some(.{}) }) })?
    assert filtered.body == r#"{"query":{"match_all":{}}}"#
    let text = "{\"index\":{}}\n{\"id\":42}\n"
    let batch = prepare_bulk(.{ body: text.clone() })?
    assert batch.body == text
    assert batch.headers[0].value == "application/x-ndjson"
}

test "Kubernetes sends one media type and exactly one patch representation" {
    let req = prepare_patch_core_v1_namespaced_pod(.{ r#namespace: "ns", name: "pod", content_type: .ApplicationMergePatchJson, kind: .Some("Pod") })?
    assert req.body == r#"{"kind":"Pod"}"#
    assert req.headers.len() == 1
    assert req.headers[0].value == "application/merge-patch+json"
    let ops = std.json.Value.parse(r#"[{"op":"remove","path":"/a"}]"#)?
    let json = prepare_patch_core_v1_namespaced_pod(.{ r#namespace: "ns", name: "pod", content_type: .ApplicationJsonPatchJson, patch: .Some(ops.clone()) })?
    assert json.body == std.json.encode(ops)
    assert (try prepare_patch_core_v1_namespaced_pod(.{ r#namespace: "ns", name: "pod", content_type: .ApplicationJsonPatchJson, patch: .Some(ops), kind: .Some("Pod") })) is .Err(.InvalidRequest)
}
`,
      );
      fixtures(blood, dir, 9);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
