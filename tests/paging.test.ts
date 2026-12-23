import { test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, writePackage, blood } from "../generator/generate.ts";
import { cache } from "../generator/upstream.ts";
import { fixtures } from "./blood.ts";
import type { Model } from "../generator/model.ts";

test.skipIf(!existsSync(blood))(
  "a continuation stays inside the configured endpoint, preserves an explicit version and ignores other arguments",
  () => {
    const m: Model = {
      provider: "azure",
      tier: "stable",
      resource: "tests",
      shapes: {
        Read: { type: "operation", traits: { "smithy.api#http": { apiVersion: "v1" } } },
        In: {
          type: "structure",
          members: {
            nextLink: { target: "smithy.api#String" },
            label: { target: "smithy.api#String", traits: { "smithy.api#httpQuery": "label" } },
          },
        },
        Out: {
          type: "structure",
          members: { ok: { target: "smithy.api#Boolean", traits: { "smithy.api#required": {} } } },
        },
      },
      operations: [
        {
          id: "Read",
          name: "listThings",
          input: "In",
          output: "Out",
          uri: "/things",
          method: "GET",
          kind: "PaginatedOperationMethod",
          pagination: { inputToken: "nextLink" },
          errors: [],
        },
      ],
    };
    mkdirSync(cache, { recursive: true });
    const dir = mkdtempSync(join(cache, "page-test-"));
    try {
      writePackage(dir, render([{ model: m, pick: ["listThings"] }]));
      writeFileSync(
        join(dir, "page_test.blood"),
        String.raw`namespace sdk

layer VerifyPage(move target: str): Transport {
    fn exchange(client: Client, method: str, path: str, data: Vec<u8>) -> WireResponse fails { TransportError } {
        let body = std.text.from_utf8_lossy(data)
        validate_request(client, method, path, body)?
        if method != "GET" || !body.is_empty() || path != target { fail .InvalidRequest }
        WireResponse { status: 200, body: std.bytes.of_str(r#"{"ok":true}"#) }
    }
}

test "nextLink keeps the configured origin" {
    let client = Client { base_url: "https://api.example/v1/" }
    provide { VerifyPage("/things?api-version=v1&label=first") } {
        assert list_things(client, .{ label: .Some("first") })?.ok
    }
    provide { VerifyPage("/things?cursor=2&api-version=v1") } {
        assert list_things(client, .{ label: .Some("ignored"), next_link: .Some("https://api.example/v1/things?cursor=2") })?.ok
    }
    provide { VerifyPage("/things?api-version=v2") } {
        assert list_things(client, .{ next_link: .Some("https://api.example/v1/things?api-version=v2") })?.ok
    }
    provide { Fixture(200, r#"{"ok":true}"#) } {
        for bad in ["https://api.example.evil/v1/things", "https://api.example/v1evil/things", "https://api.example/v1/%2E./other", "https://api.example/v1//other"] {
            assert (try list_things(client, .{ next_link: .Some(bad.clone()) })) is .Err(.Transport(.InvalidRequest))
        }
    }
}
`,
      );
      fixtures(blood, dir, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  60000,
);
