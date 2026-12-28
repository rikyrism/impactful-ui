import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../scripts/commands.ts";
import { pageStart } from "../scripts/page-start.ts";
import { iuiAudit } from "../src/craft/index.ts";

test("the first page passes its own audit, for any accent and name", () => {
  for (const accent of ["#0f766e", "#fde047", "#111111", "#ffffff"]) {
    const files = pageStart({ name: 'Bread & "Butter" <b>', accent });
    const { findings } = iuiAudit(Object.entries(files).map(([path, text]) => ({ path, text })));
    assert.deepEqual(findings.map(({ rule, file, detail }) => `${rule} ${file} ${detail}`), []);
    assert.equal(files["index.html"]!.includes("<b>"), false);
  }
});

test("the first page is written once and never over other files", async () => {
  const folder = await mkdtemp(join(tmpdir(), "iui-page-"));
  try {
    const out = join(folder, "site");
    assert.equal((await runCli(["page", "start", "--out", out, "--name", "Harbour"])).code, 0);
    assert.match(await readFile(join(out, "index.html"), "utf8"), /<title>Harbour<\/title>/);
    const again = await runCli(["page", "start", "--out", out]);
    assert.equal(again.code, 1);
    assert.match(again.output, /exists already/);
    assert.equal((await runCli(["page", "start"])).code, 1);
  } finally {
    await rm(folder, { recursive: true });
  }
});

const audit = (path: string, text: string) => {
  const { findings, unusedWaivers, waived } = iuiAudit([{ path, text }]);
  return { rules: findings.map(({ rule }) => rule), unused: unusedWaivers.length, waived };
};

test("only real comments make an exception", () => {
  const bad = '<img src="a.png">';
  assert.deepEqual(audit("a.html", "<p>x</p><pre><code>/* iui-allow layer-race: an example */</code></pre>"), { rules: [], unused: 0, waived: 0 });
  assert.equal(audit("a.html", `<pre>iui-allow all: shown</pre>\n${bad}`).rules.length > 0, true);
  assert.equal(audit("a.html", `<!-- iui-allow all: a reason -->\n${bad}`).rules.length, 0);
  assert.equal(audit("a.html", `<pre>x</pre><!-- iui-allow all: a reason --><pre>y</pre>\n${bad}`).rules.length, 0);
  const style = (note: string) => `<style>\n${note}\n.a { z-index: 99999; }\n</style>`;
  assert.equal(audit("a.html", style("/* iui-allow layer-race: above a widget */")).waived, 1);
  assert.equal(audit("a.tsx", 'const a = <p>{"iui-allow all: shown"}</p>;').unused, 0);
  assert.equal(audit("a.tsx", `const a = <div>don't {/* iui-allow all: it's fine */}\n<img src="a.png" /></div>;`).waived > 0, true);
});

test("tags in plain strings are no page", () => {
  assert.deepEqual(audit("a.js", 'const s = "<html><video autoplay></video></html>";').rules, []);
  assert.deepEqual(audit("a.ts", "const s = '<img src=\"a.png\">', t = \"it's <img>\";").rules, []);
  // Everything that does become a page is still looked at.
  const named = audit("a.html", '<img src="a.png">').rules;
  assert.equal(named.length > 0, true);
  for (const code of ['const a = <p title="x">Don\'t <img src="a.png" /> can\'t</p>;', 'const a = <p>"Quoted" <img src="a.png" /> \'text\'</p>;', 'const a = b ? "x" : <img src="a.png" />;', 'el.innerHTML = `<img src="a.png" />`;'])
    assert.deepEqual(audit("a.tsx", code).rules, named, code);
});
