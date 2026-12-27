import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { parseArgs } from "node:util";

/**
 * Names of other projects, their people and their addresses that must not appear here.
 * Kept as hashes, because a readable list would itself be what it looks for.
 */
const WORDS = new Set<string>([
  "013d42d7e89f1c11", "0723491643a9d9eb", "0e654a0b9bdc318b", "10d94cdd529d8af0", "1dd3f996149b9385", "20d53dffd51c8250",
  "22f3e90e889e22a2", "2723084356e03a6a", "27d51ed4495e6868", "3f58bd6b9edbbbb9", "4596740a8b40aca4", "4b2649d5cbc7f82b",
  "69b3c29fea8c2d78", "74da0ae8abaea53f", "76aa2ef19d9344ad", "77873f769f941c1e", "78c2ba1ba6be3255", "7a1e20a93a8d6b8b",
  "9fdd8d9e5b212da0", "a24cc3306c341418", "aea92de8e0f3d50b", "b30206064cc5b7ff", "d0178aacecbb4800", "db536cde80150949",
  "e5b51d9f66ffef5c", "e5d1d45ab917777a", "e6fc3989aef7e3f7", "e7a39b52e84d7dc4", "f570330deab372d2", "f75021b7653627ec",
  "f8a9f26764bb0393", "fe1b585fc277e087",
]);
/** Names that are also found when written together, apart, with dashes or in camel case. */
const PHRASES = new Set<string>([
  "00fd1b77c408b1dc", "013d42d7e89f1c11", "02977829d39c2543", "02c140f4aa6a6ab9", "0c93b171c7ebca17", "108b5dc78c79ecb7",
  "10d94cdd529d8af0", "306913fdadf16419", "32f88c157bd5b041", "3d0faf42768261c2", "3e29d4a2e666e2d7", "3ee59c1b081f3f6a",
  "3f58bd6b9edbbbb9", "41eb00adb48dc9e3", "4342059a81e578cb", "4596740a8b40aca4", "48c8931fb8e5d868", "5005782018073ab5",
  "604b5a55a3595f26", "636e824ced1c4672", "69bb13c8b7ba9a29", "6a3f4f5d8446ced8", "6ae814760570881e", "6e4adb32b0c07e3d",
  "70632479e6b7e8a6", "74da0ae8abaea53f", "7a1e20a93a8d6b8b", "7c2b37c044611f1c", "8bce2ed6fd15c9fb", "914115a2694f9d28",
  "92d6be390ea7913e", "99ee475dcc5c7be7", "9c7743bc54c66deb", "9fdd8d9e5b212da0", "b55e68514dabbd36", "bf5cf57a2b74a5e6",
  "ca48c3a779545d8a", "cb551a80a5149fb7", "cf799d0c06b11406", "d038c3e596363841", "d325bde70035c416", "d88b24fe8e1b0aac",
  "df4d30b864aaa9e5", "e05289ea11c0c3e1", "e1564132c2dcdf5b", "e46c922f14f6fa0a", "e7a39b52e84d7dc4", "f8a9f26764bb0393",
  "f994cbff156a8227", "ffccf391139e227b",
]);
/** Ordinary words that are only a name when something is imported from them. */
const PACKAGES = new Set<string>([
  "013d42d7e89f1c11", "0723491643a9d9eb", "08e2f8248a6aa398", "1a057814de4eb7f6", "22f3e90e889e22a2", "2723084356e03a6a",
  "27d51ed4495e6868", "35077241f6c10b01", "49c9771af24cce9f", "61c9d147b595f4f8", "6392c56b07c7caeb", "7c2b37c044611f1c",
  "82ff69cb02e60579", "8b698c5488bfe1e5", "8c5837d3f834af12", "8f66be0187092fdf", "e5b51d9f66ffef5c", "e6fc3989aef7e3f7",
]);
const LONGEST_PHRASE = 4;

const hash = (text: string) => createHash("sha256").update(`iui:${text}`).digest("hex").slice(0, 16);
const known = new Map<string, string>();
const seal = (text: string) => known.get(text) ?? (known.set(text, hash(text)), known.get(text)!);

export interface Leak {
  where: string;
  line: number;
  text: string;
}

/** Looks through text for names on the lists. */
export function scanText(text: string, where: string): Leak[] {
  const leaks: Leak[] = [];
  text.split("\n").forEach((content, i) => {
    const words = (content.normalize("NFKD").replace(/\p{M}/gu, "").match(/[A-Z]+(?![a-z])\d*|[A-Z]?[a-z]+\d*|\d+[a-z]*|[,;:()!?]/g) ?? []).map((word) => word.toLowerCase());
    // Signs that part a sentence stay in the list, so that names are not put together across them.
    const add = (found: string) => leaks.push({ where, line: i + 1, text: found });
    words.forEach((word, at) => {
      if (WORDS.has(seal(word))) add(word);
      for (let size = 1; size <= LONGEST_PHRASE && at + size <= words.length; size++) {
        const phrase = words.slice(at, at + size).join("");
        if (phrase.length > 3 && phrase.length < 40 && PHRASES.has(seal(phrase))) add(phrase);
      }
    });
    for (const [, name = ""] of content.matchAll(/(?:from|import|require\()\s*["'](@?[\w./-]+)["']/g)) if (PACKAGES.has(seal(name.split("/")[0]!))) add(name);
  });
  return leaks;
}

const CODE = /^\.(?:[cm]?[jt]sx?|py|rs|glsl)$/;

/** Splits code into tokens without comments and spaces. `loose` treats all names as equal, which finds renamed copies. */
function tokenize(code: string, loose: boolean): string[] {
  const parts = code.match(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[A-Za-z_$][\w$]*|\d[\w.]*|=>|[-+*/%&|^=!<>?]{1,3}|\S/g) ?? [];
  const tokens = parts.filter((part) => !part.startsWith("//") && !part.startsWith("/*"));
  if (!loose) return tokens;
  return tokens.map((token) => (/^["'`]/.test(token) ? "S" : /^[A-Za-z_$]/.test(token) && !/^(?:if|else|for|while|return|const|let|var|function|class|new|throw|switch|case|break|continue|typeof|instanceof|try|catch|import|export|from|this)$/.test(token) ? "N" : token));
}

const walk = (folder: string, visit: (path: string) => void) => {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) walk(path, visit);
    else if (entry.isFile()) visit(path);
  }
};

export interface Overlap {
  own: string;
  other: string;
  /** Tokens in a row that are the same. */
  length: number;
  sample: string;
}

const FACTOR = 0x01000193;

/** Calls `visit` with a number for every window of `size` tokens. Each step only looks at the token that enters and the one that leaves. */
function eachWindow(ids: readonly number[], size: number, visit: (at: number, sum: number) => number | void): void {
  let lead = 1;
  for (let i = 1; i < size; i++) lead = Math.imul(lead, FACTOR);
  let sum = 0;
  let filled = 0;
  for (let end = 0; end < ids.length; end++) {
    if (filled === size) sum = (sum - Math.imul(ids[end - size]!, lead)) | 0;
    else filled++;
    sum = (Math.imul(sum, FACTOR) + ids[end]!) | 0;
    if (filled < size) continue;
    const jump = visit(end - size + 1, sum) ?? 0;
    if (jump > 0) {
      end += jump;
      filled = 0;
      sum = 0;
    }
  }
}

/** Finds long stretches of code that also stand in another folder. */
export function compareCode(own: readonly { path: string; text: string }[], folder: string, size: number, loose: boolean): Overlap[] {
  const ids = new Map<string, number>();
  const number = (token: string) => ids.get(token) ?? (ids.set(token, Math.imul(ids.size + 1, 0x9e3779b1)), ids.get(token)!);
  const windows = new Map<number, { path: string; at: number }>();
  const tokens = new Map<string, string[]>();
  for (const { path, text } of own) {
    const list = tokenize(text, loose);
    tokens.set(path, list);
    eachWindow(list.map(number), size, (at, sum) => void windows.set(sum, { path, at }));
  }
  const best = new Map<string, Overlap>();
  walk(folder, (path) => {
    if (!CODE.test(extname(path)) || statSync(path).size > 3_000_000) return;
    const list = tokenize(readFileSync(path, "utf8"), loose);
    eachWindow(list.map((token) => ids.get(token) ?? 0), size, (at, sum) => {
      const hit = windows.get(sum);
      if (!hit) return;
      const mine = tokens.get(hit.path)!;
      let length = 0;
      while (mine[hit.at + length] !== undefined && mine[hit.at + length] === list[at + length]) length++;
      if (length < size) return;
      const key = `${hit.path}:${Math.floor(hit.at / size)}`;
      if ((best.get(key)?.length ?? 0) < length) best.set(key, { own: hit.path, other: path, length, sample: mine.slice(hit.at, hit.at + Math.min(length, 60)).join(" ") });
      return length - size;
    });
  });
  return [...best.values()].sort((a, b) => b.length - a.length);
}

function main(): void {
  const { values } = parseArgs({ options: { against: { type: "string" }, window: { type: "string", default: "45" }, loose: { type: "boolean", default: false } } });
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
  const files = git("ls-files", "--cached", "--others", "--exclude-standard").split("\n").filter((path) => path && path !== "package-lock.json");
  const leaks: Leak[] = [];
  for (const path of files) {
    leaks.push(...scanText(path, "file name"));
    const text = readFileSync(path);
    if (!text.includes(0)) leaks.push(...scanText(text.toString("utf8"), path));
  }
  leaks.push(...scanText(git("log", "--format=%B"), "commit messages"));
  for (const { where, line, text } of leaks) console.error(`${where}:${line}: "${text}" is the name of another project`);
  console.log(`${files.length} files and the commit messages checked: ${leaks.length} names of other projects`);
  let failed = leaks.length > 0;
  if (values.against) {
    const own = files.filter((path) => /^(?:src|scripts)\//.test(path) && CODE.test(extname(path))).map((path) => ({ path, text: readFileSync(path, "utf8") }));
    const overlaps = compareCode(own, values.against, Number(values.window), values.loose);
    for (const { own: path, other, length, sample } of overlaps.slice(0, 40)) console.log(`${length} tokens  ${path}  like  ${other}\n    ${sample}`);
    console.log(`${overlaps.length} stretches of ${values.window} or more equal tokens`);
    failed ||= overlaps.length > 0;
  }
  process.exitCode = failed ? 1 : 0;
}

if (import.meta.main) main();
