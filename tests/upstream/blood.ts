// The Blood engine as a process that takes one call at a time and asks questions while it
// works. A call can wait on the test's clock, so calls that overlap get a process each.
//
// Reading and writing block. The engine then takes no time on a test's fake clock, as
// Distilled's own engine takes none, and a wait is registered before the clock moves on.
import * as Effect from "effect/Effect";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What the engine can ask. An answer can be an Effect, run where the call was made. */
export type Hooks = Record<string, (about: any) => unknown>;
/** What a hook answers, or an Effect it returns succeeds with, to refuse. */
export const refused = Symbol("refused");

class Engine {
  readonly #input: number;
  #output: number;
  #rest = Buffer.alloc(0);
  constructor() {
    const dir = mkdtempSync(join(tmpdir(), "blood-"));
    const [input, output] = [join(dir, "in"), join(dir, "out")];
    execFileSync("mkfifo", [input, output]);
    // Opened both ways here, so that opening doesn't wait for the other side. The engine
    // gets one way of each, and stops by itself when this process ends.
    this.#input = openSync(input, "r+");
    this.#output = openSync(output, "r+");
    const [read, write] = [openSync(input, "r"), openSync(output, "w")];
    // One way only from here on, so that reading ends when the engine does.
    const both = this.#output;
    this.#output = openSync(output, "r");
    closeSync(both);
    spawn(process.env.BRIDGE!, [], { env: {}, stdio: [read, write, "inherit"] }).unref();
    closeSync(read);
    closeSync(write);
    rmSync(dir, { recursive: true });
  }
  put(line: object) {
    let bytes = Buffer.from(JSON.stringify(line) + "\n");
    while (bytes.length) bytes = bytes.subarray(writeSync(this.#input, bytes));
  }
  take(): any {
    // A chunk can end inside a character, so a line is decoded once it is whole.
    const chunk = Buffer.alloc(65536);
    for (;;) {
      const end = this.#rest.indexOf("\n");
      if (end >= 0) {
        const line = this.#rest.toString("utf8", 0, end);
        this.#rest = this.#rest.subarray(end + 1);
        return JSON.parse(line);
      }
      const read = readSync(this.#output, chunk);
      if (!read) throw Error("The Blood engine stopped");
      this.#rest = Buffer.concat([this.#rest, chunk.subarray(0, read)]);
    }
  }
}

const idle: Engine[] = [];

export const engine = (job: object, hooks: Hooks): Effect.Effect<any> =>
  Effect.gen(function* () {
    // The control: an engine that answers every call alike.
    if (process.env.STUB) {
      const { request, reply } = JSON.parse(process.env.STUB);
      return "response" in job || "call" in job ? reply : request;
    }
    const mine = idle.pop() ?? new Engine();
    mine.put(job);
    for (;;) {
      const line = mine.take();
      if (line.done || line.broken) idle.push(mine);
      if (line.broken) throw Error("The Blood engine could not read the operation: " + line.broken);
      if (line.done) return line.done;
      let answer: unknown;
      try {
        answer = hooks[line.ask]!(line.about) ?? null;
      } catch (error) {
        hooks.refused!(error);
        answer = refused;
      }
      if (Effect.isEffect(answer)) answer = yield* answer as Effect.Effect<unknown>;
      mine.put(answer === refused ? { refused: true } : { value: answer ?? null });
    }
  });
