import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkPages, formatChecks } from "../scripts/check-page.ts";
import { findChrome } from "../scripts/chrome.ts";
import { runCli } from "../scripts/commands.ts";

const page = (body: string, style = "") => `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>x</title><style>body{margin:0;font:16px/1.5 sans-serif;color:#222;background:#fff}button{min-height:40px}.hidden{position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap}${style}</style>${body}</html>`;
const PAGES: Record<string, string> = {
  "/bad": page(
    `<h1>Bad</h1><button id=dead>Dead</button><button id=buy onclick="fetch('/buy',{method:'POST'}).catch(()=>{})">Buy</button>
    <button id=open onclick="m.hidden=!m.hidden">Menu</button><div id=m hidden><button id=inner>Inner</button></div>
    <button id=boom onclick="nope()">Boom</button><button id=small style="min-height:0;height:16px;width:16px;padding:0" onclick="this.dataset.a=1">x</button>
    <div style="position:relative;width:200px"><button id=under onclick="this.textContent=1">Under</button><i style="position:absolute;inset:0"></i></div>
    <div class=o><span>Some text here</span><span>Another text there</span></div><p style="width:90px;overflow:hidden;white-space:nowrap">This is cut off here</p><p style="color:#bbb">Faint words</p>
    <a href="#nowhere">Nowhere</a> <a href="/missing">Missing</a><img src="/none.png" alt="A pot" width=50 height=50><div style="width:700px">Wide</div><div style="height:2200px"></div><p>The end</p>`,
    ".o{position:relative;height:60px}.o span{position:absolute;left:10px;top:10px}",
  ),
  "/good": page(
    `<p style="position:sticky;top:0;background:#fff">Sticky</p><h1 style="line-height:.9">A long title that wraps on phones and stays readable</h1><p class=hidden>Only heard</p><p>And only seen</p>
    <button aria-pressed=true>All</button><button aria-pressed=false onclick="this.setAttribute('aria-pressed',true)">New</button><button onclick="navigator.clipboard.writeText('x')">Copy</button>
    <button id=draw>Draw</button><canvas id=c width=100 height=50></canvas><button onclick="if(!confirm('Sure?'))this.dataset.no=1">Ask</button><button disabled>Off</button>
    <details>Loose<summary>More</summary><p>Inside</p></details><a href="#end">End</a><p id=end>The end.</p><script>draw.onclick=()=>c.getContext('2d').fillRect(0,0,50,50)</script>`,
  ),
};

test("a page on another computer is only looked at when asked to", async () => {
  await assert.rejects(checkPages(["https://example.com/"], { widths: [360], click: true, changes: false }), /not on this computer/);
  await assert.rejects(checkPages(["localhost"], { widths: [360], click: true, changes: false }), /not an address/);
  assert.equal((await runCli(["check", "http://localhost:1/", "--width", "10"])).code, 1);
  assert.equal((await runCli(["check"])).code, 1);
});

// The hosted machines without Linux take minutes to start a browser.
const canRun = findChrome() !== undefined && (!process.env.CI || process.platform === "linux");
test("flaws of a page are found by using it", { skip: canRun ? false : "no browser", timeout: 120_000 }, async () => {
  const changes: string[] = [];
  const server = createServer((request, response) => {
    if (request.method !== "GET") changes.push(request.url ?? "");
    const content = PAGES[request.url ?? ""];
    response.writeHead(content ? 200 : 404, { "content-type": "text/html" }).end(content ?? "no");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const out = await mkdtemp(join(tmpdir(), "iui-check-"));
  try {
    const at = `http://localhost:${(server.address() as AddressInfo).port}`;
    const [bad, good] = await checkPages([`${at}/bad`, `${at}/good`], { widths: [1000, 360], out, click: true, changes: false });
    assert.deepEqual(good!.findings, []);
    const of = (rule: string) => bad!.findings.filter((one) => one.rule === rule);
    const names = of("nothing-happens").map(({ detail, views }) => `${detail} ${views.sort().join()}`).sort();
    assert.deepEqual(names, ['button#boom "Boom" 1000 light,360 light', 'button#dead "Dead" 1000 light,360 light', 'button#inner "Inner" 1000 light,360 light']);
    for (const [rule, text] of [["page-error", /nope is not defined/], ["file-missing", /none\.png/], ["link-broken", /404 .*\/missing/], ["link-leads-nowhere", /#nowhere/], ["image-missing", /A pot/], ["control-covered", /Under.* lies under i/], ["text-overlaps", /Some text here/], ["text-cut-off", /This is cut off/], ["text-hard-to-read", /Faint words/], ["control-small", /16 by 16/], ["screen-empty", /from about/]] as const) {
      // How far an empty stretch reaches depends on the width.
      assert.equal(of(rule).length, rule === "screen-empty" ? 2 : 1, `${rule}: ${JSON.stringify(of(rule))}`);
      assert.match(of(rule)[0]!.detail, text);
    }
    assert.deepEqual(of("page-too-wide")[0]!.views.sort(), ["360 dark", "360 light"]);
    assert.deepEqual([bad!.held, changes], [[`POST ${at}/buy`], []]);
    assert.equal(bad!.shots.length, 4);
    assert.equal(bad!.shots.every((path) => existsSync(path)), true);
    assert.match(formatChecks([bad!, good!]), /2 pages checked: \d+ errors/);
  } finally {
    server.close();
    server.closeAllConnections();
    await rm(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
