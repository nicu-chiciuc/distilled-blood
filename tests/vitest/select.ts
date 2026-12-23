import operations from "./operations.json";
const names = new Set(Object.values(operations).map((op) => op.name));
import { parseSync, Visitor } from "oxc-parser";

// The native client currently supports API tokens at the default endpoint and
// typed decoding. Keep unsupported behavior visible when reviewing a new pin.
const unsupported = new Set([
  "strict mode fails a mismatched payload with CloudflareParseError",
  "strict mode passes a matching payload",
  "additionalProperties passes a payload key the schema does not model",
  "strict ignores the envelope's own keys",
  "a global API key sends X-Auth-Key and X-Auth-Email instead",
  "OAuth credentials send the access token as Bearer",
  "a custom apiBaseUrl replaces the default host",
  "lenient mode returns a mismatched payload as read",
  "a non-JSON 2xx body: lenient returns the text, strict fails",
  "strict fails a payload key the schema does not model, at its key",
]);

// Select by the calls inside each original Vitest callback. globalCase is the
// pinned suite's local helper for getNamespace. Vitest handles parameterization.
export function protocolTests(source: string) {
  const parsed = parseSync("protocol.test.ts", source);
  if (parsed.errors.length) throw Error(parsed.errors[0].message);
  const lines = new Set<number>();
  let current: { line: number; end: number } | undefined;
  new Visitor({
    CallExpression(node) {
      if (node.callee.type !== "Identifier") return;
      const name = node.callee.name;
      if (name === "test" || name === "it") {
        const title = node.arguments[0];
        const excluded =
          title?.type === "Literal" &&
          typeof title.value === "string" &&
          unsupported.has(title.value);
        current = excluded
          ? undefined
          : { line: source.slice(0, node.start).split("\n").length, end: node.end };
      } else if (
        current &&
        node.start < current.end &&
        (names.has(name) || (name === "globalCase" && names.has("getNamespace")))
      ) {
        lines.add(current.line);
      }
    },
  }).visit(parsed.program);
  if (!lines.size) throw Error("No supported Cloudflare protocol tests found");
  return [...lines];
}
