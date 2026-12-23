import { Effect, Layer } from "effect";
import * as Http from "effect/http/HttpClient";
import * as Res from "effect/http/HttpClientResponse";
import { serve } from "./bridge.ts";

// The parent starts this child with an empty credential environment.
Object.assign(process.env, {
  AWS_ACCESS_KEY_ID: "fixture",
  AWS_SECRET_ACCESS_KEY: "fixture",
  AWS_REGION: "us-east-1",
  TENCENTCLOUD_SECRET_ID: "fixture",
  TENCENTCLOUD_SECRET_KEY: "fixture",
  TENCENTCLOUD_REGION: "ap-guangzhou",
  CLOUDFLARE_API_TOKEN: "fixture",
  X_BEARER_TOKEN: "fixture",
});
const layer = Layer.succeed(
  Http.HttpClient,
  Http.make((req, url) => {
    const auth = req.headers.authorization ?? "";
    const ok = (body: Response) => Effect.succeed(Res.fromWeb(req, body));
    if (
      url.hostname === "dynamodb.us-east-1.amazonaws.com" &&
      req.method === "POST" &&
      auth.startsWith("AWS4-HMAC-SHA256 ") &&
      req.headers["x-amz-target"] === "DynamoDB_20120810.ListTables" &&
      req.body._tag === "Uint8Array" &&
      new TextDecoder().decode(req.body.body) === '{"Limit":4}'
    )
      return ok(Response.json({ TableNames: ["example"] }));
    if (
      url.hostname === "cvm.tencentcloudapi.com" &&
      req.method === "POST" &&
      auth.startsWith("TC3-HMAC-SHA256 ") &&
      req.headers["x-tc-action"] === "DescribeInstances"
    )
      return ok(Response.json({ Response: { TotalCount: 4, RequestId: "fixture" } }));
    if (
      url.hostname === "api.cloudflare.com" &&
      url.pathname === "/client/v4/accounts" &&
      req.method === "GET" &&
      auth === "Bearer fixture" &&
      url.searchParams.get("per_page") === "2"
    )
      return ok(
        Response.json({ success: true, result: [{ id: "a", name: "example", type: "standard" }] }),
      );
    if (url.hostname === "api.x.com" && req.method === "GET" && auth === "Bearer fixture")
      return ok(
        new Response('{"data":{"event_uuid":"first"}}\r\n{"data":{"event_uuid":"second"}}\r\n', {
          headers: { "content-type": "application/x-ndjson" },
        }),
      );
    return Effect.die("Unexpected HTTP exchange");
  }),
);
await serve(process.env.SDK_SNAPSHOT!, layer);
