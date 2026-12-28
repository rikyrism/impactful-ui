import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { IuiError, iuiFormatColor, iuiParseColor } from "../src/index.ts";

export interface Choice {
  id: string;
  name: string;
  idea: string;
  risk?: string;
  colors: string[];
  type?: string;
  /** An HTML file next to the list. */
  preview: string;
  suggested: boolean;
}
export interface Choices {
  title: string;
  question?: string;
  language: string;
  words: Record<string, string>;
  choices: Choice[];
  familiar?: { name: string; idea: string };
}
export interface ChoiceAnswer {
  round: number;
  /** `pick` for one of the directions, `others` for a new round. */
  action: "pick" | "others";
  id?: string;
  note: string;
}

const wrong = (message: string): never => {
  throw new IuiError("invalid-argument", `choices.json: ${message}`);
};
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function text(from: Record<string, unknown>, key: string, where: string, longest: number): string {
  const value = from[key];
  if (typeof value !== "string" || value.trim() === "") return wrong(`${where} needs "${key}"`);
  return value.trim().length <= longest ? value.trim() : wrong(`"${key}" of ${where} is longer than ${longest} characters`);
}
const maybe = (from: Record<string, unknown>, key: string, where: string, longest: number) => (from[key] === undefined ? undefined : text(from, key, where, longest));

/** Reads and checks what an agent wrote, and says exactly what is wrong with it. */
export function readChoices(source: string, languages: readonly string[], wordNames: readonly string[]): Choices {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    return wrong(`is not valid JSON, ${(error as Error).message}`);
  }
  if (!isRecord(value)) return wrong("must hold an object");
  const list = value.choices;
  if (!Array.isArray(list) || list.length < 2 || list.length > 4) return wrong('"choices" must hold two to four directions, best three');
  const choices = list.map((entry: unknown, index): Choice => {
    const where = `direction ${index + 1}`;
    if (!isRecord(entry)) return wrong(`${where} must be an object`);
    const id = text(entry, "id", where, 40);
    if (!/^[a-z\d]+(?:-[a-z\d]+)*$/.test(id) || id === "familiar") wrong(`"id" of ${where} must be a plain word such as night-market`);
    const preview = maybe(entry, "preview", where, 200) ?? `${id}.html`;
    if (!/^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*\.html$/.test(preview)) wrong(`"preview" of ${where} must be an HTML file in the same folder`);
    const colors = entry.colors ?? [];
    if (!Array.isArray(colors) || colors.length > 8) return wrong(`"colors" of ${where} must be a list of up to eight colours`);
    return {
      id,
      name: text(entry, "name", where, 60),
      idea: text(entry, "idea", where, 320),
      risk: maybe(entry, "risk", where, 200),
      type: maybe(entry, "type", where, 80),
      colors: colors.map((color: unknown) => {
        try {
          return iuiFormatColor(iuiParseColor(String(color)));
        } catch {
          return wrong(`"${color}" of ${where} is not a colour`);
        }
      }),
      preview,
      suggested: entry.suggested === true,
    };
  });
  if (new Set(choices.map(({ id }) => id)).size < choices.length) wrong('every direction needs its own "id"');
  if (new Set(choices.map(({ preview }) => preview)).size < choices.length) wrong('every direction needs its own "preview"');
  if (choices.filter(({ suggested }) => suggested).length > 1) wrong('only one direction can be "suggested"');
  const language = maybe(value, "language", "the list", 20) ?? "en";
  const words = value.words ?? {};
  if (!isRecord(words)) return wrong('"words" must be an object');
  for (const [name, word] of Object.entries(words)) {
    if (!wordNames.includes(name)) wrong(`"words" has no "${name}"; it knows ${wordNames.join(", ")}`);
    if (typeof word !== "string") wrong(`"${name}" in "words" must be text`);
  }
  if (!languages.includes(language) && wordNames.some((name) => !(name in words))) wrong(`knows the languages ${languages.join(" and ")}; for "${language}" give all "words": ${wordNames.join(", ")}`);
  const { familiar } = value;
  if (familiar !== undefined && !isRecord(familiar)) return wrong('"familiar" must be an object');
  return {
    title: text(value, "title", "the list", 90),
    question: maybe(value, "question", "the list", 400),
    language,
    words: words as Record<string, string>,
    choices,
    familiar: familiar && { name: text(familiar, "name", '"familiar"', 60), idea: text(familiar, "idea", '"familiar"', 320) },
  };
}

export const loadChoices = async (folder: string, languages: readonly string[], wordNames: readonly string[]) =>
  readChoices(await readFile(join(folder, "choices.json"), "utf8").catch(() => wrong(`there is none in ${folder}`)), languages, wordNames);
