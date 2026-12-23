import { type Model, type Operation, type Shape, Unsupported } from "./model.ts";

type Service = { service: string; name: string; version: "1.0" | "1.1" };
const services = new WeakMap<Model, Service | string>();

function serviceFor(model: Model): Service | string {
  if (model.provider !== "aws") return "AWS JSON requires an AWS service";
  const entries = Object.entries(model.shapes).filter(([, s]) => s.type === "service");
  if (entries.length !== 1) return "ambiguous AWS service";
  const [id, shape] = entries[0];
  const traits = shape.traits ?? {};
  const v10 = "aws.protocols#awsJson1_0" in traits;
  const v11 = "aws.protocols#awsJson1_1" in traits;
  if (v10 === v11) return "AWS protocol other than JSON 1.0 or 1.1";
  if ("smithy.protocols#rpcv2Cbor" in traits) return "AWS RPCv2 CBOR";
  if ("aws.protocols#awsQueryCompatible" in traits) return "AWS Query-compatible JSON";
  const service = (traits["aws.auth#sigv4"] as { name?: string })?.name;
  if (!service || !/^[a-z0-9][a-z0-9-]*$/.test(service) || !supportsSigV4(traits))
    return "AWS signing scheme";
  const name = id.split("#")[1];
  if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return "AWS service shape name";
  return { name, service, version: v10 ? "1.0" : "1.1" };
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

// The operation's HTTP traits describe other bindings. AWS JSON always POSTs
// to / and uses the actual service shape name, independent of its signing name.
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
