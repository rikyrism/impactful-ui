import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { IuiError, iuiContrast, iuiFormatColor, iuiFormatContrast, iuiNeededContrast, iuiParseColor } from "../src/index.ts";
import { CHECK_SCRIPT } from "./check-script.ts";
import { Chrome, type ChromeTab } from "./chrome.ts";

export type CheckLevel = "error" | "warning";
export const CHECK_RULES = {
  "page-error": ["error", "The page reports an error"],
  "file-missing": ["error", "A file does not load"],
  "link-broken": ["error", "A link leads to a page that is not there"],
  "link-leads-nowhere": ["error", "A link points to a place that is not on the page"],
  "image-missing": ["error", "A picture does not show"],
  "nothing-happens": ["error", "A click changes nothing"],
  "control-covered": ["error", "A control cannot be clicked, because something lies on it"],
  "page-too-wide": ["error", "The page scrolls sideways"],
  "text-overlaps": ["error", "Pieces of text lie on each other"],
  "text-cut-off": ["warning", "Text is cut off"],
  "text-hard-to-read": ["warning", "Text is hard to read on its background"],
  "control-small": ["warning", "A control is hard to hit"],
  "screen-empty": ["warning", "A whole screen shows nothing"],
} as const satisfies Record<string, readonly [CheckLevel, string]>;
export type CheckRule = keyof typeof CHECK_RULES;

export interface CheckFinding {
  rule: CheckRule;
  level: CheckLevel;
  detail: string;
  /** Where it was seen, such as `1440 light`. */
  views: string[];
}
export interface CheckedPage {
  url: string;
  findings: CheckFinding[];
  /** How many controls were clicked, and how many were left out. */
  clicked: number;
  left: number;
  /** Requests that would have changed data and were held back. */
  held: string[];
  shots: string[];
}
export interface CheckOptions {
  widths: readonly number[];
  /** Folder for the pictures. */
  out?: string;
  click: boolean;
  /** Lets requests through that may change data. */
  changes: boolean;
}

const CLICK_TABS = 3;
/** For each of these tabs. */
const MOST_CONTROLS = 40;
const TALLEST_SHOT = 12_000;
const isLocal = (url: string) => /^(?:localhost|127\.0\.0\.1|\[::1\]|[\w.-]+\.(?:localhost|test))$/.test(new URL(url).hostname);
interface Control {
  path: string;
  name: string;
  isOn: boolean;
  /** Controls that have to be clicked first to see this one. */
  after: string[];
}
type Aim = { missing?: true; covered?: string; isMoving?: boolean; x: number; y: number; width: number; height: number };

/** One page at one width, in one colour scheme. */
class View {
  readonly tab: ChromeTab;
  readonly url: string;
  readonly width: number;
  readonly name: string;
  readonly found: { rule: CheckRule; detail: string }[] = [];
  readonly held: string[] = [];
  #isMuted = false;

  constructor(tab: ChromeTab, url: string, width: number, scheme: string) {
    this.tab = tab;
    this.url = url;
    this.width = width;
    this.name = `${width} ${scheme}`;
  }

  add(rule: CheckRule, detail: string): void {
    if (!this.found.some((one) => one.rule === rule && one.detail === detail)) this.found.push({ rule, detail });
  }

  #complain(message: string): void {
    // The page may be upset about a request that was held back here, which is no fault of the page.
    if (this.held.length > 0 && /failed to fetch|networkerror|network error|load failed|ERR_BLOCKED_BY_CLIENT/i.test(message)) return;
    this.add("page-error", message.split("\n")[0]!.slice(0, 220));
  }

  async prepare(scheme: string, changes: boolean): Promise<void> {
    const { tab } = this;
    const names = new Map<string, string>();
    tab.on("Runtime.exceptionThrown", ({ exceptionDetails: { exception, text } }) => this.#complain(String(exception?.description ?? text)));
    tab.on("Runtime.consoleAPICalled", ({ type, args }) => {
      if (type === "error") this.#complain(args.map((one: any) => one.value ?? one.description ?? "").join(" "));
    });
    tab.on("Network.requestWillBeSent", ({ requestId, request }) => names.set(requestId, request.url));
    tab.on("Network.responseReceived", ({ response: { status, url }, type }) => {
      if (status >= 400 && type !== "Document" && !url.endsWith("/favicon.ico")) this.add("file-missing", `${status} ${url.slice(0, 160)}`);
    });
    tab.on("Network.loadingFailed", ({ requestId, canceled, blockedReason, errorText }) => {
      const url = names.get(requestId) ?? "";
      if (!canceled && !blockedReason && !this.#isMuted && /^https?:/.test(url) && errorText !== "net::ERR_ABORTED" && !this.held.some((one) => one.endsWith(url))) this.add("file-missing", `${errorText} ${url.slice(0, 160)}`);
    });
    tab.on("Page.javascriptDialogOpening", () => void tab.send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {}));
    if (!changes) {
      tab.on("Fetch.requestPaused", ({ requestId, request: { method, url } }) => {
        const isHarmless = ["GET", "HEAD", "OPTIONS"].includes(method);
        if (!isHarmless) this.held.push(`${method} ${url}`);
        void tab.send(isHarmless ? "Fetch.continueRequest" : "Fetch.failRequest", { requestId, ...(!isHarmless && { errorReason: "BlockedByClient" }) }).catch(() => {});
      });
      await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    }
    await Promise.all(["Runtime.enable", "Network.enable", "Page.enable"].map((name) => tab.send(name)));
    await tab.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await tab.send("Emulation.setDeviceMetricsOverride", { width: this.width, height: this.width < 600 ? 780 : 860, deviceScaleFactor: 1, mobile: this.width < 600 });
    // A bar that fades away would look like an answer to a click.
    await tab.send("Emulation.setScrollbarsHidden", { hidden: true });
    await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
  }

  async load(): Promise<number> {
    this.#isMuted = true;
    const loaded = new Promise<void>((done) => this.tab.on("Page.loadEventFired", () => done()));
    const { errorText } = await this.tab.send("Page.navigate", { url: this.url });
    if (errorText) throw new IuiError("failed", `cannot open ${this.url}: ${errorText}`);
    await Promise.race([loaded, pause(15_000)]);
    this.#isMuted = false;
    await pause(700);
    const status = await this.tab.run<number>('performance.getEntriesByType("navigation")[0]?.responseStatus ?? 0');
    await this.script();
    return status;
  }

  script = () => this.tab.run(CHECK_SCRIPT);
  ask = <T>(call: string) => this.tab.run<T>(`__iuiCheck.${call}`);
  picture = async (params: object = {}) => (await this.tab.send("Page.captureScreenshot", { format: "png", ...params })).data as string;

  /** Goes down the page once, the way a visitor does. */
  async scroll(): Promise<void> {
    const read = () => this.tab.run<[number, number]>("[innerHeight, document.documentElement.scrollHeight]");
    let [height, whole] = await read();
    const seen = new Set<string>();
    let empty: [number, number] | undefined;
    const endEmpty = () => {
      if (empty) this.add("screen-empty", `from about ${empty[0]}px to ${empty[1]}px`);
      empty = undefined;
    };
    for (let top = 0, step = 0; top < whole && step < 60; step++) {
      await this.tab.run(`scrollTo({ top: ${top}, behavior: "instant" })`);
      await pause(step === 0 ? 900 : 350);
      const look = async () => this.ask<number>(`detail(${JSON.stringify(await this.picture({ clip: { x: 0, y: await this.tab.run<number>("scrollY"), width: this.width, height, scale: 0.35 } }))})`).catch(() => 1);
      let isEmpty = (await look()) < 0.0012;
      if (isEmpty) {
        // What only comes with a delay gets the time for it.
        await pause(1500);
        isEmpty = (await look()) < 0.0012;
      }
      const from = Math.round(await this.tab.run<number>("scrollY"));
      if (isEmpty) empty = [empty?.[0] ?? from, from + height];
      else endEmpty();
      const check = () => this.ask<{ key: string; text: string }[]>("overlaps()");
      const first = await check();
      if (first.length > 0) {
        // Text that only passes by does not count.
        await pause(1200);
        const later = new Set((await check()).map(({ key }) => key));
        for (const { key, text } of first) if (later.has(key) && !seen.has(key)) seen.add(key) && this.add("text-overlaps", text);
      }
      await this.contrast();
      if (top + height >= whole) break;
      top += Math.round(height * 0.5);
      [height, whole] = await read();
    }
    endEmpty();
    for (const { rule, text } of await this.ask<{ rule: CheckRule; text: string }[]>("still()")) this.add(rule, text);
  }

  async contrast(): Promise<void> {
    for (const { ink, ground, size, weight, text } of await this.ask<{ ink: string; ground: string; size: number; weight: number; text: string }[]>("inks()")) {
      try {
        const [ratio, needed] = [iuiContrast(ink, ground), iuiNeededContrast(size, weight)];
        const show = (color: string) => iuiFormatColor(iuiParseColor(color));
        if (ratio < needed) this.add("text-hard-to-read", `"${text}" has ${iuiFormatContrast(ratio)} and needs ${needed}:1 (${show(ink)} on ${show(ground)})`);
      } catch {
        // A colour that cannot be read is left to the audit of the source.
      }
    }
  }

  async shoot(path: string): Promise<void> {
    await this.tab.run("scrollTo({ top: 0, behavior: 'instant' })");
    await pause(300);
    const height = Math.min(TALLEST_SHOT, await this.tab.run<number>("document.documentElement.scrollHeight"));
    await writeFile(path, Buffer.from(await this.picture({ captureBeyondViewport: true, clip: { x: 0, y: 0, width: this.width, height, scale: 1 } }), "base64"));
  }

  async #press({ x, y }: Aim): Promise<void> {
    for (const type of ["mousePressed", "mouseReleased"]) await this.tab.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }

  /** Clicks once and tells what came of it. */
  async #tryOnce({ path }: Control): Promise<"works" | "nothing" | "missing" | { covered: string } | { small: string }> {
    const where = JSON.stringify(path);
    let aim = await this.ask<Aim>(`aim(${where})`);
    if (aim.covered) {
      await pause(700);
      aim = await this.ask<Aim>(`aim(${where})`);
    }
    if (aim.missing) return "missing";
    if (aim.covered) return { covered: aim.covered };
    await this.tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: aim.x, y: aim.y });
    await pause(120);
    await this.ask("note()");
    await pause(160);
    await this.ask("settle()");
    // Things drawn on a canvas leave no other trace than the picture itself.
    const pictures = [await this.picture(), await this.picture()];
    const [here, held] = [await this.tab.run<string>("location.href"), this.held.length];
    let hasLeft = false;
    this.tab.on("Page.frameNavigated", () => (hasLeft = true));
    await this.#press(aim);
    for (const time of [90, 260, 600]) {
      await pause(time);
      if (hasLeft || this.held.length > held) return "works";
      const isChanged = await this.ask<boolean>("changed()").catch(() => true);
      if (isChanged || (await this.tab.run<string>("location.href")) !== here) return Math.min(aim.width, aim.height) < 24 ? { small: `${Math.round(aim.width)} by ${Math.round(aim.height)} pixels` } : "works";
    }
    await this.tab.run("document.activeElement?.blur()");
    const differ = (one: string, other: string) => one !== other && this.ask<boolean>(`differ(${JSON.stringify(one)}, ${JSON.stringify(other)})`);
    // Where things move by themselves, nothing can be said for sure.
    if (await differ(pictures[0]!, pictures[1]!)) return "works";
    // The ring around the control needs a moment to go.
    for (const time of [60, 400]) {
      await pause(time);
      if (!(await differ(await this.picture(), pictures[1]!))) return "nothing";
    }
    return "works";
  }

  /** Tries every control, or every third one when two other tabs take the rest. */
  async click(part: number, parts: number): Promise<{ clicked: number; left: number }> {
    const all: Control[] = (await this.ask<Omit<Control, "after">[]>("controls()")).map((control) => ({ ...control, after: [] }));
    const queue = all.filter((_, i) => i % parts === part);
    const known = new Set(all.map(({ path }) => path));
    let [clicked, isFresh] = [0, true];
    for (let i = 0; i < queue.length; i++) {
      const control = queue[i]!;
      if (clicked >= MOST_CONTROLS) return { clicked, left: queue.length - i };
      if (control.isOn) continue;
      const start = async () => {
        await this.load();
        for (const path of control.after) {
          const aim = await this.ask<Aim>(`aim(${JSON.stringify(path)})`);
          if (!aim.missing && !aim.covered) await this.#press(aim);
          await pause(500);
        }
        isFresh = true;
      };
      if (control.after.length > 0 && !isFresh) await start();
      const home = this.url.split("#")[0];
      let result = await this.#tryOnce(control).catch(() => "works" as const);
      // Earlier clicks may be the reason, so a page as good as new has the last word.
      if (result === "missing" || result === "nothing" || (typeof result === "object" && "covered" in result)) {
        await start();
        result = await this.#tryOnce(control).catch(() => "works" as const);
      }
      if (result === "missing") continue;
      clicked++;
      isFresh = false;
      if (result === "nothing") this.add("nothing-happens", control.name);
      else if (typeof result === "object" && "covered" in result) this.add("control-covered", `${control.name} lies under ${result.covered}`);
      else if (typeof result === "object") this.add("control-small", `${control.name}, ${result.small}`);
      if ((await this.tab.run<string>("location.href.split('#')[0]").catch(() => "")) !== home) {
        await this.load();
        isFresh = true;
        continue;
      }
      await this.script();
      if (control.after.length < 2) {
        for (const next of await this.ask<Omit<Control, "after">[]>("controls()")) {
          if (known.has(next.path)) continue;
          known.add(next.path);
          queue.push({ ...next, after: [...control.after, control.path] });
        }
      }
    }
    return { clicked, left: 0 };
  }
}

const slug = (url: string) => new URL(url).pathname.replace(/\.html?$/, "").replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "home";

async function checkOne(browser: Chrome, url: string, { widths, out, click, changes }: CheckOptions): Promise<CheckedPage> {
  const look = (width: number, scheme: string) => async (view: View) => {
    await view.scroll();
    for (const link of await view.tab.run<string[]>("[...document.querySelectorAll('a[href]')].map((link) => link.href)")) links.add(link.split("#")[0]!);
    if (!out) return;
    const path = join(out, `${slug(url)}-${width}-${scheme}.png`);
    await view.shoot(path);
    shots.push(path);
  };
  const use = (part: number) => async (view: View) => {
    const result = await view.click(part, CLICK_TABS);
    clicked += result.clicked;
    left += result.left;
  };
  // One scheme is enough to try the controls.
  const views = widths.flatMap((width) => [
    ...["light", "dark"].map((scheme) => ({ width, scheme, work: look(width, scheme) })),
    ...(click ? Array.from({ length: CLICK_TABS }, (_, part) => ({ width, scheme: "light", work: use(part) })) : []),
  ]);
  const shots: string[] = [];
  let [clicked, left] = [0, 0];
  const links = new Set<string>();
  const done = await Promise.all(
    views.map(async ({ width, scheme, work }) => {
      const tab = await browser.tab();
      const view = new View(tab, url, width, scheme);
      try {
        await view.prepare(scheme, changes);
        const status = await view.load();
        if (status >= 400) throw new IuiError("failed", `${url} answers with ${status}`);
        await work(view);
      } finally {
        await tab.close();
      }
      return view;
    }),
  );
  const findings = new Map<string, CheckFinding>();
  const add = (rule: CheckRule, detail: string, view?: string) => {
    const key = `${rule} ${detail}`;
    const known = findings.get(key) ?? { rule, level: CHECK_RULES[rule][0], detail, views: [] };
    if (view && !known.views.includes(view)) known.views.push(view);
    findings.set(key, known);
  };
  for (const { name, found } of done) for (const { rule, detail } of found) add(rule, detail, name);
  const { origin } = new URL(url);
  await Promise.all(
    [...links].filter((link) => link.startsWith(`${origin}/`)).map(async (link) => {
      const response = await fetch(link, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
      await response?.body?.cancel();
      if (!response || response.status >= 400) add("link-broken", `${response?.status ?? "no answer from"} ${link}`);
    }),
  );
  const order = Object.keys(CHECK_RULES);
  return { url, findings: [...findings.values()].sort((a, b) => order.indexOf(a.rule) - order.indexOf(b.rule)), clicked, left, held: [...new Set(done.flatMap(({ held }) => held))], shots: shots.sort() };
}

/** Opens pages in a real browser, uses them, and reports what does not work or does not fit. */
export async function checkPages(urls: readonly string[], options: CheckOptions): Promise<CheckedPage[]> {
  for (const url of urls) {
    if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new IuiError("invalid-argument", `"${url}" is not an address such as http://localhost:5173/`);
    // Buttons of a page that is in use may order, send or delete something.
    if (options.click && !isLocal(url)) throw new IuiError("invalid-argument", `${url} is not on this computer. Clicks could change something there; add --click no to only look`);
  }
  if (options.out) {
    await mkdir(options.out, { recursive: true });
    // Pictures are for this computer and do not belong in the history of the project.
    if (options.out.split(/[\\/]/).includes(".iui")) await writeFile(join(options.out, ".gitignore"), "*\n", { flag: "wx" }).catch(() => {});
  }
  const browser = await Chrome.open();
  try {
    await browser.send("Browser.setDownloadBehavior", { behavior: "deny" });
    const pages: CheckedPage[] = [];
    // One after the other: a busy computer makes slow pages look broken.
    for (const url of urls) pages.push(await checkOne(browser, url, options));
    return pages;
  } finally {
    await browser.close();
  }
}

export function formatChecks(pages: readonly CheckedPage[]): string {
  const lines: string[] = [];
  for (const { url, findings, clicked, left, held, shots } of pages) {
    lines.push(url);
    for (const { rule, level, detail, views } of findings) lines.push(`  ${level.padEnd(8)} ${CHECK_RULES[rule][1]}: ${detail}${views.length > 0 ? `  [${views.join(", ")}]` : ""}`);
    if (findings.length === 0) lines.push("  nothing found");
    lines.push(`  ${clicked} controls clicked${left > 0 ? `, ${left} left out` : ""}`);
    if (held.length > 0) lines.push(`  held back, since they may change data: ${held.slice(0, 5).join(", ")}${held.length > 5 ? ` and ${held.length - 5} more` : ""}`);
    for (const shot of shots) lines.push(`  picture ${shot}`);
    lines.push("");
  }
  const all = pages.flatMap(({ findings }) => findings);
  const count = (level: CheckLevel) => all.filter((one) => one.level === level).length;
  lines.push(`${pages.length} ${pages.length === 1 ? "page" : "pages"} checked: ${count("error")} errors, ${count("warning")} warnings. Look at the pictures too: whether it is good is not measured here.`);
  return lines.join("\n");
}
