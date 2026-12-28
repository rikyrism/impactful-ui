import { randomBytes } from "node:crypto";
import { readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { type ChoiceAnswer, loadChoices } from "./choose-data.ts";
import { LANGUAGES, WORD_NAMES, choosePage } from "./choose-page.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};
const QUIET_FOR = 45 * 60_000;
const LONGEST = 8 * 60 * 60_000;

async function body(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    if ((size += part.length) > 16_384) throw new RangeError("too long");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

/** Shows the directions in a folder on this computer only, and keeps the answer in a file next to them. */
export async function serveChoices(folder: string): Promise<{ url: string; close: () => Promise<void>; closed: Promise<void> }> {
  const root = await realpath(folder);
  const files = { answer: join(root, "answer.json"), state: join(root, "state.json") };
  // Whoever does not know the address cannot read or answer, not even other programs in the browser.
  const secret = randomBytes(18).toString("base64url");
  let choices = await loadChoices(root, LANGUAGES, WORD_NAMES);
  let [round, answered, seen] = [1, undefined as ChoiceAnswer["action"] | undefined, 0];
  const started = Date.now();

  const previewTimes = async () => {
    const times = await Promise.all(choices.choices.map(async ({ id, preview }) => [id, await stat(join(root, preview)).then((info) => (info.size > 0 ? Math.round(info.mtimeMs) : 0), () => 0)] as const));
    return Object.fromEntries(times.filter(([, time]) => time > 0));
  };

  async function take(request: IncomingMessage): Promise<number> {
    if (!/^application\/json\b/.test(request.headers["content-type"] ?? "")) return 415;
    let value: Partial<ChoiceAnswer>;
    try {
      value = JSON.parse(await body(request));
    } catch (error) {
      return error instanceof RangeError ? 413 : 400;
    }
    const { action, id, note = "" } = value ?? {};
    const isKnown = action === "others" || (action === "pick" && (choices.choices.some((choice) => choice.id === id) || (id === "familiar" && choices.familiar !== undefined)));
    if (!isKnown || typeof note !== "string" || note.length > 2000) return 400;
    if (answered || value.round !== round) return 409;
    answered = action;
    const answer: ChoiceAnswer = { round, action, ...(action === "pick" && { id }), note: note.trim() };
    try {
      // Written aside and moved, so that a reader never finds half of it.
      await writeFile(`${files.answer}.part`, JSON.stringify(answer));
      await rename(`${files.answer}.part`, files.answer);
    } catch {
      answered = undefined;
      return 500;
    }
    return 204;
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { port } = server.address() as AddressInfo;
    const send = (status: number, type = "text/plain; charset=utf-8", content: string | Buffer = "", more: Record<string, string> = {}) =>
      void response.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...more }).end(content);
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const { host = "", origin } = request.headers;
    if (!hosts.includes(host)) return send(403);
    const { pathname, searchParams } = new URL(request.url ?? "/", `http://${host}`);
    if (!pathname.startsWith(`/${secret}/`)) return send(404);
    const path = pathname.slice(secret.length + 2);
    if (request.method === "POST") {
      // The page answers and always says where it comes from. The command line never does.
      if (path === "answer") return send(origin !== undefined && hosts.includes(origin.replace(/^http:\/\//, "")) ? await take(request) : 403);
      if (origin !== undefined) return send(403);
      if (path === "round") {
        const next = await loadChoices(root, LANGUAGES, WORD_NAMES);
        await rm(files.answer, { force: true });
        [choices, answered] = [next, undefined];
        round++;
        return send(200, TYPES[".js"], JSON.stringify({ watched: Date.now() - seen < 70_000 }));
      }
      if (path === "close") {
        response.on("finish", () => void close());
        return send(204);
      }
      return send(404);
    }
    if (request.method !== "GET" && request.method !== "HEAD") return send(405);
    if (path === "") {
      const nonce = randomBytes(12).toString("base64url");
      const policy = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
      return send(200, TYPES[".html"], choosePage(choices, round, nonce), { "content-security-policy": policy });
    }
    if (path === "status") {
      if (searchParams.has("page")) seen = Date.now();
      return send(200, "application/json", JSON.stringify({ round, answered, files: await previewTimes() }));
    }
    if (path.startsWith("files/")) {
      let wanted: string;
      try {
        wanted = await realpath(resolve(root, decodeURIComponent(path.slice(6))));
      } catch {
        return send(404);
      }
      const type = TYPES[extname(wanted).toLowerCase()];
      if (!wanted.startsWith(root + sep) || !type || !(await stat(wanted)).isFile()) return send(404);
      // Kept apart from the page around it, and fonts and modules may still load.
      return send(200, type, await readFile(wanted), { "content-security-policy": "sandbox allow-scripts; frame-ancestors 'self'", "access-control-allow-origin": "*" });
    }
    return send(404);
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error: Error) => {
      if (!response.headersSent) response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end(error.message);
    });
  });
  await new Promise<void>((done, failed) => server.once("error", failed).listen(0, "127.0.0.1", done));
  let settle = () => {};
  const closed = new Promise<void>((done) => (settle = done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${secret}/`;
  let isClosing = false;
  async function close(): Promise<void> {
    if (isClosing) return closed;
    isClosing = true;
    clearInterval(watch);
    // A later page in the same folder may have its own state by now.
    const state = await readFile(files.state, "utf8").catch(() => "");
    if (state.includes(secret)) await rm(files.state, { force: true });
    server.close(() => settle());
    server.closeAllConnections();
    return closed;
  }
  const watch = setInterval(() => {
    const now = Date.now();
    if (now - Math.max(seen, started) > QUIET_FOR || now - started > LONGEST) void close();
  }, 30_000);
  await writeFile(`${files.state}.part`, JSON.stringify({ url }), { mode: 0o600 });
  await rename(`${files.state}.part`, files.state);
  return { url, close, closed };
}

// Started on its own by `page choose`, so that it stays when that command has ended.
if (process.argv[1] && import.meta.url === pathToFileURL(await realpath(process.argv[1])).href) await serveChoices(process.argv[2] ?? ".");
