import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiError } from "../src/core/index.ts";
import { IuiClipNode, IuiRasterSurface, IuiStage } from "../src/scene2d/index.ts";
import { type IuiClipOptions, IuiVectorClip } from "../src/vector/index.ts";

const near = (actual: number, expected: number, tolerance: number) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

/** Every fixture here was written by hand for these tests. */
const fixed = (k: unknown) => ({ a: 0, k });
const eased = { o: { x: [0], y: [0] }, i: { x: [1], y: [1] } };
const moving = (...keys: [number, unknown][]) => ({ a: 1, k: keys.map(([t, s]) => ({ t, s: Array.isArray(s) ? s : [s], ...eased })) });
const place = (more = {}) => ({ a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), ...more });
const rect = (x: number, y: number, w: number, h: number, r: unknown = fixed(0)) => ({ ty: "rc", p: fixed([x, y]), s: fixed([w, h]), r });
const fill = (c: unknown = fixed([1, 0, 0]), o: unknown = fixed(100)) => ({ ty: "fl", c, o, r: 1 });
const group = (it: unknown[], transform = {}) => ({ ty: "gr", it: [...it, { ty: "tr", ...place(transform) }] });
const shapes = (items: unknown[], more = {}) => ({ ty: 4, ip: 0, op: 100, st: 0, ks: place(), shapes: items, ...more });
const file = (layers: unknown[], more = {}) => ({ v: "5.9.0", fr: 50, ip: 0, op: 100, w: 40, h: 40, layers, ...more });

function render(source: unknown, frame = 0, options: IuiClipOptions = {}) {
  const clip = new IuiVectorClip(source, options);
  const surface = new IuiRasterSurface(40, 40);
  clip.draw(surface, frame * 20);
  const { data } = surface.pixels();
  let area = 0;
  let [sx, sy] = [0, 0];
  for (let i = 0; i < 1600; i++) {
    const alpha = data[i * 4 + 3]! / 255;
    area += alpha;
    sx += alpha * ((i % 40) + 0.5);
    sy += alpha * (Math.floor(i / 40) + 0.5);
  }
  const at = (x: number, y: number) => [...data.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 4)];
  return { clip, area, x: sx / area, y: sy / area, at };
}

test("reads size, length and markers, and refuses other files", () => {
  const { clip } = render(file([], { ip: 10, op: 60, markers: [{ tm: 20, dr: 10, cm: "intro" }, { tm: 10, cm: '{"name":"loop"}' }, { tm: 35, cm: "name: end\nx: 1" }] }));
  assert.equal(clip.duration, 1000);
  assert.deepEqual(clip.markers.map((m) => m.name), ["intro", "loop", "end"]);
  assert.deepEqual([clip.marker("intro").time, clip.marker("intro").duration], [200, 200]);
  for (const bad of [null, 5, "x", {}, { layers: [] }, file([], { fr: 0 }), file([], { op: 0 })]) {
    assert.throws(() => new IuiVectorClip(bad), IuiError);
  }
});

test("damaged content never throws while drawing", () => {
  const odd = [null, 3, [], {}, { ty: 4 }, { ty: 4, shapes: [null, {}, { ty: "sh" }, { ty: "gr" }, { ty: "gf" }, { ty: "st" }, { ty: "sr" }, { ty: "rp" }] }, { ty: 5 }, { ty: 0, refId: "x" }, { ty: 2 }, { ty: 77 }];
  const { clip } = render(file(odd));
  assert.ok(clip.warnings.length >= 3);
});

test("shapes cover the right area", () => {
  near(render(file([shapes([rect(20, 20, 20, 10), fill()])])).area, 200, 0.5);
  near(render(file([shapes([rect(20, 20, 20, 10, fixed(5)), fill()])])).area, 200 - (4 - Math.PI) * 25, 0.7);
  near(render(file([shapes([{ ty: "el", p: fixed([20, 20]), s: fixed([20, 10]) }, fill()])])).area, Math.PI * 50, 0.7);
  const star = { ty: "sr", sy: 2, p: fixed([20, 20]), pt: fixed(4), r: fixed(0), or: fixed(10), os: fixed(0) };
  near(render(file([shapes([star, fill()])])).area, 200, 0.7);
  const path = { ty: "sh", ks: fixed({ c: true, v: [[0, 0], [10, 0], [10, 10], [0, 10]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] }) };
  near(render(file([shapes([path, fill()])])).area, 100, 0.5);
});

test("transforms nest and parents move their children", () => {
  const child = shapes([group([rect(0, 0, 4, 4), fill()], { p: fixed([5, 0]) })], { ind: 2, parent: 1 });
  const parent = { ty: 3, ind: 1, ip: 0, op: 1, ks: place({ p: fixed([20, 20]), r: fixed(90), s: fixed([200, 200]), o: fixed(0) }) };
  const { x, y, area } = render(file([child, parent]), 50);
  near(area, 64, 0.5);
  near(x, 20, 0.05);
  near(y, 30, 0.05);
  const loop = [shapes([rect(5, 5, 4, 4), fill()], { ind: 1, parent: 2 }), { ty: 3, ind: 2, parent: 1, ks: place() }];
  near(render(file(loop)).area, 16, 0.3);
});

test("positive skew leans the top to the right", () => {
  const { at } = render(file([shapes([rect(0, 0, 10, 20), fill()], { ks: place({ p: fixed([20, 20]), sk: fixed(30), sa: fixed(0) }) })]));
  assert.ok(at(28, 11)[3]! > 200 && at(12, 11)[3]! === 0 && at(11, 28)[3]! > 200);
});

test("keys ease, hold and follow curved routes at even speed", () => {
  const box = [rect(0, 0, 4, 4), fill()];
  const at = (p: unknown, frame: number) => render(file([shapes(box, { ks: place({ p }) })]), frame);
  near(at(moving([0, [10, 10]], [50, [30, 10]]), 25).x, 20, 0.05);
  near(at(moving([0, [10, 10]], [50, [30, 10]]), 90).x, 30, 0.05);
  const hold = { a: 1, k: [{ t: 0, s: [10, 10], h: 1 }, { t: 50, s: [30, 10] }] };
  near(at(hold, 49).x, 10, 0.05);
  near(at(hold, 50).x, 30, 0.05);
  const legacy = { a: 1, k: [{ t: 0, s: [10, 10], e: [30, 10], ...eased }, { t: 50 }] };
  near(at(legacy, 25).x, 20, 0.05);
  near(at(legacy, 60).x, 30, 0.05);
  const bent = { a: 1, k: [{ t: 0, s: [10, 30], to: [0, -11.046], ti: [-11.046, 0], ...eased }, { t: 50, s: [30, 10] }] };
  const middle = at(bent, 25);
  near(Math.hypot(middle.x - 30, middle.y - 30), 20, 0.1);
  near(middle.x, 30 - Math.SQRT1_2 * 20, 0.1);
  near(at({ s: true, x: moving([0, 10], [50, 30]), y: fixed(20) }, 25).x, 20, 0.05);
});

test("trimming starts where the format says and wraps round", () => {
  const ring = { ty: "el", p: fixed([20, 20]), s: fixed([24, 24]) };
  const line = { ty: "st", c: fixed([0, 0, 1]), o: fixed(100), w: fixed(2), lc: 1, lj: 1 };
  const trim = (s: number, e: number, o = 0, m = 1) => ({ ty: "tm", s: fixed(s), e: fixed(e), o: fixed(o), m });
  const quarter = render(file([shapes([ring, line, trim(0, 25)])]));
  near(quarter.area, (Math.PI * 24 * 2) / 4, 0.5);
  assert.ok(quarter.x > 20 && quarter.y < 20);
  const wrapped = render(file([shapes([ring, line, trim(0, 25, -45)])]));
  near(wrapped.x, 20, 0.1);
  assert.ok(wrapped.y < 12);
  assert.equal(render(file([shapes([ring, line, trim(40, 40)])])).area, 0);
  const dash = (x: number) => ({ ty: "sh", ks: fixed({ c: false, v: [[x, 20], [x + 10, 20]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }) });
  const together = render(file([shapes([dash(5), dash(25), line, trim(0, 50, 0, 2)])]));
  near(together.area, 20, 0.3);
  near(together.x, 10, 0.1);
  near(render(file([shapes([dash(5), dash(25), line, trim(0, 50)])])).x, 17.5, 0.1);
});

test("paint reaches earlier shapes only and repeaters copy them", () => {
  const { area } = render(file([shapes([rect(5, 5, 4, 4), fill(), rect(30, 30, 4, 4)])]));
  near(area, 16, 0.3);
  const copies = { ty: "rp", c: fixed(3), o: fixed(0), m: 1, tr: place({ p: fixed([10, 0]), so: fixed(100), eo: fixed(50) }) };
  const repeated = render(file([shapes([rect(5, 5, 4, 4), fill(), copies])]));
  near(repeated.area, 16 * (1 + 0.75 + 0.5), 0.5);
  near(repeated.at(25, 5)[3]!, 128, 2);
  const late = render(file([shapes([rect(5, 5, 4, 4), copies, fill()])]));
  near(late.area, 48, 0.5);
});

test("the first layer is on top and layers end before their last frame", () => {
  const [top, below] = [shapes([rect(20, 20, 10, 10), fill()], { op: 50 }), shapes([rect(20, 20, 20, 20), fill(fixed([0, 1, 0]))])];
  assert.deepEqual(render(file([top, below]), 49).at(20, 20), [255, 0, 0, 255]);
  assert.deepEqual(render(file([top, below]), 50).at(20, 20), [0, 255, 0, 255]);
  assert.deepEqual(render(file([top, below]), 100).at(20, 20), [0, 255, 0, 255]);
  assert.equal(render(file([{ ...below, hd: true }])).area, 0);
});

test("nested compositions shift, stretch, remap and never recurse", () => {
  const inner = { id: "c", layers: [shapes([rect(0, 20, 4, 4), fill()], { ks: place({ p: moving([0, [0, 0]], [50, [30, 0]]) }) })] };
  const nested = (more = {}) => file([{ ty: 0, refId: "c", ip: 0, op: 100, st: 0, w: 40, h: 40, ks: place(), ...more }], { assets: [inner] });
  near(render(nested(), 25).x, 15, 0.1);
  near(render(nested({ st: 10 }), 35).x, 15, 0.1);
  near(render(nested({ sr: 2 }), 50).x, 15, 0.1);
  near(render(nested({ tm: fixed(0.5) }), 3).x, 15, 0.1);
  const self = { id: "c", layers: [{ ty: 0, refId: "c", ks: place() }, shapes([rect(9, 9, 4, 4), fill()])] };
  const cut = render(file([{ ty: 0, refId: "c", ks: place(), ip: 0, op: 100 }], { assets: [self] }));
  near(cut.area, 16, 0.3);
  assert.ok(cut.clip.warnings.some((warning) => warning.includes("contains itself")));
});

test("masks add, cut, intersect and invert", () => {
  const square = (x: number, mode: string, more = {}) => ({
    mode,
    inv: false,
    o: fixed(100),
    pt: fixed({ c: true, v: [[x, 10], [x + 10, 10], [x + 10, 20], [x, 20]], i: Array(4).fill([0, 0]), o: Array(4).fill([0, 0]) }),
    ...more,
  });
  const area = (...masksProperties: unknown[]) => render(file([{ ty: 1, sw: 40, sh: 40, sc: "#f00", ip: 0, op: 100, ks: place(), masksProperties }])).area;
  near(area(square(5, "a")), 100, 1);
  near(area(square(5, "a"), square(10, "a")), 150, 1);
  near(area(square(5, "s")), 1500, 2);
  near(area(square(5, "a"), square(10, "s")), 50, 1);
  near(area(square(5, "a"), square(10, "i")), 50, 1);
  near(area(square(5, "a"), square(10, "f")), 100, 1);
  near(area(square(5, "a", { inv: true })), 1500, 2);
  near(area(square(5, "a", { o: fixed(50) })), 50, 1);
  near(area(square(5, "n")), 1600, 1);
});

test("mattes use the layer above or a named one, and the source stays unseen", () => {
  const base = shapes([rect(20, 20, 20, 20), fill()], { tt: 1 });
  const source = (more = {}) => shapes([rect(20, 20, 6, 6), fill(fixed([1, 1, 1]))], { td: 1, ...more });
  near(render(file([source(), base])).area, 36, 0.5);
  near(render(file([source(), { ...base, tt: 2 }])).area, 400 - 36, 0.7);
  near(render(file([{ ...base, tp: 9 }, shapes([]), source({ ind: 9 })])).area, 36, 0.5);
  const gray = shapes([rect(20, 20, 6, 6), fill(fixed([0.5, 0.5, 0.5]))], { td: 1 });
  near(render(file([gray, { ...base, tt: 3 }])).area, 18, 0.7);
});

test("gradients blend colour and alpha stops from different places", () => {
  const paint = { ty: "gf", o: fixed(100), s: fixed([0, 0]), e: fixed([40, 0]), t: 1, g: { p: 2, k: fixed([0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0.5, 0, 1, 1]) } };
  const { at } = render(file([shapes([rect(20, 20, 40, 40), paint])]));
  near(at(10, 5)[3]!, 255 * (1 - 10.5 / 20), 3);
  near(at(20, 5)[3]!, 0, 8);
  near(at(39, 5)[2]!, 252, 4);
});

test("theme slots recolour and old files keep their colours", () => {
  const themed = file([shapes([rect(20, 20, 20, 20), fill({ a: 0, k: [1, 0, 0], sid: "brand" } as unknown)])], { slots: { brand: { p: { a: 0, k: [0, 1, 0] } } } });
  assert.deepEqual(render(themed).at(20, 20), [0, 255, 0, 255]);
  assert.deepEqual(render(themed, 0, { slots: { brand: "#0000ff" } }).at(20, 20), [0, 0, 255, 255]);
  const old = file([shapes([rect(20, 20, 20, 20), fill(fixed([255, 0, 0]))])], { v: "4.1.0" });
  assert.deepEqual(render(old).at(20, 20), [255, 0, 0, 255]);
});

test("scripts in a file are reported and never run", () => {
  const p = { ...fixed([20, 20]), x: "globalThis.hacked = true" };
  const { clip, x } = render(file([shapes([rect(0, 0, 4, 4), fill()], { ks: place({ p }) })]));
  near(x, 20, 0.05);
  assert.ok(clip.warnings.some((warning) => warning.includes("never run")));
  assert.equal("hacked" in globalThis, false);
});

test("text draws from letter shapes and aligns", () => {
  const block = { c: true, v: [[0, 0], [50, 0], [50, -50], [0, -50]], i: Array(4).fill([0, 0]), o: Array(4).fill([0, 0]) };
  const chars = [{ ch: "A", fFamily: "Demo", style: "Bold", w: 60, data: { shapes: [group([{ ty: "sh", ks: fixed(block) }])] } }];
  const fonts = { list: [{ fName: "Demo-Bold", fFamily: "Demo", fStyle: "Bold" }] };
  const layer = (j: number) => ({ ty: 5, ip: 0, op: 100, ks: place({ p: fixed([20, 20]) }), t: { d: { k: [{ t: 0, s: { t: "AA\rA", f: "Demo-Bold", s: 10, j, fc: [1, 0, 0], lh: 12 } }] }, a: [] } });
  const left = render(file([layer(0)], { chars, fonts }));
  near(left.area, 75, 0.5);
  near(left.x, (22.5 + 28.5 + 22.5) / 3, 0.1);
  near(render(file([layer(2)], { chars, fonts })).x, 20 + (-3.5 + 2.5 - 0.5) / 3, 0.1);
  const plain = new IuiStage({ width: 40, height: 40 });
  plain.add(new IuiClipNode({ source: new IuiVectorClip(file([layer(1)], { fonts })) }));
  assert.match(plain.toSvg(), /font-weight="700"/);
});

const block = { c: true, v: [[0, 0], [50, 0], [50, -50], [0, -50]], i: Array(4).fill([0, 0]), o: Array(4).fill([0, 0]) };
const letters = {
  chars: ["A", "B", "C", "D"].map((ch) => ({ ch, fFamily: "Demo", style: "Bold", w: 50, data: { shapes: [group([{ ty: "sh", ks: fixed(block) }])] } })),
  fonts: { list: [{ fName: "Demo-Bold", fFamily: "Demo", fStyle: "Bold" }] },
};
const words = (t: string, a: unknown[], more: { p?: unknown; m?: unknown; masks?: unknown[]; j?: number } = {}) =>
  file([{ ty: 5, ip: 0, op: 100, ks: place({ p: fixed([10, 20]) }), masksProperties: more.masks, t: { d: { k: [{ t: 0, s: { t, f: "Demo-Bold", s: 10, j: more.j ?? 0, fc: [1, 0, 0], lh: 12 } }] }, a, p: more.p, m: more.m } }], letters);

test("letters move, fade and change colour one after the other", () => {
  const animator = (a: object, s: object) => ({ a, s: { t: 0, ...s } });
  const half = render(words("ABCD", [animator({ o: fixed(0) }, { s: fixed(0), e: fixed(50) })]));
  near(half.area, 50, 0.5);
  near(half.x, 10 + 15, 0.1);
  // The edge of the range goes through the second letter and takes half of it.
  near(render(words("ABCD", [animator({ o: fixed(0) }, { s: fixed(0), e: fixed(37.5) })])).area, 62.5, 0.7);
  near(render(words("ABCD", [animator({ o: fixed(0) }, { s: moving([0, 0], [100, 100]) })]), 50).area, 50, 0.7);
  const index = render(words("ABCD", [animator({ fc: fixed([0, 0, 1]) }, { r: 2, s: fixed(1), e: fixed(2) })]));
  assert.deepEqual([index.at(12, 17), index.at(17, 17), index.at(22, 17)], [[255, 0, 0, 255], [0, 0, 255, 255], [255, 0, 0, 255]]);
  // By words, without counting the gap between them.
  const word = render(words("AB CD", [animator({ p: fixed([0, 10]) }, { b: 3, r: 2, s: fixed(1), e: fixed(2) })]));
  near(word.y, 17.5 + 5, 0.1);
  near(render(words("AB", [animator({ s: fixed([200, 200]) }, {})])).area, 150, 1.5);
  near(render(words("AB", [animator({ s: fixed([200, 200]) }, {})], { m: { g: 4, a: fixed([0, 0]) } })).area, 200, 1);
  near(render(words("AB", [animator({ t: fixed(500) }, {})])).x, (12.5 + 22.5) / 2, 0.1);
  near(render(words("AB", [animator({ t: fixed(500) }, {})], { j: 2 })).x, 10 - 2.5, 3);
  const ramp = (sh: number) => render(words("ABCD", [animator({ o: fixed(0) }, { sh })]));
  near(ramp(2).area, 50, 0.7);
  assert.ok(ramp(2).x < 20 && ramp(3).x > 20);
  // Mixed up, but always the same.
  const mixed = () => render(words("ABCD", [animator({ o: fixed(0) }, { rn: 1, e: fixed(50) })])).x;
  assert.equal(mixed(), mixed());
  assert.deepEqual(half.clip.warnings, []);
});

test("text follows a line", () => {
  const line = (v: number[][]) => ({ mode: "n", pt: fixed({ c: false, v, i: v.map(() => [0, 0]), o: v.map(() => [0, 0]) }) });
  const down = render(words("AB", [], { p: { m: 0, f: fixed(0), l: fixed(0), r: fixed(0), p: fixed(1), a: fixed(0) }, masks: [line([[0, -15], [0, 15]])] }));
  near(down.area, 50, 0.5);
  near(down.x, 12.5, 0.1);
  near(down.y, 10, 0.1);
  const upright = render(words("AB", [], { p: { m: 0, p: fixed(0), f: fixed(4) }, masks: [line([[0, -15], [0, 15]])] }));
  near(upright.x, 10, 0.1);
  near(upright.y, 11.5, 0.2);
  const wide = render(words("AB", [], { p: { m: 0, a: fixed(1) }, masks: [line([[0, 0], [20, 0]])] }));
  near(wide.x, 20, 0.1);
});

test("effects blur, shade, tint and fill a layer", () => {
  const effect = (ty: number, ...values: unknown[]) => ({ ty, en: 1, ef: values.map((v) => ({ v: fixed(v) })) });
  const box = (...ef: unknown[]) => render(file([{ ty: 1, sw: 10, sh: 10, sc: "#f00", ip: 0, op: 100, ks: place({ p: fixed([10, 10]) }), ef }]));
  const blurred = box(effect(29, 5, 1, 0));
  near(blurred.area, 100, 1);
  assert.ok(blurred.at(8, 15)[3]! > 5 && blurred.at(15, 8)[3]! > 5);
  const sideways = box(effect(29, 5, 2, 0));
  assert.ok(sideways.at(8, 15)[3]! > 5 && sideways.at(15, 8)[3] === 0);
  const shadow = box(effect(25, [0, 0, 1], 255, 90, 15, 0));
  assert.deepEqual([shadow.at(15, 15), shadow.at(30, 15)], [[255, 0, 0, 255], [0, 0, 255, 255]]);
  assert.deepEqual(box(effect(21, 0, 0, [0, 1, 0], 0, 0, 0, 1)).at(15, 15), [0, 255, 0, 255]);
  near(box(effect(21, 0, 0, [0, 1, 0], 0, 0, 0, 0.5)).area, 50, 0.5);
  assert.deepEqual(box(effect(20, [0, 0, 0], [0, 0, 1], 100)).at(15, 15).map((value) => Math.round(value / 10)), [0, 0, 5, 26]);
  assert.deepEqual(box({ ...effect(29, 9), en: 0 }).at(8, 15), [0, 0, 0, 0]);
  assert.deepEqual([...box(effect(24, 1)).clip.warnings], ["the levels effect is not shown"]);
  assert.deepEqual([...box(effect(5, 1)).clip.warnings], []);
});

test("masks grow and shapes are merged", () => {
  const square = { mode: "a", o: fixed(100), pt: fixed({ ...block, v: [[10, 10], [20, 10], [20, 20], [10, 20]] }) };
  const masked = (x: number) => render(file([{ ty: 1, sw: 40, sh: 40, sc: "#f00", ip: 0, op: 100, ks: place(), masksProperties: [{ ...square, x: fixed(x) }] }]));
  near(masked(5).area, 100 + 4 * 50 + Math.PI * 25, 1);
  near(masked(-2).area, 36, 0.5);
  near(masked(-9).area || 0, 0, 0.1);
  assert.deepEqual(masked(3).clip.warnings, []);
  const merged = (mm: number) => render(file([shapes([rect(15, 20, 20, 10), rect(25, 20, 20, 10), { ty: "mm", mm }, fill()])]));
  near(merged(2).area, 300, 0.5);
  near(merged(3).area, 100, 0.5);
  // The lower one stays.
  near(merged(3).x, 30, 0.1);
  near(merged(4).area, 100, 0.5);
  near(merged(5).area, 200, 0.5);
  near(render(file([shapes([rect(20, 20, 10, 10), { ty: "op", a: fixed(5), lj: 1, ml: fixed(4) }, fill()])])).area, 400, 0.5);
});

test("missing pictures are listed and can be supplied", () => {
  const source = file([{ ty: 2, refId: "img", ip: 0, op: 100, ks: place() }], { assets: [{ id: "img", w: 2, h: 2, u: "pics/", p: "a.png" }] });
  assert.deepEqual(render(source).clip.images, [{ id: "img", address: "pics/a.png", width: 2, height: 2 }]);
  const pixels = { width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 255, 255]) };
  near(render(source, 0, { images: { img: pixels } }).area, 4, 0.1);
});

test("a clip node plays through a timeline, by marker and backwards", () => {
  const source = new IuiVectorClip(file([], { markers: [{ tm: 25, dr: 50, cm: "part" }] }));
  const node = new IuiClipNode({ source });
  const whole = node.timeline({ speed: 2 });
  assert.equal(whole.totalDuration, 1000);
  whole.seek(500);
  assert.equal(node.time, 1000);
  const part = node.timeline({ marker: "part", repeat: Infinity });
  part.seek(1250);
  assert.equal(node.time, 750);
  const back = node.timeline({ from: 2000, to: 0 });
  back.seek(500);
  assert.equal(node.time, 1500);
  assert.throws(() => new IuiClipNode().timeline(), IuiError);
});
