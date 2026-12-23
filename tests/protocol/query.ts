// Read the same Smithy Query and EC2 Query vectors Distilled feeds to Vitest.
// The synthetic services go through the production generator, including its
// ordinary unsupported-operation checks, and never use AWS credentials.
import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blood, render, writePackage } from "../../generator/generate.ts";
import { kindOf } from "../../generator/decode.ts";
import { type Model, type Shape, type Member } from "../../generator/model.ts";
import { fetchHttp } from "../../generator/native-http.ts";
import { git, revision } from "../../generator/upstream.ts";
import { repository } from "../../generator/snapshot.ts";

interface Vector {
  id: string;
  protocol: string;
  params?: Record<string, unknown>;
  body?: string;
  method?: string;
  uri?: string;
  code?: number;
  headers?: Record<string, string>;
  requireHeaders?: string[];
  forbidHeaders?: string[];
  tags?: string[];
  appliesTo?: string;
}
interface TestShape extends Shape {
  input?: Member;
  output?: Member;
  operations?: Member[];
  errors?: Member[];
}

function service(all: Record<string, TestShape>, id: string): Model {
  const ns = id.split("#")[0];
  const shapes = Object.fromEntries(
    Object.entries(all).filter(
      ([k]) => k.startsWith(ns + "#") || k.startsWith("aws.protocoltests.shared#"),
    ),
  );
  const operations = shapes[id].operations!.map(({ target }) => {
    const op = shapes[target];
    return {
      id: target,
      name: target.split("#")[1],
      kind: "OperationMethod",
      uri: "/",
      method: "POST",
      input: op.input!.target,
      output: op.output!.target,
      errors: (op.errors ?? []).map((e) => e.target),
    };
  });
  return { provider: "aws", resource: ns.split(".").at(-1)!, tier: "stable", shapes, operations };
}

// Smithy fixtures supply raw text for blobs and Unix seconds for timestamps.
// Convert the test values to the typed SDK's JSON representation.
function value(model: Model, id: string, v: unknown): unknown {
  const shape = model.shapes[id];
  const kind = kindOf(model, id);
  if (kind === "blob") return Buffer.from(String(v)).toString("base64");
  if (kind === "timestamp") return new Date(Number(v) * 1000).toISOString().replace(/\.000Z$/, "Z");
  if (kind === "list" && Array.isArray(v))
    return v.map((x) => value(model, shape.member!.target, x));
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => {
        const member = kind === "map" ? shape.value : shape?.members?.[k];
        ok(member, "Unknown Smithy field " + id + "." + k);
        return [k, value(model, member.target, x)];
      }),
    );
  return v;
}

function build(dir: string, r: ReturnType<typeof render>) {
  writePackage(dir, r);
  const cases = r.operations.flatMap(({ fn, name }) => {
    if (!fn) return [];
    return [
      `            "${name}" => {
                match (try r#${fn}(client, std.json.decode(example.input)?)) {
                    .Ok(output) => { if example.request { return 5 }; std.sys.Stdio.write_out(std.json.encode(output))? },
                    .Err(.Transport(.Unavailable)) => { if !example.request { return 6 } },
                    _ => return 7
                }
            }`,
    ];
  });
  const main = readFileSync(join(import.meta.dir, "query.blood"), "utf8");
  writeFileSync(
    join(dir, "main.blood"),
    main.replace("            // GENERATED CASES", cases.join("\n")),
  );
  fetchHttp(dir, blood);
  const bin = join(dir, "query");
  execFileSync(blood, ["build", "sdk.main", "-o", bin], { cwd: dir, stdio: "inherit" });
  return bin;
}

const pairs = (body: string) =>
  [...new URLSearchParams(body)].sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y));
export function queryExamples(tmp: string) {
  const { shapes } = JSON.parse(
    git(repository, "show", revision + ":packages/aws/test/protocol-tests/model.json"),
  );
  const passed: string[] = [],
    skipped: Record<string, string> = {},
    failed: string[] = [];
  for (const id of ["aws.protocoltests.query#AwsQuery", "aws.protocoltests.ec2#AwsEc2"]) {
    const m = service(shapes, id);
    const r = render([{ model: m }]);
    const bin = build(join(tmp, m.resource), r);
    for (const op of m.operations)
      for (const side of ["Request", "Response"]) {
        const request = side === "Request";
        const ts = m.shapes[op.id].traits?.["smithy.test#http" + side + "Tests"] as
          | Vector[]
          | undefined;
        for (const t of ts ?? []) {
          if (
            !(t.protocol in m.shapes[id].traits!) ||
            t.appliesTo === "server" ||
            t.tags?.includes("defaults")
          )
            continue;
          const key = m.resource + "/" + side + "/" + t.id;
          const reason = r.operations.find((item) => item.name === op.name)?.skipped;
          if (reason) {
            skipped[key] = reason;
            continue;
          }
          if (t.uri && t.uri !== "/") {
            skipped[key] = "custom endpoint path";
            continue;
          }
          if (/"(?:NaN|-?Infinity)"/.test(JSON.stringify(t.params ?? {}))) {
            skipped[key] = "non-finite float";
            continue;
          }
          if (
            request &&
            !t.params &&
            Object.values(m.shapes[op.input]?.members ?? {}).some(
              (member) => member.traits?.["smithy.api#idempotencyToken"],
            )
          ) {
            skipped[key] = "automatic idempotency token";
            continue;
          }
          try {
            const params = value(m, request ? op.input : op.output, t.params ?? {});
            const input = {
              name: op.name,
              request,
              input: JSON.stringify(request ? params : {}),
              status: t.code ?? 200,
              response: request ? "" : (t.body ?? ""),
            };
            const actual = JSON.parse(
              execFileSync(bin, [], {
                env: {},
                input: JSON.stringify(input),
                encoding: "utf8",
                timeout: 30000,
              }),
            );
            if (request) {
              equal(actual.method, t.method);
              equal(actual.path, t.uri);
              for (const [k, v] of Object.entries(t.headers ?? {}))
                equal(actual.headers[k.toLowerCase()], v);
              for (const k of t.requireHeaders ?? [])
                if (k.toLowerCase() !== "content-length") ok(k.toLowerCase() in actual.headers);
              for (const k of t.forbidHeaders ?? []) ok(!(k.toLowerCase() in actual.headers));
              deepStrictEqual(pairs(actual.body), pairs(t.body ?? ""));
            } else deepStrictEqual(actual, params);
            passed.push(key);
          } catch (e) {
            failed.push(key);
            console.error("FAILED", key, e);
          }
        }
      }
  }
  console.log(
    "Smithy Query vectors",
    passed.length,
    "passed,",
    Object.keys(skipped).length,
    "skipped,",
    failed.length,
    "failed",
  );
  if (failed.length) throw Error(failed.join(", "));
  // Never let a newly skipped operation turn an existing test green.
  ok(passed.filter((key) => key.includes("/Request/")).length >= 46, "Query request coverage fell");
  ok(
    passed.filter((key) => key.includes("/Response/")).length >= 41,
    "Query response coverage fell",
  );
  return { passed, skipped };
}
