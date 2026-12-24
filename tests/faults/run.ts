// Break the Blood code in every small way and see whether the other tests notice.
//
//   bun tests/faults/run.ts [file ...]
//   bun tests/faults/run.ts .cache/built/unnoticed.txt    the ones left over from last time
//
// A test can pass without looking at Blood at all: something around it does the work, or
// nothing checks the answer. Then breaking Blood goes unnoticed. So every fault has to fail
// the other tests. One that doesn't is listed here, and fails this run, unless
// tests/faults/harmless.txt says why it changes nothing.
//
// Run `bun run test:engine` first. It keeps the list of Distilled's tests that pass.
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { cpus, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { blood } from "../../src/blood.ts";
import { built, cache, checkout, sources } from "../../src/distilled.ts";
import { type Fault, faults } from "./mutate.ts";

const repo = resolve(import.meta.dirname, "../..");
const sdks = readdirSync(join(repo, "sdks"));
const engine = readdirSync(join(repo, "engine"))
  .filter((name) => name.endsWith(".blood") && !["package.blood", "tests.blood"].includes(name))
  .map((name) => "engine/" + name);
const given = process.argv.slice(2);
const key = ({ file, before, after }: Fault) => `${file}: ${before} => ${after}`;
const listed = given
  .filter((name) => name.endsWith(".txt"))
  .flatMap((name) => readFileSync(name, "utf8").split("\n"));
const files =
  given.length && !listed.length
    ? given
    : [...engine, "web/web.blood", ...sdks.map((sdk) => `sdks/${sdk}/${sdk}.blood`)];
/** `SHARD=2/4` takes every fourth fault, so that several machines can share the work. */
const [shard, shards] = (process.env.SHARD ?? "1/1").split("/").map(Number) as [number, number];
const planted = files
  .flatMap((file) => faults(file, readFileSync(join(repo, file), "utf8")))
  .filter((fault) => !listed.length || listed.includes(key(fault)))
  .filter((_, i) => i % shards === shard - 1);

/** A copy of the repository to break. Downloads are shared, and what is built is not. */
function copy(n: number) {
  const at = join(cache, "faults", String(n));
  rmSync(at, { recursive: true, force: true });
  const listed = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
    cwd: repo,
    encoding: "utf8",
  });
  for (const file of listed.split("\n").filter((file) => file && existsSync(join(repo, file)))) {
    mkdirSync(dirname(join(at, file)), { recursive: true });
    cpSync(join(repo, file), join(at, file));
  }
  cpSync(join(repo, ".blood/pkgs"), join(at, ".blood/pkgs"), { recursive: true });
  for (const shared of ["node_modules", ".cache"])
    symlinkSync(join(repo, shared), join(at, shared));
  mkdirSync(join(at, "built"));
  cpSync(join(built, "passing.json"), join(at, "built/passing.json"));
  return at;
}

/** Whether the command succeeds, or that it had to be stopped. */
function succeeds(at: string, [, command, args]: Check, sound = false) {
  return new Promise<boolean | "stopped">((done) => {
    const env = { ...process.env, BUILT: join(at, "built"), AGAIN: "1" };
    const child = spawn(command, args, {
      cwd: at,
      env,
      stdio: sound ? "inherit" : "ignore",
      detached: true,
    });
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {}
    };
    let stopped = false;
    const started = Date.now();
    const watch = setInterval(() => {
      const group = spawn("ps", ["-o", "rss=", "-g", String(child.pid)]);
      let sizes = "";
      group.stdout.on("data", (chunk) => (sizes += chunk));
      group.on("close", () => {
        const kilobytes = sizes.split("\n").reduce((sum, size) => sum + Number(size), 0);
        // A fault can make a loop endless, or make it fill the memory. Without one, everything
        // is built for the first time, which takes a small machine long.
        if (kilobytes < 8e6 && Date.now() - started < (sound ? 1_200_000 : 180_000)) return;
        stopped = true;
        kill();
      });
    }, 2000);
    child.on("close", (status) => {
      clearInterval(watch);
      kill();
      done(stopped ? "stopped" : status === 0);
    });
  });
}

type Check = [name: string, command: string, args: string[]];
/** What could notice a fault in this file, quickest first. */
function checks(file: string): Check[] {
  const [folder, name] = file.split("/");
  const compare = (folder === "sdks" ? [name!] : sdks).map((sdk): Check => [
    "whole SDKs",
    "node",
    ["--conditions=bun", "tests/sdk/run.ts", sdk],
  ]);
  if (folder === "sdks") return compare;
  compare.unshift(["operations", "node", ["--conditions=bun", "tests/sdk/operations.ts"]]);
  if (folder === "web") return compare;
  return [
    ["Distilled's tests", process.execPath, ["tests/upstream/run.ts"]],
    ["Blood's tests", blood, ["test", "engine"]],
    ...compare,
  ];
}

const harmless = join(import.meta.dirname, "harmless.txt");
const explained = new Set(
  readFileSync(harmless, "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#")),
);

const found: Record<string, number> = {};
const unnoticed: Fault[] = [];
const queue = [...planted];
const width = Number(
  process.env.WIDTH ?? Math.max(1, Math.min(cpus().length / 3, totalmem() / 6e9) | 0),
);
// The copies share what is downloaded, so all of it is here before they start.
for (const sdk of sdks) sources(sdk);
const operations = readFileSync(join(repo, "tests/sdk/operations.txt"), "utf8").trim().split("\n");
checkout(operations.map((line) => line.split("/")[0]!));
await Promise.all(
  Array.from({ length: width }, async (_, n) => {
    const at = copy(n);
    // The copy has to pass as it is, or everything would look noticed.
    for (const check of checks("engine/call.blood"))
      if ((await succeeds(at, check, true)) !== true)
        throw Error("Without a fault, this fails: " + check);
    for (let fault = queue.shift(); fault; fault = queue.shift()) {
      const path = join(at, fault.file);
      const sound = readFileSync(path, "utf8");
      writeFileSync(path, fault.text);
      let by = "nothing";
      if ((await succeeds(at, ["", blood, ["check", dirname(fault.file)]])) !== true)
        by = "the compiler";
      else
        for (const check of checks(fault.file)) {
          const passes = await succeeds(at, check);
          if (passes === true) continue;
          by = passes ? "never ending" : check[0];
          if (passes) console.log(`Never ends: ${fault.file}:${fault.line} ${fault.after}`);
          break;
        }
      writeFileSync(path, sound);
      found[by] = (found[by] ?? 0) + 1;
      if (by === "nothing" && !explained.has(key(fault))) {
        unnoticed.push(fault);
        console.log(`✗ ${fault.file}:${fault.line}\n    ${fault.before}\n    ${fault.after}`);
      }
      if (queue.length % 50 === 0) console.log(`${queue.length} left`);
    }
    rmSync(at, { recursive: true, force: true });
  }),
);
writeFileSync(join(built, "unnoticed.txt"), unnoticed.map(key).join("\n"));
const stale =
  shards === 1 && !given.length
    ? [...explained].filter((line) => !planted.some((f) => key(f) === line))
    : [];
for (const line of stale) console.log("No longer a fault, remove it from harmless.txt: " + line);
console.log("\nNoticed by:", found);
console.log(`${unnoticed.length} faults went unnoticed.`);
process.exit(unnoticed.length || stale.length ? 1 : 0);
