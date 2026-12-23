import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { cache, git } from "./upstream.ts";
import { type Model } from "./model.ts";

const pin = "2d107f137191b2c89b36998034017627a48fbf34";
const root = resolve(import.meta.dir, "../packages/core/modal");
const tools = join(cache, "bproto", pin);
const wellKnown = {
  any: "bcf5de6ce463b1a38ff76b77955aa7e580b4ec12af34a927b1d45c9efb0faf66",
  empty: "ecef3d54cc9e079673b9816c67bac770f7f3bf6dada2d4596ba69d71daa971e6",
  struct: "1bf07ba8b9a24e3a0390dddac3ad0db41c63287d252788b02398220b9abc900f",
  timestamp: "14052c6042c1dd2d0b50245f2812eaab6eaf82db0b6e8ce483eae527f73b6ee8",
  wrappers: "a26c1d6ec73a592ac31796289a61ceffe2db2453ff427dfdd7697aac50844280",
};

function download(url: string, path: string, sha?: string) {
  const verify = (f: string) =>
    readFileSync(f).length > 0 &&
    (!sha || createHash("sha256").update(readFileSync(f)).digest("hex") === sha);
  if (existsSync(path) && verify(path)) return;
  const tmp = path + "." + process.pid;
  try {
    execFileSync("curl", ["-q", "-fsSL", "--max-time", "120", "--retry", "2", url, "-o", tmp]);
    if (!verify(tmp)) throw Error("Invalid gRPC generator input: " + url);
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// bproto ships as Blood source. Build it once with the same pin as the
// runtime dependencies. It is never installed globally or called by an SDK.
function compiler(blood: string) {
  const binary = join(tools, "bproto-" + process.platform + "-" + process.arch);
  if (existsSync(binary)) return binary;
  const tgz = join(tools, "blood.tgz");
  download(
    "https://codeload.github.com/anomalyco/blood/tar.gz/" + pin,
    tgz,
    "aac3f00958fc688548b9e7a66cdfa21f4eee339b04891795dd5c960d8e649b3d",
  );
  const cwd = mkdtempSync(join(tools, "build-"));
  try {
    execFileSync(
      "tar",
      [
        "-xzf",
        tgz,
        "--strip-components=1",
        ...["std", "pkg", "apps/bproto"].map((p) => "blood-" + pin + "/" + p),
      ],
      { cwd },
    );
    writeFileSync(
      join(cwd, "workspace.blood"),
      'Workspace { members: ["std", "pkg/**", "apps/bproto"] }\n',
    );
    execFileSync(blood, ["build", "bproto.main", "-o", "bproto"], { cwd });
    renameSync(join(cwd, "bproto"), binary);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  return binary;
}

export function grpcClient(messages: string, generated: string) {
  // Omit the server trait and dispatcher. Keep the official decoders, channel
  // methods and streaming receivers verbatim. Fail closed on generator drift.
  const ns = /^namespace ([\w.]+);/m.exec(messages)?.[1];
  const service = /^pub trait (\w+)Server \{/m.exec(generated)?.[1];
  const start = generated.indexOf("pub trait " + service + "Server {");
  const client = generated.indexOf("pub struct " + service + "Client {");
  const end = generated.indexOf("priv enum " + service + "DispatchState {");
  if (!ns || !service || start < 0 || client < start || end < client)
    throw Error("Unexpected bproto service layout");
  const source = generated.slice(0, start) + generated.slice(client, end);
  const descriptors = new Map<string, string>();
  for (const [, constant, path] of messages.matchAll(
    /^pub const (\w+): \w+MethodDesc = \w+MethodDesc \{\n    name: "[^"]+",\n    path: "([^"]+)"/gm,
  ))
    descriptors.set(constant, path);
  const methods = new Map<string, string>();
  for (const [block, type, name] of source.matchAll(
    /^pub fn (\w+Client)\.(\w+?)(?:_reply)?_with\([\s\S]*?\n\}/gm,
  )) {
    const key = /\b([A-Z][A-Z0-9_]+)\.path\b/.exec(block)?.[1];
    if (!key) continue;
    const path = descriptors.get(key);
    if (!path || methods.has(path) || !source.includes("pub fn " + type + "." + name + "_with("))
      throw Error("Missing or duplicate gRPC method: " + key);
    methods.set(path, ns + "." + type + "." + name + "_with");
  }
  if (!methods.size || methods.size !== descriptors.size)
    throw Error("Incomplete bproto client for " + service);
  return { source, methods };
}

function auth(protocol: string) {
  function value(name: string) {
    const v = new RegExp("export const " + name + ' = "([0-9.]+)"').exec(protocol)?.[1];
    if (!v) throw Error("Unknown Modal metadata " + name);
    return v;
  }
  return (
    readFileSync(join(root, "credentials.blood"), "utf8") +
    `\npub const CLIENT_TYPE: str = "${value("CLIENT_TYPE_LIBMODAL_JS")}"
pub const CONTAINER_TYPE: str = "${value("CLIENT_TYPE_CONTAINER")}"
pub const CLIENT_VERSION: str = "${value("CLIENT_VERSION")}"
pub const LIBRARY_VERSION: str = "modal-js/${value("LIBMODAL_JS_VERSION")}"
`
  );
}

export function generateModal(repo: string, revision: string, blood: string, out: string) {
  const spec = "packages/modal/specs/spec-mirror-modal";
  const mirror = /^160000 commit ([0-9a-f]{40})\t/.exec(
    git(repo, "ls-tree", revision, "--", spec),
  )?.[1];
  if (!mirror) throw Error("Missing pinned Modal schema");
  mkdirSync(tools, { recursive: true });
  const bproto = compiler(blood);
  const cwd = mkdtempSync(join(tools, "bind-"));
  try {
    const serviceFiles = ["api", "task_command_router"];
    const files: string[] = [];
    for (const folder of ["modal_proto", "google/protobuf"])
      mkdirSync(join(cwd, "schema", folder), { recursive: true });
    for (const f of serviceFiles) {
      const name = "modal_proto/" + f + ".proto";
      const src = join(tools, mirror + "-" + f + ".proto");
      download(
        `https://raw.githubusercontent.com/distilled-mirror/spec-mirror-modal/${mirror}/specs/${f}.proto`,
        src,
      );
      copyFileSync(src, join(cwd, "schema", name));
      files.push(name);
    }
    for (const [f, sha] of Object.entries(wellKnown)) {
      const name = "google/protobuf/" + f + ".proto";
      const src = join(tools, sha + ".proto");
      download(
        "https://raw.githubusercontent.com/protocolbuffers/protobuf/v29.3/src/" + name,
        src,
        sha,
      );
      copyFileSync(src, join(cwd, "schema", name));
      files.push(name);
    }
    const args = ["--grpc", "--proto-path", "schema", "--out", "out", ...files];
    for (const cmd of ["generate", "check"]) execFileSync(bproto, [cmd, ...args], { cwd });
    mkdirSync(out, { recursive: true });
    for (const file of ["package.blood", "package.lock"])
      copyFileSync(join(root, file), join(out, file));
    writeFileSync(
      join(out, "credentials.blood"),
      auth(git(repo, "show", revision + ":packages/modal/src/protocol.ts")),
    );
    const methods = new Map<string, string>();
    for (const name of files) {
      const stem = name.slice(0, -6),
        file = stem.split("/").at(-1)!;
      const src = join(cwd, "out", stem);
      copyFileSync(src + ".pb.blood", join(out, file + ".pb.blood"));
      if (!serviceFiles.includes(file)) continue;
      const client = grpcClient(
        readFileSync(src + ".pb.blood", "utf8"),
        readFileSync(src + ".grpc.blood", "utf8"),
      );
      writeFileSync(join(out, file + ".grpc.blood"), client.source);
      for (const [path, fn] of client.methods) methods.set(path, fn);
    }
    writeFileSync(
      join(out, "grpc.json"),
      JSON.stringify(
        { revision, mirror, bproto: pin, methods: Object.fromEntries(methods) },
        null,
        2,
      ) + "\n",
    );
    return methods;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function modalOperations(model: Model, methods: Map<string, string>, pick?: Set<string>) {
  const operations = model.operations
    .filter((o) => !pick || pick.has(o.name))
    .map((o) => {
      const fn = methods.get(o.uri);
      if (!fn || o.method !== "POST")
        throw Error("No matching gRPC method for " + o.name + " " + o.uri);
      return {
        source: "modal/" + model.resource + "." + model.tier,
        name: o.name,
        fn,
        path: o.uri,
      };
    });
  if (pick && operations.length !== pick.size)
    throw Error("Missing Modal operation in " + model.resource);
  return operations;
}

export function modalWorkspace() {
  const standalone = readFileSync(join(root, "package.blood"), "utf8");
  const grants = /    grants: \[\n[\s\S]*?\n    \]\n/.exec(standalone)?.[0];
  if (!grants) throw Error("Missing gRPC workspace grants");
  return {
    member: standalone.replace(grants, ""),
    manifest: 'Workspace {\n    members: ["modal"]\n' + grants + "}\n",
    lock: readFileSync(join(root, "package.lock")),
  };
}
