// Test process only. One Blood process owns one iterator across all pages.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";

type Call = { account_id: string; per_page: number | null } & (
  | { operation: "listSecrets"; store_id: string }
  | { operation: "listZones"; store_id: null }
);
export async function drive(
  bin: string,
  input: Call,
  reply: (path: string) => Promise<{ status: number; body: string }>,
) {
  const items: Record<string, unknown>[] = [];
  await exchange(bin, input, async (line) => {
    if (line.startsWith("ITEM ")) items.push(JSON.parse(line.slice(5)));
    else if (line.startsWith("GET /")) return reply(line.slice(4));
    else throw Error("Unexpected native output");
  });
  return items;
}

export async function exchange(
  bin: string,
  input: object,
  onLine: (line: string) => Promise<object | undefined>,
) {
  const child = spawn(bin, [], { env: {}, timeout: 4000, stdio: ["pipe", "pipe", "inherit"] });
  const done = once(child, "close");
  try {
    child.stdin.write(JSON.stringify(input) + "\n");
    for await (const line of createInterface({ input: child.stdout })) {
      const response = await onLine(line);
      if (response) child.stdin.write(JSON.stringify(response) + "\n");
    }
    const [code, signal] = await done;
    if (code !== 0) throw Error("Blood replay failed: " + (signal ?? code));
  } finally {
    child.stdin.end();
    child.kill();
  }
}
