import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiError, IuiRandom } from "../src/core/index.ts";
import {
  IuiAxes,
  IuiNumber,
  IuiStepText,
  iuiAnglePath,
  iuiAreaBars,
  iuiArrowPath,
  iuiBracePath,
  iuiCircleLayout,
  iuiDerivative,
  iuiFieldArrows,
  iuiFollowField,
  iuiFormatNumber,
  iuiFormatPi,
  iuiFormatPower,
  iuiIntegrate,
  iuiLayeredLayout,
  iuiLinearScale,
  iuiLogScale,
  iuiMappedGrid,
  iuiMatchTokens,
  iuiNiceStep,
  iuiPlotArea,
  iuiPlotFunction,
  iuiPlotImplicit,
  iuiPlotParametric,
  iuiSplitTokens,
  iuiSpringLayout,
  iuiStepDecimals,
  iuiStreamlines,
  iuiTangentLine,
  iuiTicks,
  iuiTreeLayout,
} from "../src/math-anim/index.ts";
import { IuiStage } from "../src/scene2d/index.ts";
import { IuiTimeline } from "../src/timeline/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const plane = (x: [number, number], y: [number, number], size = 200) => ({ x: iuiLinearScale(x, [0, size]), y: iuiLinearScale(y, [size, 0]) });
const measure = (text: string, font: { size: number }) => text.length * font.size * 0.5;

test("scales go both ways and log scales refuse zero", () => {
  const line = iuiLinearScale([-2, 6], [0, 400]);
  assert.equal(line.toRange(0), 100);
  assert.equal(line.toDomain(100), 0);
  assert.equal(line.toRange(NaN), null);
  const log = iuiLogScale([0.01, 1000], [0, 500]);
  near(log.toRange(1)!, 200);
  near(log.toDomain(300), 10, 1e-9);
  assert.equal(log.toRange(0), null);
  log.ticks().forEach((value, i) => near(value, 10 ** (i - 2), 1e-9));
  assert.throws(() => iuiLogScale([0, 10], [0, 1]), IuiError);
  assert.throws(() => iuiLinearScale([1, 1], [0, 1]), IuiError);
});

test("ticks are exact, include zero and never drift", () => {
  assert.deepEqual(iuiTicks(-0.3, 0.3, 0.1), [-0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3]);
  assert.deepEqual(iuiTicks(0.5, 3.2, 1), [1, 2, 3]);
  assert.equal(iuiTicks(0, 100, 0.1)[333], 33.3);
  assert.deepEqual([iuiNiceStep(10, 8), iuiNiceStep(1, 8), iuiNiceStep(730, 8)], [2, 0.2, 100]);
  assert.deepEqual([iuiStepDecimals(0.25), iuiStepDecimals(1e-5), iuiStepDecimals(20)], [2, 5, 0]);
  assert.throws(() => iuiTicks(0, 1e9, 1), IuiError);
});

test("numbers read well", () => {
  assert.equal(iuiFormatNumber(1234567.891, { decimals: 2, group: "," }), "1,234,567.89");
  assert.equal(iuiFormatNumber(-0.001, { decimals: 2 }), "0.00");
  assert.equal(iuiFormatNumber(0, { sign: true, decimals: 1 }), "+0.0");
  assert.equal(iuiFormatNumber(-5, { unit: "%", prefix: "$" }), "−$5%");
  assert.equal(iuiFormatNumber(1.005, { decimals: 2 }), "1.01");
  assert.equal(iuiFormatNumber(-Infinity), "−∞");
  assert.deepEqual([1000, 0.01, 1].map((n) => iuiFormatPower(n)), ["10³", "10⁻²", "10⁰"]);
  assert.deepEqual([0, Math.PI, -Math.PI / 2, (3 * Math.PI) / 4, 1].map(iuiFormatPi), ["0", "π", "−π/2", "3π/4", "1.00"]);
});

test("graphs stay close to the true function", () => {
  const p = plane([-3, 3], [-2, 2]);
  for (const f of [Math.sin, (x: number) => Math.sin(9 * x), (x: number) => x * x - 1, Math.abs]) {
    const path = iuiPlotFunction(p, f);
    assert.equal(path.subpaths.length, 1);
    for (let x = -3; x <= 3; x += 0.0137) {
      const at = { x: p.x.toRange(x)!, y: p.y.toRange(f(x))! };
      if (at.y < 0 || at.y > 200) continue;
      assert.ok(path.nearest(at)!.distance < 0.6, `gap ${path.nearest(at)!.distance} at ${x}`);
    }
  }
});

test("graphs break at poles, jumps and undefined places", () => {
  const p = plane([-5, 5], [-5, 5]);
  assert.equal(iuiPlotFunction(p, (x) => 1 / x).subpaths.length, 2);
  assert.equal(iuiPlotFunction(p, Math.tan).subpaths.length, 5);
  assert.equal(iuiPlotFunction(p, Math.floor).subpaths.length, 10);
  const root = iuiPlotFunction(p, Math.sqrt);
  near(root.bounds()!.x, 100, 0.05);
  const { x: right } = iuiPlotFunction(p, Math.log).bounds()!;
  assert.ok(right > 100 && right < 101);
  assert.equal(iuiPlotFunction(p, () => NaN).isEmpty, true);
});

test("implicit and parametric circles close and hold their area", () => {
  const p = plane([-2, 2], [-2, 2]);
  const area = Math.PI * 50 * 50;
  const implicit = iuiPlotImplicit(p, (x, y) => x * x + y * y - 1);
  assert.equal(implicit.subpaths.length, 1);
  assert.equal(implicit.subpaths[0]!.closed, true);
  near(Math.abs(implicit.area()), area, 15);
  near(Math.abs(iuiPlotParametric(p, (t) => ({ x: Math.cos(t), y: Math.sin(t) }), 0, 2 * Math.PI).area()), area, 40);
  const saddle = iuiPlotImplicit(p, (x, y) => x * x - y * y - 0.01);
  assert.equal(saddle.subpaths.length, 2);
});

test("areas, bars and integrals agree", () => {
  const p = plane([0, 4], [0, 4]);
  const f = (x: number) => 1 + Math.sin(x);
  const exact = 4 - Math.cos(4) + 1;
  near(iuiIntegrate(f, 0, 4), exact, 1e-8);
  near(iuiIntegrate((x) => Math.sin(20 * x) ** 2, 0, Math.PI), Math.PI / 2, 1e-7);
  near(Math.abs(iuiPlotArea(p, f, 0, 4).area()) / 2500, exact, 0.01);
  near(Math.abs(iuiPlotArea(p, () => 3, 0, 4, (x) => x / 2).area()) / 2500, 8, 0.01);
  near(iuiAreaBars(p, f, 0, 4, 400, "middle").sum, exact, 1e-4);
  const { boxes } = iuiAreaBars(plane([0, 2], [-2, 2]), () => -1, 0, 2, 2);
  assert.deepEqual(boxes[1], { x: 100, y: 100, width: 100, height: 50, value: -1 });
  near(iuiDerivative(Math.exp)(1), Math.E, 1e-9);
  const { from, to, slope } = iuiTangentLine(p, (x) => x * x, 1, 100)!;
  near(slope, 2, 1e-9);
  near(Math.hypot(to.x - from.x, to.y - from.y), 100);
  near((from.y - to.y) / (to.x - from.x), 2, 1e-6);
});

test("fields turn points and draw arrows the right way", () => {
  const spin = (x: number, y: number) => ({ x: -y, y: x });
  const turned = iuiFollowField(spin, { x: 1, y: 0 }, Math.PI / 2, 40);
  near(turned.x, 0, 1e-6);
  near(turned.y, 1, 1e-6);
  const p = plane([-2, 2], [-2, 2]);
  const arrows = iuiFieldArrows(p, () => ({ x: 0, y: 5 }), 50);
  assert.equal(arrows.length, 16);
  const { p0, p3 } = arrows[0]!.path.curves[0]!;
  assert.ok(p3.y < p0.y);
  const lines = iuiStreamlines(p, spin, { seed: 4 });
  assert.deepEqual(lines.map(String), iuiStreamlines(p, spin, { seed: 4 }).map(String));
  for (const { p0: a } of lines[0]!.curves.slice(0, 1)) {
    const reach = Math.hypot(a.x - 100, a.y - 100);
    for (const { p3: b } of lines[0]!.curves) near(Math.hypot(b.x - 100, b.y - 100), reach, 0.2);
  }
  const grid = iuiMappedGrid(p, [0, -1, 1, 0]);
  assert.equal(grid.subpaths.length, 18);
});

test("marks keep their form at any size", () => {
  assert.equal(iuiArrowPath({ x: 5, y: 5 }, { x: 5, y: 5 }).isEmpty, true);
  assert.equal(iuiArrowPath({ x: 0, y: 0 }, { x: 50, y: 0 }).bounds()!.width, 50);
  for (const width of [1, 40, 300]) {
    const { path, tip } = iuiBracePath({ x: 0, y: 0 }, { x: width, y: 0 }, 10);
    assert.deepEqual([tip.x, tip.y], [width / 2, -10]);
    near(path.bounds()!.width, width, 1e-6);
  }
  const o = { x: 0, y: 0 };
  near(iuiAnglePath(o, { x: 50, y: 0 }, { x: 50, y: 50 }).degrees, 45);
  near(iuiAnglePath(o, { x: 50, y: 0 }, { x: 50, y: 50 }, { reflex: true }).degrees, 315);
  assert.equal(iuiAnglePath(o, { x: 50, y: 0 }, { x: 0, y: 50 }).path.curves.length, 2);
  assert.equal(iuiAnglePath(o, { x: 50, y: 0 }, o).path.isEmpty, true);
});

test("axes zoom through a timeline and their curves follow", () => {
  const axes = new IuiAxes({ xFrom: -1, xTo: 1, yFrom: -1, yTo: 1, width: 100, height: 100, measure, grid: "#eee" });
  const curve = axes.plot((x) => x, { stroke: "#f00" });
  near(curve.outline.length, 100 * Math.SQRT2, 0.01);
  new IuiTimeline().to(axes, { xTo: 3 }, { duration: 100, ease: "linear" }).seek(100);
  near(axes.place(3, 0).x, 100);
  near(axes.read({ x: 0, y: 0 }).y, 1);
  near(curve.outline.nearest({ x: 25, y: 50 })!.distance, 0, 0.01);
  const svg = (new IuiStage({ width: 120, height: 120 }).add(axes) as IuiStage).toSvg();
  assert.match(svg, />−1</);
  axes.xLog = true;
  assert.throws(() => axes.plane, IuiError);
});

test("a number counts up", () => {
  const node = new IuiNumber({ format: { decimals: 1, unit: "%" }, measure });
  new IuiTimeline().to(node, { value: 50 }, { duration: 100, ease: "linear" }).seek(25);
  assert.equal(node.text, "12.5%");
  assert.equal(node.lines[0]!.text, "12.5%");
});

test("tokens split without loss and match in order", () => {
  const random = new IuiRandom(2);
  for (let i = 0; i < 200; i++) {
    const make = () => Array.from({ length: random.int(0, 12) }, () => random.pick(["a", "b", "+", " ", "12", "é"])).join("");
    const [a, b] = [iuiSplitTokens(make()), iuiSplitTokens(make())];
    for (const moves of [true, false]) {
      const links = iuiMatchTokens(a, b, moves);
      assert.deepEqual(links.filter((l) => l.before !== null).map((l) => l.before), a.map((_, k) => k));
      assert.deepEqual(links.filter((l) => l.after !== null).map((l) => l.after!).sort((x, y) => x - y), b.map((_, k) => k));
      for (const { text, before, after } of links) {
        if (before !== null) assert.equal(a[before], text);
        if (after !== null) assert.equal(b[after], text);
      }
      const kept = links.filter((l) => l.before !== null && l.after !== null).map((l) => l.after!);
      if (!moves) assert.deepEqual(kept, [...kept].sort((x, y) => x - y));
    }
  }
  assert.equal(iuiSplitTokens("f(x) = 3.14x²").join(""), "f(x) = 3.14x²");
});

test("text steps slide what stays and fade the rest", () => {
  const node = new IuiStepText({ steps: ["a+b=c", "a=c-b"], size: 10, measure });
  const stage = new IuiStage({ width: 100, height: 40 }).add(node) as IuiStage;
  assert.equal(stage.toSvg().match(/<text/g)!.length, 5);
  node.step = 0.5;
  const middle = stage.toSvg();
  assert.ok(!middle.includes(">+<") && !middle.includes(">-<"));
  assert.ok(middle.includes(">b<"));
  node.step = 1;
  assert.equal(stage.toSvg().match(/<text/g)!.length, 5);
  node.step = 99;
  assert.equal(node.localBounds()!.width, 25);
});

test("trees keep siblings apart and parents centred", () => {
  const random = new IuiRandom(6);
  for (let round = 0; round < 50; round++) {
    const nodes = Array.from({ length: 30 }, (_, i) => `n${i}`);
    const edges = nodes.slice(1).map((name, i): [string, string] => [nodes[random.int(0, i)]!, name]);
    const spots = iuiTreeLayout({ nodes, edges }, "n0", { gap: 10, layerGap: 5 });
    assert.equal(spots.size, 30);
    const rows = new Map<number, number[]>();
    for (const { x, y } of spots.values()) rows.set(y, [...(rows.get(y) ?? []), x]);
    for (const row of rows.values()) row.sort((a, b) => a - b).forEach((x, i) => i > 0 && assert.ok(x - row[i - 1]! >= 10 - 1e-9));
    for (const name of nodes) {
      const xs = edges.filter(([from]) => from === name).map(([, to]) => spots.get(to)!.x);
      if (xs.length > 0) near(spots.get(name)!.x, (Math.min(...xs) + Math.max(...xs)) / 2);
    }
  }
  assert.throws(() => iuiTreeLayout({ nodes: ["a", "b"], edges: [["a", "b"], ["b", "a"]] }, "a"), IuiError);
});

test("layers lead onward, survive loops and avoid crossings", () => {
  const spots = iuiLayeredLayout({ nodes: ["a", "b", "c", "d", "e"], edges: [["a", "b"], ["a", "c"], ["b", "e"], ["c", "d"], ["d", "a"], ["b", "b"]] });
  assert.ok(spots.get("a")!.y < spots.get("b")!.y && spots.get("c")!.y < spots.get("d")!.y);
  const crossed = iuiLayeredLayout({ nodes: ["a", "b", "x", "y"], edges: [["a", "y"], ["b", "x"]] });
  assert.ok((crossed.get("a")!.x - crossed.get("b")!.x) * (crossed.get("y")!.x - crossed.get("x")!.x) > 0);
  assert.throws(() => iuiLayeredLayout({ nodes: ["a"], edges: [["a", "z"]] }), IuiError);
});

test("spring and circle layouts are stable and spread out", () => {
  const data = { nodes: ["a", "b", "c", "d"], edges: [["a", "b"], ["b", "c"], ["c", "d"], ["d", "a"]] as [string, string][] };
  const spots = iuiSpringLayout(data, { seed: 3 });
  assert.deepEqual(spots, iuiSpringLayout(data, { seed: 3 }));
  const gap = (a: string, b: string) => Math.hypot(spots.get(a)!.x - spots.get(b)!.x, spots.get(a)!.y - spots.get(b)!.y);
  assert.ok(gap("a", "b") > 40 && gap("a", "c") > gap("a", "b"));
  near(iuiCircleLayout(["a", "b"], 10).get("b")!.y, 10);
});
