import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { COMMANDS, runCli } from "./commands.ts";

/**
 * Keeps the documents true: files they point to exist, commands and flags are real, names
 * are exported, and every TypeScript sample compiles against the sources.
 */
const problems: string[] = [];
const report = (where: string, what: string) => void problems.push(`${where}: ${what}`);
const read = (path: string) => readFileSync(path, "utf8");

const skill = read("SKILL.md");
const front = /^---\n([\s\S]*?)\n---\n/.exec(skill)?.[1];
const field = (name: string) => new RegExp(`^${name}:\\s*(.+)$`, "m").exec(front ?? "")?.[1]?.trim() ?? "";
if (!front) report("SKILL.md", "has no front matter");
if (field("name") !== "impactful-ui" || !/^[a-z\d-]{1,64}$/.test(field("name"))) report("SKILL.md", "name must be impactful-ui");
if (field("description").length < 40 || field("description").length > 1024) report("SKILL.md", "description must have 40 to 1024 characters");
if (skill.split("\n").length > 500) report("SKILL.md", "is longer than 500 lines; move details to references");

const COMMAND_FILES = ["page", "physics", "timeline", "scene2d", "spatial3d", "vector", "math-anim", "export", "craft", "audit", "check", "init", "critique", "polish"];
/** Guides for work that needs eyes and judgement, so there is nothing to run. */
const ONLY_GUIDES = ["init", "critique", "polish"];
const REFERENCES = ["architecture", "motion-principles", "ui-craft-checklist", "choosing-a-look", "rendering-budget", "deterministic-export", "api-cheatsheet"];
const documents = ["SKILL.md", "README.md", "CONTRIBUTING.md", ...COMMAND_FILES.map((name) => `commands/${name}.md`), ...REFERENCES.map((name) => `references/${name}.md`)];
for (const name of COMMAND_FILES) {
  if (Object.hasOwn(COMMANDS, name) === ONLY_GUIDES.includes(name)) report(`commands/${name}.md`, "must either have a command of that name or be listed as a guide only");
  if (!skill.includes(`commands/${name}.md`)) report("SKILL.md", `does not lead to commands/${name}.md`);
}
for (const name of REFERENCES) if (!skill.includes(`references/${name}.md`)) report("SKILL.md", `does not lead to references/${name}.md`);
for (const name of Object.keys(COMMANDS)) if (!COMMAND_FILES.includes(name)) report("scripts/commands.ts", `"${name}" has no document`);

// The files that let agents install this repository as a plugin.
const plugin = JSON.parse(read(".claude-plugin/plugin.json"));
const market = JSON.parse(read(".claude-plugin/marketplace.json"));
for (const [where, name] of [["plugin.json", plugin.name], ["marketplace.json", market.name], ["marketplace.json", market.plugins[0]?.name]]) {
  if (name !== field("name")) report(where, `is named ${name}, not ${field("name")}`);
}
if (plugin.skills !== "./" || market.plugins[0]?.source !== "./") report("plugin.json", "must lead to the skill in the root folder");
// In the menu of an agent each guide stands with one line about what it is for.
for (const name of COMMAND_FILES) {
  const line = /^---\ndescription: (.+)\n/.exec(read(`commands/${name}.md`))?.[1] ?? "";
  if (line.length < 20 || line.length > 80) report(`commands/${name}.md`, "needs a description of 20 to 80 characters");
  if (/: |^["'\[{>|*&!%@`]| #/.test(line)) report(`commands/${name}.md`, "has a description that strict readers cannot parse");
  if (!read("README.md").includes(`| \`/impactful-ui:${name}\` | ${line} |`)) report("README.md", `does not list ${name} with its description`);
}
for (const [, path = ""] of read("agents/openai.yaml").matchAll(/"(\.\/[^"]+)"/g)) if (!existsSync(path)) report("agents/openai.yaml", `points to ${path}, which does not exist`);

const exported = new Set<string>();
const collect = (folder: string) => {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) collect(join(folder, entry.name));
    else for (const [, name = ""] of read(join(folder, entry.name)).matchAll(/^export (?:declare )?(?:abstract )?(?:async )?(?:const|let|function\*?|class|interface|type) (\w+)/gm)) exported.add(name);
  }
};
collect("src");

const samples = ".iui/samples";
rmSync(samples, { recursive: true, force: true });
mkdirSync(samples, { recursive: true });
let sampleCount = 0;

for (const path of documents) {
  if (!existsSync(path)) {
    report(path, "is missing");
    continue;
  }
  const text = read(path);
  for (const [, target = ""] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:https?:|mailto:|#)/.test(target)) continue;
    if (!existsSync(join(dirname(path), target.split("#")[0]!))) report(path, `points to ${target}, which does not exist`);
  }
  for (const [name] of text.matchAll(/\b(?:iui[A-Z]\w*|Iui[A-Z]\w*|IUI_\w+|useIui\w+)\b/g)) if (!exported.has(name)) report(path, `mentions ${name}, which is not exported`);
  for (const [, line = ""] of text.matchAll(/^(?:\$ |npx )?impactful-ui +([^\n]*)$/gm)) {
    const words = line.replace(/\s+#.*$/, "").match(/"[^"]*"|\S+/g) ?? [];
    const [name = "", second = ""] = words;
    if (/^(?:help|version|<|--)/.test(name)) continue;
    const actions = COMMANDS[name]?.actions;
    const action = actions?.[""] ?? actions?.[second];
    if (!action) {
      report(path, `shows the unknown command "${name} ${second}"`);
      continue;
    }
    for (const word of words) {
      const flag = /^--([\w-]+)/.exec(word)?.[1];
      if (flag && !["json", "help", ...(action.flags ?? [])].includes(flag)) report(path, `shows the unknown flag --${flag} for "${name} ${second}"`);
    }
    // Whatever reads or writes no file, and needs no running page, is run as it stands.
    if (["audit", "check"].includes(name) || (name === "page" && second !== "start") || /--out|\.\.\.|\.(?:mjs|js|json)\b/.test(line)) continue;
    const { output, code } = await runCli(words.map((word) => word.replace(/^"|"$/g, "")));
    if (code === 1) report(path, `shows a command that fails: ${line}: ${output.split("\n")[0]}`);
  }
  for (const [, language = "", code = ""] of text.matchAll(/^```(tsx?)\n([\s\S]*?)^```/gm)) {
    writeFileSync(`${samples}/${path.replace(/\W+/g, "-")}-${++sampleCount}.${language}`, `${code}\nexport {};\n`);
  }
}

writeFileSync(
  `${samples}/tsconfig.json`,
  JSON.stringify({
    extends: "../../tsconfig.json",
    compilerOptions: {
      module: "esnext",
      moduleResolution: "bundler",
      noUnusedLocals: false,
      noUnusedParameters: false,
      paths: { "impactful-ui": ["../../src/index.ts"], "impactful-ui/*": ["../../src/*/index.ts"] },
    },
    include: ["."],
  }),
);
if (sampleCount > 0) {
  try {
    execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", samples], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    for (const line of String((error as { stdout?: string }).stdout).trim().split("\n")) report("sample", line);
  }
}
rmSync(samples, { recursive: true, force: true });

for (const problem of problems) console.error(problem);
console.log(`${documents.length} documents and ${sampleCount} samples checked: ${problems.length} problems`);
process.exitCode = problems.length > 0 ? 1 : 0;
