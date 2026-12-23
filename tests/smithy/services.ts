// Generate temporary Blood clients from the same post-codegen service models
// and declarations that Distilled's Smithy conformance runner just produced.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { render } from "../../generator/emit.ts";
import { type Shape, type Model, type Operation } from "../../generator/model.ts";

type Case = { id: string; params?: Record<string, unknown>; host?: string; resolvedHost?: string };
interface Definition extends Shape {
  __input: string;
  __output: string;
  errors?: { target: string }[];
}
export const services = ["JsonRpc10", "JsonProtocol"];

export function generate(dir: string, reference: Set<string>) {
  const allowed = new Set<string>();
  const routes: string[] = [];
  const packages: string[] = [];
  const reasons = new Map<string, number>();
  for (const service of services) {
    const { shapes }: { shapes: Record<string, Definition> } = JSON.parse(
      readFileSync(join(dir, service + ".json"), "utf8"),
    );
    const source = readFileSync(
      join(dir, "packages/aws/test/protocol-tests/.generated", service + ".ts"),
      "utf8",
    );
    const namespace = "fixtures." + service.toLowerCase();
    const model: Model = {
      provider: "aws",
      resource: service,
      tier: "stable",
      shapes,
      operations: [],
    };
    // Each error is exercised on the first operation declaring it, just as in the upstream suite.
    const seenErrors = new Set<string>();
    for (const [id, def] of Object.entries(shapes)) {
      if (def.type !== "operation") continue;
      const name = id.split("#")[1].replace(/^./, (c) => c.toLowerCase());
      const op: Operation = {
        name,
        id,
        method: "POST",
        uri: "/",
        input: def.__input,
        output: def.__output,
        errors: def.errors?.map((e) => e.target) ?? [],
        kind: "OperationMethod",
      };
      const traits = def.traits ?? {};
      const cases: [string, Case][] = [];
      function add(kind: string, tests: unknown) {
        for (const c of (tests ?? []) as Case[]) {
          const title = service + " " + c.id + " (" + kind + ")";
          if (reference.has(title)) cases.push([title, c]);
        }
      }
      add("request", traits["smithy.test#httpRequestTests"]);
      add("response", traits["smithy.test#httpResponseTests"]);
      for (const error of op.errors) {
        if (!seenErrors.has(error))
          add("error", shapes[error].traits?.["smithy.test#httpResponseTests"]);
        seenErrors.add(error);
      }
      if (!cases.length) continue;
      // Remove fixture annotations. All actual protocol traits go through normal validation.
      def.traits = Object.fromEntries(
        Object.entries(traits).filter(
          ([k]) =>
            !k.startsWith("smithy.test#") &&
            k !== "smithy.api#tags" &&
            k !== "smithy.api#idempotent",
        ),
      );
      model.operations.push(op);
      let used = false;
      for (const [title, c] of cases) {
        let reason = traits["smithy.api#requestCompression"] ? "request compression" : undefined;
        if (c.host?.includes("/") || c.resolvedHost) reason = "endpoint with a base path";
        if (
          Object.values(c.params ?? {}).some(
            (v) => typeof v === "string" && ["NaN", "Infinity", "-Infinity"].includes(v),
          )
        )
          reason = "non-finite numbers";
        if (
          title.endsWith("(error)") &&
          Object.keys(c.params ?? {}).some((k) => k !== "Message" && k !== "message")
        )
          reason = "structured error members";
        if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
        else {
          allowed.add(title);
          used = true;
        }
      }
      if (!used) model.operations.pop();
    }
    const client = render(
      model,
      source,
      model.operations.map((o) => o.name),
      namespace,
    );
    const folder = join(dir, "sdk", namespace);
    mkdirSync(folder);
    writeFileSync(join(folder, "api.blood"), client.source);
    packages.push(namespace);
    for (const p of client.plans) {
      if (p.kind !== "aws-json") throw Error("unexpected protocol");
      const input = client.shapes.resolve(model, p.op.input);
      const catches = p.errors
        .map(
          (e) =>
            `                ${namespace}.${p.prefix}Error.${e}(detail) => { failure("${e}", detail)? },`,
        )
        .join("\n");
      routes.push(`        "${p.target}" => {
            let request = std.json.decode<${namespace}.${input}>(payload) ?? return 2
            try {
                let response = ${namespace}.${p.fn}(request)?
                std.sys.Stdio.write_out("RESULT \${std.json.encode(response)}\\n")?
            } catch {
${catches}
                aws.Decode {} => { std.sys.Stdio.write_out("DECODE\\n")? },
                _ => return 4,
            }
        },`);
    }
  }
  const skipped = [...reasons.values()].reduce((a, b) => a + b, 0);
  if (allowed.size + skipped !== reference.size) throw Error("Unaccounted-for upstream cases");
  console.log(
    "Selected",
    allowed.size,
    "of",
    reference.size,
    "AWS JSON cases. Exclusions:",
    Object.fromEntries(reasons),
  );
  writeFileSync(
    join(dir, "sdk/smithy/dispatch.blood"),
    `namespace smithy

fn dispatch(target: str, payload: str) -> u8 needs { aws.Runtime, std.sys.Stdio } fails { std.sys.IoError } {
    match target {
${routes.join("\n")}
        _ => return 2,
    }
    0
}
`,
  );
  return { allowed, packages };
}
