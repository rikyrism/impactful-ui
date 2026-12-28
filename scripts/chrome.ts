import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { IuiError } from "../src/index.ts";

/** An installed Chrome, Chromium or Edge; CHROME_PATH points to another one. */
export const findChrome = (): string | undefined =>
  [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ].find((path) => path && existsSync(path));

type Listener = (params: Record<string, any>) => void;

/** One tab. Errors of the browser become errors here. */
export class ChromeTab {
  #browser: Chrome;
  #session: string;
  #target: string;
  constructor(browser: Chrome, session: string, target: string) {
    this.#browser = browser;
    this.#session = session;
    this.#target = target;
  }
  send(method: string, params: object = {}): Promise<Record<string, any>> {
    return this.#browser.send(method, params, this.#session);
  }
  on(method: string, listener: Listener): void {
    this.#browser.listen(`${this.#session} ${method}`, listener);
  }
  async run<T>(code: string): Promise<T> {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new IuiError("failed", exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value as T;
  }
  async close(): Promise<void> {
    await this.#browser.send("Target.closeTarget", { targetId: this.#target }).catch(() => {});
  }
}

/** A browser without a window and with an empty profile, spoken to over its own debugging port. */
export class Chrome {
  #child: ChildProcess;
  #profile: string;
  #socket: WebSocket;
  #count = 0;
  #waiting = new Map<number, { done: (value: Record<string, any>) => void; failed: (error: Error) => void }>();
  #listeners = new Map<string, Listener[]>();

  private constructor(child: ChildProcess, profile: string, socket: WebSocket) {
    [this.#child, this.#profile, this.#socket] = [child, profile, socket];
    socket.onmessage = ({ data }) => {
      const { id, method, params, sessionId, result, error } = JSON.parse(String(data));
      if (id === undefined) return void this.#listeners.get(`${sessionId} ${method}`)?.forEach((listener) => listener(params));
      const call = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (error) call?.failed(new IuiError("failed", `the browser says: ${error.message}`));
      else call?.done(result);
    };
    socket.onclose = () => {
      for (const { failed } of this.#waiting.values()) failed(new IuiError("failed", "the browser has gone away"));
      this.#waiting.clear();
    };
  }

  static async open(): Promise<Chrome> {
    const path = findChrome();
    if (!path) throw new IuiError("unsupported", "found no Chrome, Chromium or Edge; set CHROME_PATH to one");
    const profile = await mkdtemp(join(tmpdir(), "iui-chrome-"));
    const child = spawn(path, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "--mute-audio", "--enable-unsafe-swiftshader", ...(process.env.CI ? ["--no-sandbox"] : []), `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
    let isGone = false;
    child.once("error", () => (isGone = true)).once("exit", () => (isGone = true));
    try {
      let address = "";
      for (let i = 0; i < 200 && !address && !isGone; i++) {
        await pause(100);
        const [port, route] = (await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n");
        if (port && route) address = `ws://127.0.0.1:${port}${route}`;
      }
      if (!address) throw new IuiError("failed", "the browser did not start");
      const socket = new WebSocket(address);
      await new Promise<void>((done, failed) => {
        socket.onopen = () => done();
        socket.onerror = () => failed(new IuiError("failed", "the browser cannot be reached"));
      });
      return new Chrome(child, profile, socket);
    } catch (error) {
      child.kill();
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
      throw error;
    }
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<Record<string, any>> {
    return new Promise((done, failed) => {
      if (this.#socket.readyState !== WebSocket.OPEN) return failed(new IuiError("failed", "the browser has gone away"));
      const id = ++this.#count;
      this.#waiting.set(id, { done, failed });
      this.#socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  listen(name: string, listener: Listener): void {
    this.#listeners.set(name, [...(this.#listeners.get(name) ?? []), listener]);
  }

  async tab(): Promise<ChromeTab> {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    return new ChromeTab(this, sessionId, targetId);
  }

  async close(): Promise<void> {
    const gone = new Promise<void>((done) => (this.#child.exitCode !== null || this.#child.signalCode !== null ? done() : this.#child.once("exit", () => done())));
    this.#socket.close();
    this.#child.kill();
    await gone;
    await rm(this.#profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}
