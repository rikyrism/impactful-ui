import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runCli } from "../scripts/commands.ts";
import * as iui from "../src/index.ts";

/** Cases that once went wrong in drawing, export, plots and the audit. */

const stage = (...children: iui.IuiNode[]) => new iui.IuiStage({ width: 100, height: 100 }).add(...children) as iui.IuiStage;
const at = ({ width, data }: iui.IuiPixels, x: number, y: number) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
const near = (actual: number, expected: number, tolerance: number) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const found = (path: string, text: string, more: Record<string, string> = {}) =>
  iui.iuiAudit([{ path, text }, ...Object.entries(more).map(([name, content]) => ({ path: name, text: content }))]).findings.map(({ rule }) => rule);

test("a gif frame that uncovers pixels wipes the one before", () => {
  const frame = (right: number): iui.IuiPixels => ({ width: 2, height: 1, data: new Uint8ClampedArray([right ? 255 : 0, 0, right ? 0 : 255, 255, 255, 0, 0, right]) });
  const bytes = new iui.IuiGifWriter(2, 1).add(frame(255), 100).add(frame(0), 100).add(frame(0), 100).finish();
  const disposals: number[] = [];
  for (let i = 0; i < bytes.length - 3; i++) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4) disposals.push((bytes[i + 3]! >> 2) & 7);
  assert.deepEqual(disposals, [2, 1]);
  assert.throws(() => new iui.IuiGifWriter(2, 1, { repeat: 0.4 }), iui.IuiError);
});

test("palettes keep flat colours that lie close together", () => {
  const data = new Uint8ClampedArray(400 * 4);
  for (let i = 0; i < 400; i++) data.set(i < 200 ? [248, 249, 250, 255] : i < 320 ? [255, 255, 255, 255] : [i % 256, (i * 7) % 256, (i * 13) % 256, 255], i * 4);
  const few = new iui.IuiPaletteBuilder().add({ width: 400, height: 1, data }).build({ colors: 16 }).map(String);
  assert.ok(few.includes("248,249,250") && few.includes("255,255,255"));
  const two = new iui.IuiPaletteBuilder().add({ width: 320, height: 1, data: data.slice(0, 320 * 4) }).build();
  assert.deepEqual(two.map(String).sort(), ["248,249,250", "255,255,255"]);
});

test("all outputs agree on odd paints, blends and scales", () => {
  const rect = (options: ConstructorParameters<typeof iui.IuiRect>[0]) => new iui.IuiRect({ width: 100, height: 100, ...options });
  const from = { x: 0, y: 0 };
  const fade: iui.IuiPaint = { type: "linear", from, to: { x: 100, y: 0 }, stops: [{ at: 0, color: "#f00" }, { at: 1, color: "rgb(0 0 0 / 0)" }] };
  near(at(stage(rect({ fill: fade })).toPixels(), 50, 50)[0]!, 127, 3);
  const flat: iui.IuiPaint = { type: "linear", from, to: from, stops: [{ at: 0, color: "#f00" }, { at: 1, color: "#00f" }] };
  assert.deepEqual(at(stage(rect({ fill: flat })).toPixels(), 5, 5), [0, 0, 255, 255]);
  assert.match(stage(rect({ fill: flat })).toSvg(), /fill="#0000ff"/);
  const group = new iui.IuiGroup({ clip: iui.iuiRectPath({ x: 0, y: 0, width: 50, height: 50 }) }).add(rect({ fill: "#0f0", blend: "multiply" }));
  assert.deepEqual(at(stage(rect({ fill: "#f00" }), group).toPixels(), 10, 10), [0, 255, 0, 255]);
  assert.match(stage(new iui.IuiGroup({ scale: 50_000 }).add(new iui.IuiRect({ width: 0.0012, height: 0.0012, fill: "#000" }))).toSvg(), /0\.0012/);
  assert.doesNotMatch(new iui.IuiStage({ width: 1, height: 1, label: "a\u0008b" }).toSvg(), /\u0008/);
});

test("picking respects the transform of the stage", () => {
  const box = new iui.IuiRect({ width: 20, height: 20, fill: "#000" });
  const moved = stage(box);
  moved.x = 50;
  assert.equal(moved.pick({ x: 60, y: 10 }), box);
  assert.equal(moved.pick({ x: 10, y: 10 }), null);
});

test("empty pictures are passed over", () => {
  const empty = new iui.IuiImage({ source: { width: 0, height: 0, data: new Uint8ClampedArray() }, width: 10, height: 10 });
  assert.doesNotMatch(stage(empty).toSvg(), /<image/);
});

test("strokes cover what a browser covers", () => {
  const dots = iui.iuiStrokeOutline(iui.iuiReadPath("M0 0L30 30").path, { paint: "#000", width: 4, cap: "square", dash: [0, 20] });
  assert.equal(dots.length, 3);
  assert.ok(dots[0]!.some(({ x, y }) => Math.abs(x) < 1e-9 && Math.abs(Math.abs(y) - 2 * Math.SQRT2) < 1e-9));
  const loop = iui.iuiStrokeOutline(iui.iuiReadPath("M0 0H10V10H0Z").path, { paint: "#000", width: 2, dash: [6, 3], dashOffset: 3 });
  const plain = iui.iuiStrokeOutline(iui.iuiReadPath("M0 0H10V10H0Z").path, { paint: "#000", width: 2 });
  assert.ok(loop.length > 0 && plain.length === 8);
  const lens = new iui.IuiPathShape({ path: "M50 100Q100 40 150 100Q100 160 50 100Z", stroke: "#000", strokeWidth: 20, join: "miter", miterLimit: 10 });
  assert.ok(lens.localBounds()!.x < 35);
});

test("lines break only where they may, and fast", () => {
  const options = { maxWidth: 80, measure: (text: string) => text.length * 10 };
  const font = { family: "x", size: 10 };
  assert.deepEqual(iui.iuiLayoutText("aaa 10\u00a0km", font, options).map(({ text }) => text), ["aaa", "10\u00a0km"]);
  const long = iui.iuiLayoutText("a".repeat(100_000), font, options);
  assert.deepEqual([long.length, long[0]!.text.length, long.at(-1)!.text.length], [12_500, 8, 8]);
  assert.equal(new iui.IuiText({ text: "\n".repeat(200_000) }).localBounds()!.width, 0);
});

test("integrals end, and say when there is none", () => {
  near(iui.iuiIntegrate(Math.exp, 0, 30) / (Math.exp(30) - 1), 1, 1e-9);
  near(iui.iuiIntegrate((x) => Math.floor(x), 0, 3.5), 4.5, 1e-6);
  for (const [f, from, to] of [[Math.sqrt, -1, 1], [(x: number) => 1 / x, -1, 2], [(x: number) => 1 / x ** 2, -1, 1]] as const) {
    assert.ok(Number.isNaN(iui.iuiIntegrate(f, from, to)));
  }
  near(iui.iuiDerivative(Math.log)(0.001), 1000, 0.01);
});

test("areas follow the function, and poles are no zeros", () => {
  const plane = { x: iui.iuiLinearScale([-5, 5], [0, 100]), y: iui.iuiLinearScale([0, 5], [100, 0]) };
  const spot = (x: number, y: number) => ({ x: plane.x.toRange(x)!, y: plane.y.toRange(y)! });
  const dome = iui.iuiPlotArea(plane, (x) => Math.sqrt(1 - x * x) + 2, -5, 5);
  assert.deepEqual([dome.contains(spot(-2, 0.5)), dome.contains(spot(0, 1))], [false, true]);
  const bowl = iui.iuiPlotArea(plane, (x) => x * x, -5, 5);
  assert.deepEqual([bowl.contains(spot(4.8, 3)), bowl.contains(spot(1, 3))], [true, false]);
  const between = iui.iuiPlotArea(plane, () => 4, 4, -4, (x) => 2 + x / 10);
  assert.deepEqual([between.contains(spot(0, 3)), between.contains(spot(0, 1))], [true, false]);
  const curve = iui.iuiPlotImplicit(plane, (x, y) => y - 1 / (x - 0.013));
  assert.ok(curve.nearest(spot(0.013, 2.5))!.distance > 3);
});

test("expressions check their length and their values", () => {
  assert.throws(() => iui.iuiParseExpression("x+".repeat(5000) + "x"), /parts/);
  assert.throws(() => iui.iuiParseExpression("log(8, 2)"), /takes 1 value/);
  assert.equal(iui.iuiParseExpression("max(1, x, 3)")(7), 7);
});

test("signs that belong together stay together", () => {
  assert.deepEqual(iui.iuiSplitTokens("👨‍👩‍👧👍🏽🇮🇩 x+1"), ["👨‍👩‍👧", "👍🏽", "🇮🇩", " ", "x", "+", "1"]);
  assert.deepEqual(iui.iuiSplitTokens("می‌خواهم"), ["می‌خواهم"]);
});

test("a long chain is still a tree", () => {
  const nodes = Array.from({ length: 20_000 }, (_, i) => `n${i}`);
  const spots = iui.iuiTreeLayout({ nodes, edges: nodes.slice(1).map((name, i): [string, string] => [nodes[i]!, name]) }, "n0", { layerGap: 1 });
  assert.deepEqual(spots.get("n19999"), { x: 0, y: 19_999 });
});

test("several views share a camera, and sprites grow with their group", () => {
  const camera = new iui.IuiCamera();
  let changes = 0;
  for (let i = 0; i < 2; i++) camera.onChange(() => changes++);
  camera.x = 5;
  assert.equal(changes, 2);
  const width = (group: number, own: number) => {
    const sprite = new iui.IuiSprite({ content: new iui.IuiRect({ width: 20, height: 20, fill: "#000" }), scale: own });
    const view = new iui.IuiSpaceView({ width: 100, height: 100, children: [new iui.IuiSpaceGroup({ scale: group }).add(sprite)] });
    const { data } = stage(view).toPixels();
    let covered = 0;
    for (let i = 3; i < data.length; i += 4) covered += data[i]! / 255;
    return Math.round(Math.sqrt(covered));
  };
  assert.deepEqual([width(1, 1), width(2, 1), width(1, 2)], [20, 40, 40]);
});

test("vector clips round corners and survive nested bombs", () => {
  const layer = (extra: object) => ({ ip: 0, op: 10, st: 0, ks: {}, ...extra });
  const shapes = [{ ty: "rc", p: { k: [50, 50] }, s: { k: [80, 80] }, r: { k: 0 } }, { ty: "rd", r: { k: 30 } }, { ty: "fl", c: { k: [1, 0, 0] }, o: { k: 100 } }];
  const rounded = new iui.IuiVectorClip({ w: 100, h: 100, fr: 10, ip: 0, op: 10, layers: [layer({ ty: 4, shapes })] });
  const pixels = stage(new iui.IuiClipNode({ source: rounded })).toPixels();
  assert.deepEqual([at(pixels, 11, 11)[3], at(pixels, 50, 50)[3]], [0, 255]);
  const assets = Array.from({ length: 22 }, (_, i) => ({ id: `${i}`, layers: i === 21 ? [] : [0, 1].map(() => layer({ ty: 0, refId: `${i + 1}`, w: 1, h: 1 })) }));
  const bomb = new iui.IuiVectorClip({ w: 1, h: 1, fr: 1, ip: 0, op: 10, assets, layers: [layer({ ty: 0, refId: "0", w: 1, h: 1 })] });
  assert.match(bomb.warnings.join(), /more than/);
});

test("the audit stays silent about what it cannot know", () => {
  const silent: [string, string][] = [
    ["a.html", '<button><svg aria-hidden="true"></svg> Save</button><button><b></b>Save</button>'],
    ["a.tsx", 'const A = ({ label }) => <><button><Icon/> Save</button><button><Trans id="x"/></button><button><svg aria-hidden="true"/>{label}</button></>;'],
    ["a.vue", "<template><button><slot /></button><button><BaseLabel :text='t' /></button></template>"],
    ["a.tsx", 'const A = () => <><Label htmlFor="mail">Mail</Label><input id="mail"/><Label>Name<input/></Label></>;'],
    ["a.ts", "type X = Array<input>;"],
    ["a.html", '<button hidden></button><template id="row"><button><b></b></button></template>'],
    ["a.css", ".s{border:1px solid}.s:focus-within{border-color:#06f}.s input{outline:none}"],
    ["a.tsx", 'const A = () => <div className="focus-within:ring-2"><input aria-label="s" className="outline-none"/></div>;'],
    ["a.css", ".a{transition:var(--t)}.b{transition:-webkit-transform .1s}.c{transition:inherit}.d{transition:0s}.e{transition:unset}"],
    ["a.scss", ".a{transition:$move}"],
    ["a.css", ":root{--fast:120ms}.card{transition:transform var(--fast)}"],
    ["a.css", ":root{--ink:#111;--paper:#fff}.footer-dark{--ink:#eee}p{color:var(--ink);background:var(--paper)}"],
    ["a.scss", ".a{background:url(//cdn.x/y.png)}\n.b{transition:transform .5s}\n@media (prefers-reduced-motion:reduce){.b{transition:none}}"],
  ];
  for (const [path, text] of silent) assert.deepEqual(found(path, text), [], text);
  assert.deepEqual(found("b.css", ".btn{outline:none}", { "a.css": ":focus-visible{outline:2px solid}" }), []);
  assert.deepEqual(found("card.css", ".card{transition:transform var(--iui-time-slow)}", { "theme.css": iui.iuiThemeCss({ accent: "#0f766e" }) }), []);
});

test("the audit still sees what is wrong", () => {
  const loud: [string, string, string][] = [
    ["a.html", '<button><svg><path d="M0 0"/></svg></button>', "control-name"],
    ["a.tsx", "const A = () => <button><svg/></button>;", "control-name"],
    ["a.tsx", "const A = () => <Card><input/></Card>;", "field-label"],
    ["a.css", ".a{transition:.3s}", "transition-all"],
    ["a.css", ":root{--slow:.4s}.card{transition:transform var(--slow)}", "motion-unguarded"],
    ["a.css", ":root{--ink:#111;--paper:#fff}[data-theme=dark]{--ink:#333;--paper:#222}p{color:var(--ink);background:var(--paper)}", "contrast-text"],
    ["a.html", "<style>.a{background:url(data:image/png;base64,AA//BB==)}\n.b:focus{outline:none}</style>", "focus-hidden"],
  ];
  for (const [path, text, rule] of loud) assert.ok(found(path, text).includes(rule), `${rule}: ${text}`);
});

test("the audit gets through hostile files", () => {
  const cases: [string, string][] = [
    ["a.css", `/* iui-allow contrast-text${" ".repeat(50_000)}x */`],
    ["a.css", `.a{transition:x cubic-bezier(${" ".repeat(50_000)})}`],
    ["a.css", `${"a ".repeat(20_000)}{color:red}`],
    ["a.css", `${":hover".repeat(10_000)}{opacity:1}`],
    ["a.css", "a{".repeat(20_000)],
    ["a.tsx", "<a {".repeat(20_000)],
    ["a.tsx", "styled(".repeat(10_000)],
    ["a.html", "<button>".repeat(5_000)],
  ];
  for (const [path, text] of cases) {
    const start = performance.now();
    found(path, text);
    const took = performance.now() - start;
    assert.ok(took < 3000, `${text.slice(0, 30)} took ${took}ms`);
  }
});

test("the command line reads clips, names missing content and refuses nonsense", async () => {
  const folder = await mkdtemp(join(tmpdir(), "iui-cases-"));
  const file = (name: string) => join(folder, name);
  try {
    await writeFile(file("clip.json"), JSON.stringify({ w: 10, h: 10, fr: 10, ip: 0, op: 10, layers: [] }));
    await writeFile(file("bad.json"), "{");
    await writeFile(file("scene.mjs"), `export default ({ IuiStage, IuiText, IuiTimeline }) => {
      const stage = new IuiStage({ width: 20, height: 10 });
      const text = new IuiText({ text: "hi", opacity: 0 });
      stage.add(text);
      return { stage, timeline: new IuiTimeline({ repeat: 2 }).to(text, { opacity: 1 }, { duration: 200 }) };
    };`);
    assert.match((await runCli(["vector", "clip", file("clip.json")])).output, /10 by 10, 1000ms/);
    assert.match((await runCli(["export", "gif", file("scene.mjs"), "--out", file("a.gif"), "--fps", "10"])).output, /not drawn outside a browser: text/);
    await runCli(["export", "sprites", file("scene.mjs"), "--out", folder, "--fps", "10"]);
    assert.match(await readFile(file("sprite.css"), "utf8"), /600ms steps\(6\)/);
    for (const args of [
      ["vector", "clip", file("bad.json")],
      ["export", "gif", file("scene.mjs"), "--out", file("a.mp4")],
      ["export", "gif", file("scene.mjs"), "--out", file("a.gif"), "--scale", "0"],
      ["export", "sprites", file("scene.mjs"), "--out", folder, "--columns", "2.5"],
      ["spatial3d", "layout", "grid", "--count", "2", "--columns", "0"],
      ["spatial3d", "layout", "toString", "--count", "2"],
      ["craft", "theme", "--radius", "-5"],
      ["math-anim", "integrate", "1/x", "--from", "-1", "--to", "2"],
    ]) assert.equal((await runCli(args)).code, 1, args.join(" "));
  } finally {
    await rm(folder, { recursive: true });
  }
});
