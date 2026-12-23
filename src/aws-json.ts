import { type Model, type Operation, type Shape, Unsupported } from "./model.ts";

type Service = { service: string; name: string; version: "1.0" | "1.1" | "rest" };
const services = new WeakMap<Model, Service | string>();

function serviceFor(model: Model): Service | string {
  if (model.provider !== "aws") return "AWS JSON requires an AWS service";
  const entries = Object.entries(model.shapes).filter(([, s]) => s.type === "service");
  if (entries.length !== 1) return "ambiguous AWS service";
  const [id, shape] = entries[0];
  const traits = shape.traits ?? {};
  const v10 = "aws.protocols#awsJson1_0" in traits;
  const v11 = "aws.protocols#awsJson1_1" in traits;
  const rest = "aws.protocols#restJson1" in traits;
  if ([v10, v11, rest].filter(Boolean).length !== 1)
    return "AWS protocol other than JSON or REST-JSON";
  if ("smithy.protocols#rpcv2Cbor" in traits) return "AWS RPCv2 CBOR";
  if ("aws.protocols#awsQueryCompatible" in traits) return "AWS Query-compatible JSON";
  const service = (traits["aws.auth#sigv4"] as { name?: string })?.name;
  if (!service || !/^[a-z0-9][a-z0-9-]*$/.test(service) || !supportsSigV4(traits))
    return "AWS signing scheme";
  if (rest && ["s3", "glacier", "apigateway", "iotdevicegateway"].includes(service))
    return "AWS service-specific REST bindings";
  const name = id.split("#")[1];
  if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return "AWS service shape name";
  return { name, service, version: rest ? "rest" : v10 ? "1.0" : "1.1" };
}

function supportsSigV4(traits: Record<string, unknown>): boolean {
  const auth = traits["smithy.api#auth"];
  return (
    !("smithy.api#optionalAuth" in traits) &&
    (auth === undefined || (Array.isArray(auth) && auth.includes("aws.auth#sigv4")))
  );
}

function checkWireTraits(shape: Pick<Shape, "traits">) {
  const traits = shape.traits ?? {};
  if ("smithy.api#streaming" in traits) throw new Unsupported("AWS event or byte stream");
  const format = traits["smithy.api#timestampFormat"];
  if (format !== undefined && format !== "epoch-seconds" && format !== "date-time")
    throw new Unsupported("AWS unsupported timestamp format");
  return format;
}

// AWS JSON dispatches by the actual service shape name at POST /.
// REST-JSON binds its verb, path and query from the operation's HTTP traits.
export function awsJson(model: Model, op: Operation) {
  let info = services.get(model);
  if (!info) {
    info = serviceFor(model);
    services.set(model, info);
  }
  if (typeof info === "string") throw new Unsupported(info);
  const traits = model.shapes[op.id]?.traits ?? {};
  if (!supportsSigV4(traits)) throw new Unsupported("AWS operation auth override");
  if ("smithy.api#requestCompression" in traits) throw new Unsupported("AWS compression");
  if ("smithy.api#endpoint" in traits) throw new Unsupported("AWS endpoint prefix");
  const discovery = traits["aws.api#clientDiscoveredEndpoint"] as { required?: boolean };
  if (discovery?.required) throw new Unsupported("AWS endpoint discovery");
  const name = op.id.split("#")[1];
  if (model.shapes[op.id]?.type !== "operation" || !name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    throw new Unsupported("AWS operation shape name");
  if (info.version === "rest") {
    const route = traits["smithy.api#http"] as { method?: string; uri?: string } | undefined;
    if (!route || route.method !== op.method || route.uri !== op.uri)
      throw new Unsupported("AWS REST-JSON missing or conflicting route");
    if (
      [
        "aws.protocols#httpChecksum",
        "smithy.api#httpChecksumRequired",
        "aws.auth#unsignedPayload",
      ].some((t) => t in traits)
    )
      throw new Unsupported("AWS REST-JSON checksum or payload override");
    for (const id of [op.input, op.output]) {
      for (const m of Object.values(model.shapes[id]?.members ?? {})) {
        const t = m.traits ?? {};
        // Whole payloads can be raw bytes, plain text or a JSON value.
        // Keep these off the JSON document path until their codec is known.
        if ("smithy.api#httpPayload" in t) throw new Unsupported("AWS REST-JSON explicit payload");
        if (id !== op.input) continue;
        const header = t["smithy.api#httpHeader"];
        if (
          typeof header === "string" &&
          /^(?:authorization|content-type|content-length|host|x-amz-(?:security-token|content-sha256|date))$/i.test(
            header,
          )
        )
          throw new Unsupported("AWS REST-JSON reserved header");
        if (typeof header === "string" && model.shapes[m.target]?.traits?.["smithy.api#mediaType"])
          throw new Unsupported("AWS REST-JSON encoded header");
      }
    }
  }
  const seen = new Set<string>();
  function visit(id: string) {
    const shape = model.shapes[id];
    if (!shape || seen.has(id)) return;
    seen.add(id);
    checkWireTraits(shape);
    for (const member of [shape.member, shape.value, ...Object.values(shape.members ?? {})]) {
      if (!member) continue;
      const format = checkWireTraits(member);
      if (format !== undefined) {
        const target = model.shapes[member.target];
        if (member.target !== "smithy.api#Timestamp" && target?.type !== "timestamp")
          throw new Unsupported("AWS timestamp trait on non-timestamp");
        // Collection and union codecs resolve their target directly. Don't
        // silently ignore a member that changes that target's wire format.
        const inherited = target?.traits?.["smithy.api#timestampFormat"] ?? "epoch-seconds";
        if (format !== inherited && !(shape.type === "structure" && format === "date-time"))
          throw new Unsupported("AWS unsupported timestamp member override");
      }
      visit(member.target);
    }
  }
  visit(op.input);
  visit(op.output);
  return { service: info.service, target: info.name + "." + name, version: info.version };
}
