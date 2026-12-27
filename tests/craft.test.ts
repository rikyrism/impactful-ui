import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiRandom, iuiFormatColor, iuiParseColor, iuiToOklch } from "../src/core/index.ts";
import { readCss } from "../src/craft/css-reader.ts";
import {
  IUI_AUDIT_RULES,
  IUI_DURATIONS,
  type IuiAuditConfig,
  IuiMotionGuard,
  iuiAudit,
  iuiAuditExitCode,
  iuiAuditToAnnotations,
  iuiAuditToSarif,
  iuiContrast,
  iuiCreatePalette,
  iuiFormatAudit,
  iuiFormatContrast,
  iuiMatchPath,
  iuiReadAuditConfig,
  iuiReadableColor,
  iuiThemeCss,
  iuiTypeScale,
} from "../src/craft/index.ts";

const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test("contrast matches known pairs and layers see-through ink", () => {
  near(iuiContrast("#000", "#fff"), 21, 1e-9);
  near(iuiContrast("#767676", "#fff"), 4.54, 0.005);
  near(iuiContrast("#fff", "#f00"), 3.998, 0.005);
  near(iuiContrast("rgb(0 0 0 / 0.5)", "#fff"), iuiContrast("#808080", "#fff"), 0.03);
  assert.equal(iuiFormatContrast(4.4999), "4.49:1");
});

test("readable colours reach the ratio and keep their hue", () => {
  const random = new IuiRandom(1);
  for (let i = 0; i < 300; i++) {
    const pick = () => ({ r: random.next(), g: random.next(), b: random.next(), a: 1 });
    const [ink, ground] = [pick(), pick()];
    const fixed = iuiReadableColor(ink, ground);
    const written = iuiParseColor(iuiFormatColor(fixed));
    const best = Math.max(iuiContrast("#000", ground), iuiContrast("#fff", ground));
    assert.ok(iuiContrast(written, ground) >= Math.min(4.5, best) - 1e-9);
    const [, before, hueBefore] = iuiToOklch(ink);
    const [, after, hueAfter] = iuiToOklch(fixed);
    if (before > 0.05 && after > 0.05) near(Math.abs(((hueBefore - hueAfter + 540) % 360) - 180), 0, 12);
  }
});

test("palettes are readable for any brand colour in both looks", () => {
  for (const accent of ["#0f766e", "#ffeb3b", "#111111", "#ffffff", "#7c3aed", "oklch(0.7 0.2 30)"]) {
    for (const scheme of ["light", "dark"] as const) {
      const p = iuiCreatePalette({ accent, scheme });
      for (const ground of [p.page, p.surface, p.raised]) {
        for (const ink of [p.ink, p.inkMuted, p.positive, p.caution, p.negative]) assert.ok(iuiContrast(ink, ground) >= 4.5, `${accent} ${scheme} ${ink} on ${ground}`);
        for (const line of [p.accent, p.focus, p.lineStrong]) assert.ok(iuiContrast(line, ground) >= 3, `${accent} ${scheme} ${line} on ${ground}`);
      }
      assert.ok(iuiContrast(p.accentInk, p.accent) >= 4.5);
      for (const [ink, tint] of [[p.positive, p.positiveTint], [p.caution, p.cautionTint], [p.negative, p.negativeTint]] as const) assert.ok(iuiContrast(ink, tint) >= 4.5);
    }
  }
});

test("the theme passes its own audit and type never gets tiny", () => {
  const css = iuiThemeCss({ accent: "#e11d48" });
  const report = iuiAudit([{ path: "theme.css", text: css }]);
  assert.deepEqual(report.findings, []);
  assert.match(css, /--iui-ease-snappy: (?:cubic-bezier|linear)\(/);
  assert.match(css, /--iui-ink-muted/);
  assert.ok(iuiTypeScale({ down: 8 }).every(({ size }) => size >= 11));
  assert.ok(IUI_DURATIONS.instant < IUI_DURATIONS.broad);
});

test("the motion guard follows the device until someone chooses", () => {
  const listeners = new Set<() => void>();
  const query = { matches: false, addEventListener: (_: string, f: () => void) => listeners.add(f), removeEventListener: (_: string, f: () => void) => listeners.delete(f) };
  const guard = new IuiMotionGuard(() => query as unknown as MediaQueryList);
  let calls = 0;
  const stop = guard.onChange(() => calls++);
  assert.equal(guard.plan("move").run, true);
  query.matches = true;
  for (const listener of listeners) listener();
  assert.equal(calls, 1);
  assert.deepEqual([guard.plan("move").run, guard.plan("progress").run, guard.plan("drag").inertia, guard.plan("entrance").maxDuration], [false, true, false, 150]);
  guard.choice = "full";
  assert.equal(guard.isReduced, false);
  for (const listener of listeners) listener();
  assert.equal(calls, 2);
  stop();
  assert.equal(listeners.size, 0);
  assert.equal(new IuiMotionGuard().isReduced, false);
});

test("the css reader handles nesting, strings, comments and broken input", () => {
  const { rules, keyframes } = readCss(`/* a { color: red } */
.a, .b { color: red; &:hover { color: blue } .c { margin: 0 } @media (width > 1px) { top: 0 } }
@media print { .d { content: "};{"; background: url(data:image/png;base64,a;b) } }
@keyframes spin { from { left: 0 } to { left: 1px } }
@font-face { font-size: 1px }
.e { color: green !important }`);
  assert.deepEqual(rules.map((rule) => rule.selectors.join()), [".a,.b", ".a:hover,.b:hover", ".a .c,.b .c", ".a,.b", ".d", ".e"]);
  assert.deepEqual(rules[3]!.conditions, ["@media (width > 1px)"]);
  assert.equal(rules[4]!.declarations[0]!.value, '"};{"');
  assert.equal(rules[4]!.declarations[1]!.value, "url(data:image/png;base64,a;b)");
  assert.deepEqual([rules[5]!.declarations[0]!.important, rules[5]!.line], [true, 6]);
  assert.equal(keyframes[0]!.declarations.length, 2);
  const random = new IuiRandom(7);
  const pieces = ["{", "}", ";", ":", '"', "'", "(", ")", "/*", "*/", "@media x", ".a", "color", "\n", "#{", "${", "\\", "&", ","];
  for (let i = 0; i < 2000; i++) {
    const text = Array.from({ length: 30 }, () => random.pick(pieces)).join("");
    iuiAudit([{ path: "a.scss", text }, { path: "a.html", text: `<style>${text}</style><p ${text}>` }, { path: "a.tsx", text: `<div className={${text}}>\`${text}` }]);
  }
});

/** For every rule: something it must find, and something close by that it must leave alone. */
const CASES: Record<string, { file?: string; bad: string[]; good: string[] }> = {
  "contrast-text": {
    bad: [".a{color:#999;background:#fff}", ":root{--ink:#aaa;--bg:#fff}.a{color:var(--ink);background:var(--bg)}", ".a{color:var(--none, #bbb);background-color:white}"],
    good: [".a{color:#8a8a8a;background:#fff;font-size:32px}", ".a{color:var(--unknown);background:#fff}", ".a{color:#eee;background:url(x.png)}", ".a{color:#eee;background:rgb(0 0 0 / .5)}", ".a:disabled{color:#aaa;background:#fff}", ".a{color:#eee}"],
  },
  "focus-hidden": {
    bad: ["button:focus{outline:none}", "*{outline:0}", ".btn{outline:none}"],
    good: ["button:focus{outline:none;box-shadow:0 0 0 2px red}", "button{outline:none}button:focus-visible{outline:2px solid}", "a:focus:not(:focus-visible){outline:none}", ".card{outline:none}", "h1:focus{outline:none}", "input{outline:none}:focus-visible{outline:2px solid red}"],
  },
  "motion-unguarded": {
    bad: ["@keyframes in{from{transform:translateY(9px)}}.a{animation:in 1s}", ".a{transition:transform .4s}", "html{scroll-behavior:smooth}"],
    good: [".a{transition:opacity .4s}", ".a{transition:transform .15s}", ".a{transition:transform .4s}@media (prefers-reduced-motion:reduce){.a{transition:none}}", "@keyframes f{from{opacity:0}}.a{animation:f 1s}"],
  },
  "text-tiny": { bad: [".a{font-size:9px}", ".a{font-size:.6rem}"], good: [".a{font-size:12px}", "sup{font-size:9px}", ".a{font-size:.5em}", ".a{font-size:var(--x)}"] },
  "field-zooms-page": { bad: ["input{font-size:14px}"], good: ["input{font-size:16px}", "@media (pointer:fine){input{font-size:14px}}"] },
  "target-small": { bad: ["button{width:18px;height:18px}", ".icon-button{width:1rem;height:1rem}"], good: ["button{width:32px;height:18px}", "button{width:18px;height:18px;padding:8px}", "button{width:18px;height:18px}button::after{inset:-9px}", ".dot{width:8px;height:8px}", ".button-arrow{width:16px;height:8px}"] },
  "hover-only": { bad: [".a:hover .menu{display:block}"], good: [".a:hover .menu,.a:focus-within .menu{display:block}", ".a:hover .menu{display:block}.a:focus-within .menu{display:block}", ".a:hover{opacity:1}"] },
  "hover-shifts": { bad: [".a{color:red}.a:hover{font-weight:700}", ".a{color:red}.a:hover{border:1px solid}"], good: [".a{border:1px solid transparent}.a:hover{border:1px solid red}", ".a:hover{color:red}", ".a:hover{padding:4px}"] },
  "motion-layout": { bad: [".a{transition:width .2s}", "@keyframes g{to{height:9px}}"], good: [".a{transition:transform .1s}", ".a{transition:grid-template-rows .2s}"] },
  "transition-all": { bad: [".a{transition:all .2s}", ".a{transition:.2s}"], good: [".a{transition:color .2s}", ".a{transition:none}"] },
  "motion-slow": { bad: [".btn{transition:color .8s}"], good: [".btn{transition:color .15s}", ".hero{transition:opacity .8s}"] },
  "motion-overshoot": { bad: [".a{transition:opacity .2s cubic-bezier(.3,1.6,.6,1)}", ".a{animation:bounceIn 1s}"], good: [".a{transition:opacity .2s cubic-bezier(.22,1,.36,1)}", ".a{--e:cubic-bezier(.3,1.6,.6,1)}"] },
  "motion-from-nothing": { bad: ["@keyframes pop{from{transform:scale(0)}}"], good: ["@keyframes pop{from{transform:scale(.96)}}", "@keyframes ripple{from{transform:scale(0)}}"] },
  "pulsing-dot": { bad: [".dot{width:8px;height:8px;border-radius:50%;animation:pulse 2s infinite}"], good: [".dot{width:8px;height:8px;border-radius:50%}", ".box{width:80px;height:80px;border-radius:50%;animation:pulse 2s infinite}"] },
  "gradient-text": { bad: [".a{background:linear-gradient(red,blue);-webkit-background-clip:text}"], good: [".a{background:linear-gradient(red,red);background-clip:text}", ".a{background:linear-gradient(red,blue)}", ".a{background:linear-gradient(#eee,#999);background-clip:text;animation:shine 1s infinite}"] },
  "violet-gradient": { bad: [".a{background:linear-gradient(#6366f1,#a855f7)}"], good: [".a{background:linear-gradient(#0ea5e9,#22c55e)}", ".a{background:linear-gradient(var(--a),var(--b))}", ".a{background:#a855f7}"] },
  "colored-glow": { bad: [".a{box-shadow:0 0 20px #00f}"], good: [".a{box-shadow:0 4px 20px rgb(0 0 0 / .2)}", ".a:focus{box-shadow:0 0 8px #00f}", ".a{box-shadow:0 0 0 3px #00f}"] },
  "hard-shadow": { bad: [".a{box-shadow:6px 6px 0 #000}"], good: [".a{box-shadow:0 1px 0 #ccc}", ".a{box-shadow:0 0 0 4px #000}"] },
  "edge-stripe": { bad: [".a{border-radius:8px;border-left:4px solid #f00}"], good: [".a{border-left:4px solid #f00}", ".a{border-radius:8px;border-left:4px solid #ccc}", "blockquote{border-radius:8px;border-left:4px solid #f00}", ".a{border-radius:8px;border-left:4px solid var(--x)}"] },
  "grid-backdrop": { bad: [".a{background-image:linear-gradient(#eee 1px,transparent 1px),linear-gradient(90deg,#eee 1px,transparent 1px);background-size:20px 20px}"], good: [".chart{background-image:linear-gradient(#eee 1px,transparent 1px),linear-gradient(90deg,#eee 1px,transparent 1px);background-size:20px 20px}", ".a{background-image:linear-gradient(red,blue);background-size:20px}"] },
  "spacing-monotone": { bad: [Array.from({ length: 12 }, (_, i) => `.a${i}{padding:16px}`).join("")], good: [Array.from({ length: 12 }, (_, i) => `.a${i}{padding:${[4, 8, 16, 32][i % 4]}px}`).join(""), ".a{padding:16px}"] },
  "tracking-odd": { bad: ["p{letter-spacing:.1em}", "h1{letter-spacing:-.09em}"], good: ["p{letter-spacing:.1em;text-transform:uppercase}", "h1{letter-spacing:-.03em}"] },
  "leading-tight": { bad: ["p{line-height:1.1}"], good: ["p{line-height:1.6}", "h1{line-height:1.1}", "p{line-height:1.1;font-size:32px}"] },
  "text-justified": { bad: ["p{text-align:justify}"], good: ["p{text-align:justify;hyphens:auto}"] },
  "layer-race": { bad: [".a{z-index:99999}"], good: [".a{z-index:600}"] },
  "page-language": { file: "a.html", bad: ["<html><body></body></html>"], good: ['<html lang="id"></html>', "<p>x</p>"] },
  "page-zoom-blocked": { file: "a.html", bad: ['<meta name="viewport" content="width=device-width, user-scalable=no">'], good: ['<meta name="viewport" content="width=device-width, initial-scale=1">'] },
  "image-text": { file: "a.tsx", bad: ['const a = <img src="x.png" />;'], good: ['<img src="x.png" alt="" />', "<img src={x} {...props} />", "const a = x < img && y;", '// <img src="x">'] },
  "image-source": { file: "a.html", bad: ['<img alt="x" src="">', '<img alt="x">'], good: ['<img alt="x" src="a.png">', '<img alt="x" :src="url">'] },
  "control-name": { file: "a.tsx", bad: ["<button><svg /></button>", '<a href="/x"><img src="a" alt="" /></a>'], good: ["<button>{label}</button>", '<button aria-label="Close"><svg /></button>', '<a href="/x"><img src="a" alt="Home" /></a>', "<button><b>Go</b></button>", "<button><Icon /></button>".replace("<Icon />", "{icon}")] },
  "field-label": { file: "a.html", bad: ['<input placeholder="Name">'], good: ['<label for="n">Name</label><input id="n">', "<label>Name <input></label>", '<input type="hidden">', '<input aria-label="Name">'] },
  "click-without-keyboard": { file: "a.tsx", bad: ["<div onClick={go}>Go</div>"], good: ["<button onClick={go}>Go</button>", '<div role="button" tabIndex={0} onClick={go}>Go</div>'] },
  "tab-order": { file: "a.tsx", bad: ["<a tabIndex={3}>x</a>"], good: ["<a tabIndex={-1}>x</a>"] },
  "heading-skip": { file: "a.html", bad: ["<body><h1>a</h1><h3>b</h3></body>"], good: ["<body><h1>a</h1><h2>b</h2><h3>c</h3><h2>d</h2></body>", "<h1>a</h1><h3>b</h3>"] },
  "video-autoplay": { file: "a.html", bad: ['<video autoplay src="a.mp4"></video>'], good: ['<video autoplay muted src="a.mp4"></video>'] },
  "svg-endless": { file: "a.html", bad: ['<svg><animate repeatCount="indefinite"/></svg>'], good: ['<svg><animate repeatCount="1"/></svg>'] },
};

const found = (text: string, path = "a.css", config: IuiAuditConfig = {}) => iuiAudit([{ path, text }], config).findings.map(({ rule }) => rule);

test("every rule finds what it should and spares what it should", () => {
  assert.deepEqual(Object.keys(CASES).sort(), IUI_AUDIT_RULES.map(({ id }) => id).sort());
  for (const [id, { file, bad, good }] of Object.entries(CASES)) {
    for (const text of bad) assert.ok(found(text, file).includes(id), `${id} missed: ${text}`);
    for (const text of good) assert.ok(!found(text, file).includes(id), `${id} was wrong about: ${text}`);
  }
});

test("utility classes, style blocks and tagged templates are read too", () => {
  assert.deepEqual(found('<button className="outline-none">Go</button>', "a.tsx"), ["focus-hidden"]);
  assert.deepEqual(found('<button className="outline-none focus-visible:ring-2">Go</button>', "a.tsx"), []);
  assert.deepEqual(found('<button className={cn("outline-none", x)}>Go</button>', "a.tsx"), []);
  assert.deepEqual(found('<h1 class="bg-gradient-to-r from-indigo-500 to-purple-500 bg-clip-text">a</h1>', "a.html"), ["gradient-text", "violet-gradient"]);
  const vue = iuiAudit([{ path: "a.vue", text: "<template>\n<p>a</p>\n</template>\n<style>\n.a { font-size: 8px }\n</style>" }]);
  assert.equal(vue.findings[0]!.line, 5);
  const styled = iuiAudit([{ path: "a.ts", text: "const a = 1;\nconst B = styled.p`\n  color: ${x};\n  font-size: 8px;\n`;" }]);
  assert.deepEqual([styled.findings[0]!.rule, styled.findings[0]!.line], ["text-tiny", 4]);
  assert.deepEqual(found('<p style="font-size:8px">a</p>', "a.html"), ["text-tiny"]);
});

test("facts from other files count", () => {
  const travel = { path: "a.css", text: ".a{transition:transform 1s}" };
  const calm = { path: "b.css", text: "@media (prefers-reduced-motion: reduce){*{transition:none!important}}" };
  assert.equal(iuiAudit([travel, calm]).findings.length, 0);
  const vars = { path: "v.css", text: ":root{--ink:#111;--bg:#fff}@media (prefers-color-scheme:dark){:root{--ink:#333;--bg:#000}}" };
  const [finding] = iuiAudit([vars, { path: "u.css", text: "p{color:var(--ink);background:var(--bg)}" }]).findings;
  assert.match(finding!.detail, /dark look/);
});

test("waivers silence findings, need reasons and are reported when stale", () => {
  assert.deepEqual(found("/* iui-allow layer-race: sits above a vendor widget */\n.a{z-index:99999}"), []);
  assert.deepEqual(found("/* iui-allow-file layer-race: legacy */\n\n\n.a{z-index:99999}"), []);
  const config = iuiReadAuditConfig({ waivers: [{ rule: "text-tiny", file: "src/**", value: "8px", reason: "legal notice" }], rules: { "layer-race": "off" }, ignore: ["dist"] });
  const report = iuiAudit([{ path: "src/x/a.css", text: ".a{font-size:8px;z-index:99999}.b{font-size:9px}" }, { path: "dist/a.css", text: ".a{font-size:8px}" }], config);
  assert.deepEqual([report.findings.length, report.waived, report.checked, report.unusedWaivers.length], [1, 1, 1, 0]);
  assert.equal(iuiAudit([{ path: "a.css", text: "" }], config).unusedWaivers.length, 1);
  for (const bad of [[], { rule: {} }, { rules: { nope: "off" } }, { waivers: [{ rule: "text-tiny" }] }, { waivers: [{ rule: "x", reason: "y" }] }]) assert.throws(() => iuiReadAuditConfig(bad));
  assert.ok(iuiMatchPath("src/a/b.css", "src/**/*.css") && iuiMatchPath("src/b.css", "src/**/*.css") && !iuiMatchPath("lib/b.css", "src/**") && !iuiMatchPath("src/a/b.css", "src/*.css"));
});

test("reports have the right exit code and escape what they quote", () => {
  const advisory = iuiAudit([{ path: "a.css", text: ".a{z-index:99999}" }]);
  assert.equal(iuiAuditExitCode(advisory), 0);
  const bad = iuiAudit([{ path: "a,b.html", text: '<img src="\u001b[31mx%\n">' }]);
  assert.equal(iuiAuditExitCode(bad), 2);
  assert.ok(!iuiFormatAudit(bad).includes("\u001b"));
  assert.match(iuiAuditToAnnotations(bad), /^::error file=a%2Cb\.html,line=1,title=image-text::.*%25%0A/);
  const sarif = iuiAuditToSarif(bad) as { runs: { results: { level: string }[]; tool: { driver: { rules: unknown[] } } }[] };
  assert.equal(sarif.runs[0]!.results[0]!.level, "error");
  assert.equal(sarif.runs[0]!.tool.driver.rules.length, 1);
});
