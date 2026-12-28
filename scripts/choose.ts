import { spawn } from "node:child_process";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { IuiError } from "../src/index.ts";
import { type ChoiceAnswer, type Choices, loadChoices } from "./choose-data.ts";
import { LANGUAGES, WORD_NAMES } from "./choose-page.ts";

const INSTEAD = "Show the directions in the conversation instead and ask there.";

/** The address of a page that is still there. */
async function running(folder: string): Promise<string | undefined> {
  try {
    const { url } = JSON.parse(await readFile(join(folder, "state.json"), "utf8")) as { url: string };
    if (!/^http:\/\/127\.0\.0\.1:\d+\/[\w-]+\/$/.test(url)) return undefined;
    return (await fetch(`${url}status`, { signal: AbortSignal.timeout(2000) })).ok ? url : undefined;
  } catch {
    return undefined;
  }
}

function openBrowser(url: string): void {
  const [command, args]: [string, string[]] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  // Without a browser the address is still printed.
  spawn(command, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

export async function startChoice(folder: string, open: boolean): Promise<{ url: string; choices: Choices; missing: string[] }> {
  const choices = await loadChoices(folder, LANGUAGES, WORD_NAMES);
  await mkdir(folder, { recursive: true });
  // What is made here is for this computer and does not belong in the history of the project.
  await writeFile(join(folder, ".gitignore"), "*\n", { flag: "wx" }).catch(() => {});
  const missing: string[] = [];
  for (const { preview } of choices.choices) if (!(await stat(join(folder, preview)).catch(() => null))) missing.push(join(folder, preview));
  let url = await running(folder);
  if (url) {
    const response = await fetch(`${url}round`, { method: "POST" });
    if (!response.ok) throw new IuiError("failed", await response.text());
    const { watched } = (await response.json()) as { watched: boolean };
    if (open && !watched) openBrowser(url);
    return { url, choices, missing };
  }
  await Promise.all(["state.json", "answer.json"].map((name) => rm(join(folder, name), { force: true })));
  const file = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./choose-server.ts" : "./choose-server.js", import.meta.url));
  const child = spawn(process.execPath, [file, folder], { detached: true, stdio: "ignore", windowsHide: true });
  let hasFailed = false;
  child.on("error", () => (hasFailed = true)).on("exit", () => (hasFailed = true)).unref();
  for (let i = 0; i < 100 && !hasFailed && !url; i++) {
    await pause(100);
    url = await running(folder);
  }
  if (!url) throw new IuiError("failed", `the page could not be started on this computer. ${INSTEAD}`);
  if (open) openBrowser(url);
  return { url, choices, missing };
}

export type Outcome = { status: "waiting" } | { status: "others"; note: string } | { status: "chosen"; id: string; name: string; note: string; preview?: string };

export async function waitForChoice(folder: string, seconds: number): Promise<Outcome> {
  const until = Date.now() + seconds * 1000;
  const read = async () => {
    const text = await readFile(join(folder, "answer.json"), "utf8").catch(() => undefined);
    return text === undefined ? undefined : (JSON.parse(text) as ChoiceAnswer);
  };
  for (let look = 0; ; look++) {
    const answer = await read();
    if (answer) {
      const { action, id = "", note } = answer;
      if (action === "others") return { status: "others", note };
      const { choices, familiar } = await loadChoices(folder, LANGUAGES, WORD_NAMES);
      const choice = choices.find((one) => one.id === id);
      return { status: "chosen", id, name: choice?.name ?? familiar?.name ?? id, note, preview: choice && relative(".", join(folder, choice.preview)) };
    }
    // The answer may have come in just before the page went away.
    if (look % 10 === 0 && !(await running(folder)) && !(await read())) throw new IuiError("invalid-state", `no page is open for ${folder}. Start it with "page choose". ${INSTEAD}`);
    if (Date.now() >= until) return { status: "waiting" };
    await pause(Math.min(500, Math.max(1, until - Date.now())));
  }
}

export async function closeChoice(folder: string): Promise<boolean> {
  const url = await running(folder);
  if (!url) return false;
  // It may be on its way out already, and then the connection breaks.
  const response = await fetch(`${url}close`, { method: "POST" }).catch(() => undefined);
  if (response && !response.ok) return false;
  // Whoever comes next must not meet a server that is about to go.
  for (let i = 0; i < 50 && (await running(folder)); i++) await pause(50);
  return true;
}
