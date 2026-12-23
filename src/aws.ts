import { type Model, type Operation, type Shape, quote, Unsupported } from "./model.ts";

type Service = {
  service: string;
  name: string;
  version: "1.0" | "1.1" | "rest" | "xml" | "query" | "ec2" | "cbor";
  apiVersion?: string;
  compatible?: boolean;
  sigV2?: boolean;
  bearer?: boolean;
  glacierVersion?: string;
};
const services = new WeakMap<Model, Service | string>();

function serviceFor(model: Model): Service | string {
  if (model.provider !== "aws") return "AWS protocol requires an AWS service";
  const entries = Object.entries(model.shapes).filter(([, s]) => s.type === "service");
  if (entries.length !== 1) return "ambiguous AWS service";
  const [id, shape] = entries[0];
  const traits = shape.traits ?? {};
  const v10 = "aws.protocols#awsJson1_0" in traits;
  const v11 = "aws.protocols#awsJson1_1" in traits;
  const xml = "aws.protocols#restXml" in traits;
  const rest = "aws.protocols#restJson1" in traits;
  // Distilled selects an advertised JSON protocol ahead of RPCv2 CBOR
  // and the legacy Query binding. Never infer JSON from CBOR alone.
  const compatible = "aws.protocols#awsQueryCompatible" in traits;
  const query = "aws.protocols#awsQuery" in traits && !(compatible && (v10 || v11));
  const ec2 = "aws.protocols#ec2Query" in traits;
  const cbor = "smithy.protocols#rpcv2Cbor" in traits && !v10 && !v11 && !rest;
  if ([v10, v11, rest, xml, query, ec2, cbor].filter(Boolean).length !== 1)
    return "unsupported AWS protocol";
  const sigV2 =
    query &&
    !("aws.auth#sigv4" in traits) &&
    (traits["aws.auth#sigv2"] as { name?: string })?.name === "sdb";
  const service = sigV2 ? "sdb" : (traits["aws.auth#sigv4"] as { name?: string })?.name;
  const bearer =
    rest &&
    !service &&
    "smithy.api#httpBearerAuth" in traits &&
    !("smithy.api#optionalAuth" in traits) &&
    (traits["smithy.api#auth"] === undefined ||
      (Array.isArray(traits["smithy.api#auth"]) &&
        traits["smithy.api#auth"].length === 1 &&
        traits["smithy.api#auth"][0] === "smithy.api#httpBearerAuth"));
  if (bearer) return { name: id.split("#")[1], service: "", version: "rest", bearer: true };
  if (!service || !/^[a-z0-9][a-z0-9-]*$/.test(service) || !supportsSigV4(traits))
    return "AWS signing scheme";
  if (xml && (service === "s3" || service === "s3express")) return "AWS S3 endpoint and signing";
  if (xml && (traits["aws.protocols#restXml"] as { noErrorWrapping?: boolean })?.noErrorWrapping)
    return "AWS unwrapped XML errors";
  if (rest && ["s3", "iotdevicegateway"].includes(service))
    return "AWS service-specific REST bindings";
  if (service === "glacier" && !/^\d{4}-\d{2}-\d{2}$/.test(shape.version ?? ""))
    return "AWS Glacier service version";
  const name = id.split("#")[1];
  if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return "AWS service shape name";
  if (query || ec2) {
    if (!shape.version || !/^\d{4}-\d{2}-\d{2}$/.test(shape.version))
      return "AWS Query service version";
    return {
      name,
      service,
      version: ec2 ? "ec2" : "query",
      apiVersion: shape.version,
      ...(sigV2 ? { sigV2: true } : {}),
    };
  }
  return {
    name,
    service,
    ...(service === "glacier" ? { glacierVersion: shape.version } : {}),
    ...(compatible ? { compatible: true } : {}),
    version: xml ? "xml" : cbor ? "cbor" : rest ? "rest" : v10 ? "1.0" : "1.1",
  };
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
export function awsProtocol(model: Model, op: Operation) {
  let info = services.get(model);
  if (!info) {
    info = serviceFor(model);
    services.set(model, info);
  }
  if (typeof info === "string") throw new Unsupported(info);
  const traits = model.shapes[op.id]?.traits ?? {};
  const auth = traits["smithy.api#auth"];
  const unsigned =
    ["rest", "1.0", "1.1", "query"].includes(info.version) &&
    Array.isArray(auth) &&
    auth.length === 0;
  if (!unsigned && !supportsSigV4(traits)) throw new Unsupported("AWS operation auth override");
  const compression = traits["smithy.api#requestCompression"] as
    | { encodings?: string[] }
    | undefined;
  if (
    compression !== undefined &&
    (!["1.0", "1.1"].includes(info.version) ||
      !Array.isArray(compression?.encodings) ||
      !compression.encodings.includes("gzip"))
  )
    throw new Unsupported("AWS compression");
  const endpoint = traits["smithy.api#endpoint"] as { hostPrefix?: string } | undefined;
  const hostPrefix = endpoint?.hostPrefix;
  if (
    endpoint !== undefined &&
    (info.apiVersion ||
      info.version === "cbor" ||
      typeof hostPrefix !== "string" ||
      !/^(?:[a-z0-9][a-z0-9-]*\.)*[a-z0-9][a-z0-9-]*[.-]$/.test(hostPrefix))
  )
    throw new Unsupported("AWS endpoint prefix");
  if ((unsigned || info.bearer) && (compression || hostPrefix || info.compatible))
    throw new Unsupported("AWS unsigned customization");
  if (info.glacierVersion && ["UploadArchive", "UploadMultipartPart"].includes(op.id.split("#")[1]))
    throw new Unsupported("Glacier tree checksum");
  const discovery = traits["aws.api#clientDiscoveredEndpoint"] as { required?: boolean };
  if (discovery?.required) throw new Unsupported("AWS endpoint discovery");
  const name = op.id.split("#")[1];
  if (model.shapes[op.id]?.type !== "operation" || !name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    throw new Unsupported("AWS operation shape name");
  if (info.version === "rest" || info.version === "xml") {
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
  const { name: prefix, ...protocol } = info;
  return {
    ...protocol,
    target: prefix + "." + name,
    ...(unsigned ? { unsigned: true } : {}),
    ...(hostPrefix ? { hostPrefix } : {}),
    ...(compression ? { gzip: true } : {}),
  };
}

export function usesXml(model: Model) {
  if (model.provider !== "aws") return false;
  const info = services.get(model) ?? serviceFor(model);
  return (
    typeof info !== "string" &&
    (info.version === "ec2" || info.version === "query" || info.version === "xml")
  );
}

export function awsCall(
  aws: ReturnType<typeof awsProtocol>,
  op: Operation,
  binary: boolean,
  rawBytes: boolean,
  rawText: boolean,
) {
  const client = aws.hostPrefix ? `aws_prefixed(client, ${quote(aws.hostPrefix)})` : "client";
  if (aws.bearer || (aws.unsigned && aws.version !== "query")) {
    if (binary || rawBytes || rawText) throw new Unsupported("AWS unsigned raw payload");
    if (aws.version === "rest")
      return `aws_public_rest(client.host, ${aws.bearer ? ".Some(client.token.clone())" : ".None"}, ${quote(op.method)}, req)`;
    return `aws_public_rpc(client, ${quote(aws.target)}, ${quote(aws.version)}, std.json.encode(input))`;
  }
  const service = quote(aws.service);
  switch (aws.version) {
    case "cbor": {
      const path = "/service/" + aws.target.replace(".", "/operation/");
      return `aws_cbor_send(client, ${service}, ${quote(path)}, data)`;
    }
    case "query":
    case "ec2":
      if (aws.unsigned) return "aws_unsigned_query_send(client, form)";
      if (aws.sigV2) return "aws_query_v2_send(client, form)";
      return `aws_query_send(client, ${service}, form)`;
    case "xml":
      if (rawBytes || rawText) throw new Unsupported("AWS XML raw request");
      return `aws_xml_${binary ? "download" : "send"}(${client}, ${service}, ${quote(op.method)}, req)`;
    case "rest":
      if (binary || rawBytes || rawText) {
        const data = rawBytes ? "req.body" : "std.bytes.of_str(req.body)";
        return `aws_rest_${binary ? "download" : "upload"}(${client}, ${service}, ${quote(op.method)}, req.path, ${data}, req.headers, ${!rawBytes && !rawText})`;
      }
      return `aws_rest_send(${client}, ${service}, ${quote(op.method)}, req)`;
    default: {
      const args = [aws.service, aws.target, aws.version].map(quote).join(", ");
      if (aws.compatible || aws.gzip)
        return `aws_rpc_send(${client}, ${!!aws.compatible}, ${!!aws.gzip}, ${args}, std.json.encode(input))`;
      return `aws_json_send(${client}, ${args}, std.json.encode(input))`;
    }
  }
}
