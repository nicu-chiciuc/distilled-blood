import { afterEach, expect } from "vitest";

// Only installed for the Blood run. A missing alias or an accidental pass
// through a TypeScript SDK operation must fail, even if the assertions pass.
const completed = new Set<string>();
export function recordNativeExchange() {
  const name = expect.getState().currentTestName;
  if (!name) throw Error("Native response outside a test");
  completed.add(name);
  return name;
}
afterEach(() => {
  const name = expect.getState().currentTestName;
  if (!name || !completed.delete(name)) throw Error("Test never reached compiled Blood: " + name);
});
