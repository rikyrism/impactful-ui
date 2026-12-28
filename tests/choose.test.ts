import assert from "node:assert/strict";
import { request as rawRequest } from "node:http";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readChoices } from "../scripts/choose-data.ts";
import { LANGUAGES, WORD_NAMES, choosePage } from "../scripts/choose-page.ts";
import { runCli } from "../scripts/commands.ts";
import { iuiAudit } from "../src/craft/index.ts";

const list = (more: object = {}) => ({
  title: "Which one feels right?",
  choices: ["one", "two", "three"].map((id) => ({ id, name: `Direction ${id}`, idea: "A page like a timetable.", colors: ["#123", "oklch(0.7 0.1 40)"] })),
  ...more,
});
const read = (value: unknown) => readChoices(typeof value === "string" ? value : JSON.stringify(value), LANGUAGES, WORD_NAMES);

test("a list of directions is checked, and mistakes are named", () => {
  assert.equal(read(list()).choices[1]!.preview, "two.html");
  const first = (more: object) => list({ choices: [{ ...list().choices[0], ...more }, list().choices[1]] });
  for (const [value, message] of [
    ["{", /not valid JSON/],
    [[], /must hold an object/],
    [list({ title: "" }), /needs "title"/],
    [list({ choices: [] }), /two to four/],
    [first({ id: "Two Words" }), /plain word/],
    [first({ id: "two" }), /its own "id"/],
    [first({ preview: "../x.html" }), /same folder/],
    [first({ preview: "/etc/x.html" }), /same folder/],
    [first({ colors: ["red;}"] }), /not a colour/],
    [first({ idea: "x".repeat(400) }), /longer than/],
    [list({ language: "nl" }), /give all "words"/],
    [list({ words: { nope: "x" } }), /has no "nope"/],
  ] as const) assert.throws(() => read(value), message);
});

test("the page to choose from shows text as text and passes the audit", () => {
  const nasty = '</script><img src=x onerror="alert(1)">';
  const choices = list({ title: nasty, question: nasty, familiar: { name: nasty, idea: nasty } });
  choices.choices[0]!.name = nasty;
  for (const language of LANGUAGES) {
    const html = choosePage(read({ ...choices, language }), 1, "abc");
    assert.equal(html.includes("<img"), false);
    assert.equal(html.match(/<\/script>/g)?.length, 2);
    assert.deepEqual(iuiAudit([{ path: "page.html", text: html }]).findings.map(({ rule, detail }) => `${rule} ${detail}`), []);
  }
});

const ask = (url: string, { method = "GET", headers = {}, body, path }: { method?: string; headers?: Record<string, string>; body?: string; path?: string } = {}) =>
  new Promise<{ status: number; text: string }>((done, failed) => {
    const { hostname, port, pathname, search } = new URL(url);
    const request = rawRequest({ hostname, port, path: path ?? pathname + search, method, headers }, (response) => {
      let text = "";
      response.setEncoding("utf8").on("data", (part) => (text += part)).on("end", () => done({ status: response.statusCode ?? 0, text }));
    });
    request.on("error", failed).end(body);
  });

test("a choice travels from the page to the command line", async () => {
  const top = await mkdtemp(join(tmpdir(), "iui-choose-"));
  const folder = join(top, "choose");
  const cli = async (...args: string[]) => {
    const { output, code } = await runCli(["page", ...args, "--folder", folder, "--json"]);
    return { code, output, data: code === 0 ? JSON.parse(output) : undefined };
  };
  try {
    assert.equal((await cli("choose", "--open", "no")).code, 1);
    await mkdir(folder);
    await writeFile(join(folder, "choices.json"), JSON.stringify(list({ familiar: { name: "Usual", idea: "The usual." } })));
    await writeFile(join(folder, "one.html"), "<h1>one</h1>");
    await writeFile(join(top, "secret.html"), "secret");
    await symlink(join(top, "secret.html"), join(folder, "leak.html")).catch(() => {});
    const { data } = await cli("choose", "--open", "no");
    const { url, missing } = data as { url: string; missing: string[] };
    assert.equal(missing.length, 2);
    const { host, origin } = new URL(url);
    const answer = (value: object, headers: Record<string, string> = {}) => ask(`${url}answer`, { method: "POST", headers: { "content-type": "application/json", origin, ...headers }, body: JSON.stringify(value) });

    assert.equal((await ask(url)).status, 200);
    assert.deepEqual(Object.keys(JSON.parse((await ask(`${url}status`)).text).files), ["one"]);
    assert.equal((await ask(`${url}files/one.html`)).text, "<h1>one</h1>");
    for (const path of ["files/leak.html", "files/choices.json", "files/state.json", "files/..%2fsecret.html", "files/nothing.html", "files/"]) assert.equal((await ask(url + path)).status, 404, path);
    assert.equal((await ask(url, { path: "/" })).status, 404);
    assert.equal((await ask(url, { headers: { host: "example.com" } })).status, 403);
    const pick = { round: 1, action: "pick", id: "one", note: "warmer" };
    assert.equal((await answer(pick, { origin: "https://example.com" })).status, 403);
    assert.equal((await answer(pick, { origin: "null" })).status, 403);
    assert.equal((await answer(pick, { host: `${host}0` })).status, 403);
    assert.equal((await answer(pick, { "content-type": "text/plain" })).status, 415);
    assert.equal((await answer({ ...pick, id: "nothing" })).status, 400);
    assert.equal((await answer({ ...pick, note: "x".repeat(20_000) })).status, 413);
    assert.equal((await answer({ ...pick, round: 2 })).status, 409);
    for (const path of ["round", "close"]) assert.equal((await ask(url + path, { method: "POST", headers: { origin } })).status, 403);
    assert.deepEqual((await cli("answer", "--wait", "0.1")).data, { status: "waiting" });

    assert.equal((await answer({ round: 1, action: "others", note: " louder " })).status, 204);
    assert.equal((await answer(pick)).status, 409);
    assert.deepEqual((await cli("answer")).data, { status: "others", note: "louder" });
    assert.equal(((await cli("choose", "--open", "no")).data as { url: string }).url, url);
    assert.deepEqual((await cli("answer", "--wait", "0.1")).data, { status: "waiting" });

    const waiting = cli("answer", "--wait", "20");
    assert.equal((await answer({ ...pick, round: 2 })).status, 204);
    const { data: chosen } = await waiting;
    assert.deepEqual([chosen.status, chosen.id, chosen.name, chosen.note], ["chosen", "one", "Direction one", "warmer"]);
    assert.match(chosen.preview, /one\.html$/);
    assert.equal(await readFile(join(folder, ".gitignore"), "utf8"), "*\n");
    assert.match((await cli("close")).output, /closed/);
    assert.match((await cli("close")).output, /no page was open/);
    // What was chosen stays known after the page is gone.
    assert.equal((await cli("answer")).data.status, "chosen");
  } finally {
    await cli("close");
    await rm(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
