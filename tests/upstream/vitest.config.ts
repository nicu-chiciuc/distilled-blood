import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Distilled's own resolve conditions, so its packages run from source.
const conditions = ["bun", "import", "module", "node", "default"];
const root = process.env.DISTILLED!;
const core = join(root, "packages/core/src");
const published = join(core, "protocol-rest.ts") + "?published";
const adapter = resolve(dirname(fileURLToPath(import.meta.url)), "protocol-rest.ts");

export default defineConfig({
  root,
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions } },
  server: { fs: { strict: false } },
  test: { include: ["packages/*/test/**/*.test.ts"], testTimeout: 10000 },
  plugins: process.env.BRIDGE
    ? [
        {
          name: "blood-engine",
          enforce: "pre",
          // Distilled's own engine throws if anything calls it, so it can't stand in for Blood.
          transform(code: string, id: string) {
            if (id !== published) return;
            const named = "export const restProtocolMethods =";
            if (!code.includes(named)) throw Error("Distilled renamed its engine");
            return (
              code.replace(named, "const removed =") +
              '\nexport const restProtocolMethods: any = () => { throw Error("Distilled\'s own engine was called"); };\n'
            );
          },
          async resolveId(source, importer) {
            // The published engine keeps an id of its own, so it is never mistaken for a
            // test asking for the engine.
            if (source === "distilled:protocol-rest") return published;
            if (source.startsWith("distilled:")) return join(core, source.slice(10) + ".ts");
            if (source.endsWith("?published")) return published;
            const found = await this.resolve(source, importer, { skipSelf: true });
            return found?.id === join(core, "protocol-rest.ts") ? adapter : found;
          },
        },
      ]
    : [],
});
