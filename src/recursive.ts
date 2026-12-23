import type { Model } from "./model.ts";

// Simple recursion can use Box. Intersecting cycles cause Blood 0.0.19's
// ownership checker to repeatedly traverse the same type graph. Compute the
// feedback vertices of those components before rendering any operation. The
// result is independent of which subset of operations the caller requested.
const analysis = new WeakMap<Model, Set<string>>();
export function linksFor(model: Model) {
  const cached = analysis.get(model);
  if (cached) return cached;
  const links = new Set<string>(),
    seen = new Map<string, number>(),
    low = new Map<string, number>();
  const stack: string[] = [],
    stacked = new Set<string>(),
    visiting = new Set<string>(),
    feedback = new Set<string>();
  const walk = (id: string) => {
    const shape = model.shapes[id];
    if (!shape || !["structure", "list", "map", "union"].includes(shape.type)) return;
    const index = seen.size;
    seen.set(id, index);
    low.set(id, index);
    stack.push(id);
    stacked.add(id);
    visiting.add(id);
    const edges = shape.member
      ? [shape.member]
      : shape.value
        ? [shape.value]
        : Object.values(shape.members ?? {});
    for (const { target } of edges) {
      if (!seen.has(target)) {
        walk(target);
        if (low.has(target)) low.set(id, Math.min(low.get(id)!, low.get(target)!));
      } else if (stacked.has(target)) {
        low.set(id, Math.min(low.get(id)!, seen.get(target)!));
        if (visiting.has(target)) {
          let dst = target;
          const aliases = new Set<string>();
          while (!aliases.has(dst)) {
            aliases.add(dst);
            const s = model.shapes[dst];
            if (!s) break;
            if (s.type === "structure" || s.type === "union") {
              feedback.add(dst);
              break;
            }
            const edge = s.member ?? s.value;
            if (!edge) break;
            dst = edge.target;
          }
        }
      }
    }
    visiting.delete(id);
    if (low.get(id) === index) {
      const split = [];
      for (;;) {
        const top = stack.pop()!;
        stacked.delete(top);
        if (feedback.has(top)) split.push(top);
        if (top === id) break;
      }
      if (split.length > 1) for (const vertex of split) links.add(vertex);
    }
  };
  for (const id of Object.keys(model.shapes)) if (!seen.has(id)) walk(id);
  analysis.set(model, links);
  return links;
}

// Every constructor requires the exact concrete type. A wire decode checks
// the complete nested value before retaining its bytes. Expose no raw-input
// constructor. Re-read on demand rather than keeping the expanded tree live.
export function referenceCode(type: string, name: string) {
  return `/// Validated recursive reference to ${type}. Call get() to read the nested value.
pub struct ${name} { priv raw: str }
pub fn ${name}.new(item: ${type}) -> ${name} { ${name} { raw: std.json.encode(item) } }
pub fn ${name}.get(item: ${name}) -> ${type} fails { std.json.Bad } {
    std.json.decode<${type}>(item.raw)?
}
impl std.Json for ${name} {
    fn absent() -> Self fails { std.json.Bad } {
        fail std.json.Bad { at: 0, expected: "${type}", found: .Missing }
    }
    fn to_json(item: Self, mut out: [u8], mut at: u64) {
        std.json.put(mut out, mut at, item.raw)
    }
    fn from_json(bytes: [u8], mut at: u64) -> Self fails { std.json.Bad } {
        std.Json.from_json_at<Self>(bytes, mut at, 0)?
    }
    fn from_json_at(bytes: [u8], mut at: u64, depth: u64) -> Self fails { std.json.Bad } {
        let start = at
        let _ = std.Json.from_json_at<${type}>(bytes, mut at, depth)?
        let raw = std.bytes.to_str(bytes[start..at]) ?? fail std.json.Bad { at, expected: "${type}", found: .Other }
        ${name} { raw: move raw }
    }
}`;
}
