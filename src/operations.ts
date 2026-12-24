// Read a published SDK's operations from Distilled's source.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { describe, type Described, type Distilled } from "./describe.ts";
import { declare } from "./declared.ts";
import { checkout } from "./distilled.ts";
import { markWhole, models } from "./model.ts";

export interface Published {
  name: string;
  /** The service module it comes from. An SDK's services can reuse each other's names. */
  service: string;
  /** The live operation, as Distilled exports it. */
  call: any;
  /** What the engine runs on. */
  describe(): Described;
  /** The same, with the types and documentation a caller sees. */
  declare(): Described & { doc?: string };
  /** Numbers Distilled's model says nothing about. They are declared as decimals. */
  silent: string[];
}

/** Where Distilled keeps an operation's configuration. */
const state = Symbol.for("@distilled.cloud/core/api/OperationState");

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });

/** What describes an operation: Distilled's own modules. */
export async function describer(root: string) {
  const core = (name: string) => import(join(root, "packages/core/src", name + ".ts"));
  const distilled = {
    trait: await core("trait"),
    annotations: await core("annotations"),
    sensitive: await core("sensitive"),
    rest: await core("protocol-rest"),
    http: await core("protocol-http"),
    errors: await core("errors"),
    category: await core("category"),
  } as Distilled;
  return (name: string, call: any) => {
    const config = call[state].configFn();
    return describe(distilled, {
      name,
      input: config.input.ast,
      output: config.output.ast,
      errors: [...(config.errors ?? []), ...(config.serviceErrors ?? [])],
      config,
    });
  };
}

export interface Live {
  /** The file under packages/. */
  file: string;
  name: string;
  call: any;
  describe(): Described;
}

/** The operations these SDKs export, as they are, or only the ones in these files. */
export async function live(sdks: readonly string[], only?: readonly string[]): Promise<Live[]> {
  const packages = join(checkout(["core", ...sdks]), "packages");
  const describes = await describer(dirname(packages));
  const found = new Map<object, Live>();
  const all = sdks.flatMap((sdk) => files(join(packages, sdk, "src")).sort());
  for (const path of only?.map((file) => join(packages, file)) ?? all) {
    if (!/API\.(make|op)/.test(readFileSync(path, "utf8"))) continue;
    for (const [name, call] of Object.entries<any>(await import(path))) {
      if (typeof call !== "function" || !call[state]?.configFn || found.has(call)) continue;
      const file = relative(packages, path);
      found.set(call, { file, name, call, describe: () => describes(name, call) });
    }
  }
  return [...found.values()];
}

export async function operations(sdk: string) {
  const root = checkout(["core", sdk]);
  const model = await models(sdk);
  const found = (await live([sdk])).map(({ file, name, call, describe }): Published => {
    const service = basename(file, ".ts");
    return {
      name,
      service,
      call,
      describe,
      silent: [],
      declare() {
        const shapes = model.get(service);
        if (!shapes) throw Error("Distilled has no model for the service " + service);
        const path = join(root, "packages", file);
        const { op, silent } = markWhole(declare(describe(), path, name), shapes, name);
        this.silent = silent;
        return op;
      },
    };
  });
  return { root, operations: found };
}
