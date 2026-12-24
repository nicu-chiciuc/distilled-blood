// Read a published SDK's operations from Distilled's source.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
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

export async function operations(sdk: string) {
  const root = checkout(["core", sdk]);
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
  const model = await models(sdk);
  const found = new Map<object, Published>();
  for (const file of files(join(root, "packages", sdk, "src")).sort()) {
    if (!/API\.(make|op)/.test(readFileSync(file, "utf8"))) continue;
    for (const [name, call] of Object.entries<any>(await import(file))) {
      if (typeof call !== "function" || !call[state]?.configFn || found.has(call)) continue;
      const service = basename(file, ".ts");
      found.set(call, {
        name,
        service,
        call,
        silent: [],
        declare() {
          const shapes = model.get(service);
          if (!shapes) throw Error("Distilled has no model for the service " + service);
          const declared = declare(this.describe(), file, name);
          const { op, silent } = markWhole(declared, shapes, name);
          this.silent = silent;
          return op;
        },
        describe() {
          const config = call[state].configFn();
          return describe(distilled, {
            name,
            input: config.input.ast,
            output: config.output.ast,
            errors: [...(config.errors ?? []), ...(config.serviceErrors ?? [])],
            config,
          });
        },
      });
    }
  }
  return { root, operations: [...found.values()] };
}
