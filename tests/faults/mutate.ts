// Every small way to break a Blood file, one at a time.
//
// This works on the text. It doesn't need to know Blood: a change that makes no sense
// doesn't compile, and then it isn't a fault.
export interface Fault {
  file: string;
  line: number;
  /** The line before and after. */
  before: string;
  after: string;
  /** The whole file with the fault in it. */
  text: string;
}

/** The parts of the text that are code, and the strings between them. */
function parts(text: string) {
  const code: [number, number][] = [];
  const strings: [number, number][] = [];
  let from = 0;
  let at = 0;
  const string = () => {
    at++;
    while (text[at] !== '"') {
      if (text[at] === "\\" || text.startsWith("$$", at)) at += 2;
      else if (text.startsWith("${", at)) {
        at += 2;
        for (let depth = 1; depth; at++) {
          if (text[at] === '"') {
            string();
            at--;
          } else if (text[at] === "{") depth++;
          else if (text[at] === "}") depth--;
        }
      } else at++;
    }
    at++;
  };
  while (at < text.length) {
    const start = at;
    if (text.startsWith("//", at)) at = (text.indexOf("\n", at) + 1 || text.length + 1) - 1;
    else if (text[at] === '"') string();
    else if (/^'(\\.|[^\\])'/.test(text.slice(at, at + 4))) at += text[at + 1] === "\\" ? 4 : 3;
    else {
      at++;
      continue;
    }
    code.push([from, start]);
    if (text[start] === '"') strings.push([start, at]);
    from = at;
  }
  code.push([from, text.length]);
  return { code, strings };
}

const swaps: [RegExp, string][] = [
  [/ == /g, " != "],
  [/ != /g, " == "],
  [/ < /g, " <= "],
  [/ > /g, " >= "],
  [/ <= /g, " < "],
  [/ >= /g, " > "],
  [/ && /g, " || "],
  [/ \|\| /g, " && "],
  [/ \+ /g, " - "],
  [/ - /g, " + "],
  [/ \* /g, " + "],
  [/ \/ /g, " * "],
  [/ % /g, " / "],
  [/ << /g, " >> "],
  [/ >> /g, " << "],
  [/ \+= /g, " -= "],
  [/\btrue\b/g, "false"],
  [/\bfalse\b/g, "true"],
  [/!(?=[a-z(])/g, ""],
  // A condition that never or always holds.
  [/\bif (?=[^{]*\{)/g, "if false && "],
  [/\bif (?=[^{]*\{)/g, "if true || "],
  [/\bcontinue\b/g, "{}"],
  [/\bbreak\b/g, "{}"],
  [/\bstd\.num\.max\b/g, "std.num.min"],
  [/\bstd\.num\.min\b/g, "std.num.max"],
];

export function faults(file: string, text: string): Fault[] {
  const found = new Map<string, Fault>();
  const lines = text.split("\n");
  const add = (from: number, to: number, put: string) => {
    const changed = text.slice(0, from) + put + text.slice(to);
    if (changed === text || found.has(changed)) return;
    const line = text.slice(0, from).split("\n").length;
    const before = lines[line - 1]!.trim();
    const after = changed.split("\n")[line - 1]!.trim();
    found.set(changed, { file, line, before, after, text: changed });
  };
  const { code, strings } = parts(text);
  for (const [start, end] of code) {
    const piece = text.slice(start, end);
    for (const [what, put] of swaps)
      for (const m of piece.matchAll(what))
        add(start + m.index, start + m.index + m[0].length, put);
    for (const m of piece.matchAll(/(?<![\w.])\d+(?=(?:u8|u32|u64|i64)?\b)(?!\.\d)/g))
      add(start + m.index, start + m.index + m[0].length, String(Number(m[0]) + 1));
  }
  // Distilled leaves the words for a failed connection to its HTTP client, so they are ours.
  const ours = /Unsent \{\s*reason: $/;
  for (const [start, end] of strings.filter(([start]) => !ours.test(text.slice(0, start))))
    add(start + 1, end - 1, text.slice(start + 1, end - 1) + "~");
  // A statement left out: a line, or a block's only statement, that calls or assigns.
  let at = 0;
  for (const line of lines) {
    const whole = line.match(
      /^( +)(?! |let |if |for |while |match |fn |pub |priv |fail |return |\/\/|[.})\]"])([^{}]*(?:\(.*\)\??| [+-]?= .*))$/,
    );
    if (whole && balanced(whole[2]!)) add(at, at + line.length, "");
    for (const m of line.matchAll(/\{ ([^{}]*(?:\([^{}]*\)|[+-]?= [^{}]*)) \}/g))
      if (balanced(m[1]!)) add(at + m.index + 2, at + m.index + 2 + m[1]!.length, "");
    at += line.length + 1;
  }
  return [...found.values()];
}

function balanced(text: string) {
  let depth = 0;
  for (const c of text) {
    if ("([{".includes(c)) depth++;
    if (")]}".includes(c) && --depth < 0) return false;
  }
  return depth === 0;
}
