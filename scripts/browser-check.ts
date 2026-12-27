import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";

/**
 * Runs the checks in tests/browser inside a real browser without a window. Uses an
 * installed Chrome or Chromium; CHROME_PATH points to another one.
 */
const CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];
const browser = CANDIDATES.find((path) => path && existsSync(path));
if (!browser) {
  console.error("no Chrome found; set CHROME_PATH");
  process.exit(1);
}

const VENDOR: Record<string, string> = {
  react: "react/cjs/react.development.js",
  "react-dom": "react-dom/cjs/react-dom.development.js",
  scheduler: "scheduler/cjs/scheduler.development.js",
  "react-dom/client": "react-dom/cjs/react-dom-client.development.js",
  "react-dom/server": "react-dom/cjs/react-dom-server-legacy.browser.development.js",
};
/** React is published for Node only, so it gets a small loader to run in a page. */
const vendor = (names: readonly string[]) => `const sources = {
${Object.entries(VENDOR).map(([name, path]) => `${JSON.stringify(name)}(module, exports, require) {${readFileSync(`node_modules/${path}`, "utf8")}\n}`).join(",\n")}
};
const loaded = (globalThis.__iuiVendor ??= {});
const process = { env: { NODE_ENV: "development" } };
const load = (name) => {
  if (!loaded[name]) { loaded[name] = { exports: {} }; sources[name](loaded[name], loaded[name].exports, load); }
  return loaded[name].exports;
};
export { load };
${names.join("\n")}`;
const wrapper = (name: string): string => {
  const exports = [...new Set([...readFileSync(`node_modules/${VENDOR[name]!}`, "utf8").matchAll(/^\s*exports\.(\w+) =/gm)].map((match) => match[1]!))];
  return `import { load } from "/vendor/all.js";\nconst m = load(${JSON.stringify(name)});\nexport default m;\n${exports.map((key) => `export const ${key} = m.${key};`).join("\n")}`;
};

const root = resolve(".");
let settle: (report: { name: string; error?: string }[]) => void = () => {};
const finished = new Promise<{ name: string; error?: string }[]>((done) => (settle = done));
const shots: Record<string, string> = {};

const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
  const send = (type: string, body: string | Buffer, status = 200) => response.writeHead(status, { "content-type": type, "cache-control": "no-store" }).end(body);
  if (request.method === "POST") {
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      const value = JSON.parse(body);
      if (path === "/report") settle(value);
      else Object.assign(shots, value);
      send("text/plain", "ok");
    });
    return;
  }
  if (path === "/vendor/all.js") return void send("text/javascript", vendor([]));
  if (path.startsWith("/vendor/")) return void send("text/javascript", wrapper(path.slice(8, -3)));
  if (path === "/") {
    const imports = Object.fromEntries(Object.keys(VENDOR).map((name) => [name, `/vendor/${name}.js`]));
    return void send("text/html", `<!doctype html><html lang="en"><meta charset="utf-8"><title>checks</title><script type="importmap">${JSON.stringify({ imports })}</script><script>addEventListener("error", (e) => { if (!window.iuiStarted) fetch("/report", { method: "POST", body: JSON.stringify([{ name: "loading the page", error: (e.message || "could not load " + (e.target.src || "a file")) + " " + (e.filename || "") }]) }); }, true)</script><body style="margin:0"><script type="module" src="/tests/browser/checks.ts"></script></body></html>`);
  }
  const file = resolve(join(root, path));
  if (!file.startsWith(root + sep) || !existsSync(file)) return void send("text/plain", "not found", 404);
  const text = readFileSync(file);
  if (extname(file) === ".ts") return void send("text/javascript", stripTypeScriptTypes(text.toString("utf8")));
  send("text/plain", text);
});

await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const { port } = server.address() as { port: number };
const profile = mkdtempSync(join(tmpdir(), "iui-browser-"));
const child = spawn(browser, ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--force-device-scale-factor=1", "--window-size=1000,800", "--enable-unsafe-swiftshader", ...(process.env.CI ? ["--no-sandbox"] : []), `--user-data-dir=${profile}`, `http://127.0.0.1:${port}/`], { stdio: "ignore" });
const timer = setTimeout(() => settle([{ name: "all checks", error: "the browser gave no answer within 30 seconds" }]), 30_000);
const report = await finished;
clearTimeout(timer);
await new Promise<void>((done) => {
  child.once("exit", () => done());
  child.kill();
});
server.close();
server.closeAllConnections();
rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
const folder = process.argv[2];
if (folder) for (const [name, url] of Object.entries(shots)) writeFileSync(join(folder, `${name}.png`), Buffer.from(url.split(",")[1]!, "base64"));
for (const { name, error } of report) console.log(`${error ? "✖" : "✔"} ${name}${error ? `\n    ${error.replace(/\n/g, "\n    ")}` : ""}`);
const failed = report.filter(({ error }) => error).length;
console.log(`${report.length - failed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
