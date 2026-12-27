import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiError, IuiScheduler, iuiManualSource } from "../src/core/index.ts";
import {
  IuiArc,
  IuiEllipse,
  IuiGroup,
  IuiLine,
  type IuiNode,
  IuiPathShape,
  IuiRect,
  IuiStage,
  IuiStar,
  IuiText,
  iuiDraggable,
  iuiGraphemes,
  iuiLayoutText,
} from "../src/scene2d/index.ts";
import { IuiTimeline } from "../src/timeline/index.ts";
import { iuiEllipsePath } from "../src/vector/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const scene = (...children: IuiNode[]) => new IuiStage({ width: 100, height: 100 }).add(...children) as IuiStage;
/** Pretend font in which every character is half an em wide. */
const measure = (text: string, font: { size: number }) => iuiGraphemes(text).length * font.size * 0.5;

test("nodes check their input and keep the tree consistent", () => {
  const rect = new IuiRect({ width: 10, height: 10, scale: 2, name: "r" });
  assert.equal(rect.scaleY, 2);
  assert.throws(() => (rect.x = NaN), IuiError);
  assert.throws(() => rect.assign({ widht: 5 }), IuiError);
  const [a, b] = [new IuiGroup(), new IuiGroup()];
  a.add(rect);
  b.add(rect, a);
  assert.equal(rect.parent, b);
  assert.equal(a.children.length, 0);
  assert.throws(() => a.add(b), IuiError);
  assert.equal(b.find("r"), rect);
  b.insert(rect, 2);
  assert.deepEqual(b.children, [a, rect]);
  rect.remove().remove();
  assert.deepEqual(b.children, [a]);
});

test("coordinates convert through nested transforms", () => {
  const dot = new IuiEllipse({ radius: 5, x: 10 });
  const inner = new IuiGroup({ rotation: 90, x: 50, children: [dot] });
  const outer = new IuiGroup({ scale: 2, y: 7, children: [inner] });
  const at = dot.toWorld({ x: 0, y: 0 });
  near(at.x, 100);
  near(at.y, 27);
  dot.moveToWorld({ x: 0, y: 7 });
  near(dot.toWorld({ x: 0, y: 0 }).x, 0);
  near(dot.toWorld({ x: 0, y: 0 }).y, 7);
  const before = dot.x;
  outer.scaleX = 0;
  dot.moveToWorld({ x: 3, y: 3 });
  assert.equal(dot.x, before);
  assert.equal(dot.toLocal({ x: 0, y: 0 }), null);
});

test("bounds include strokes, transforms and clips", () => {
  const rect = new IuiRect({ width: 10, height: 4, stroke: "#000", strokeWidth: 2, join: "round" });
  assert.deepEqual(rect.localBounds(), { x: -1, y: -1, width: 12, height: 6 });
  rect.rotation = 90;
  near(rect.bounds()!.width, 6);
  const group = new IuiGroup({ children: [new IuiEllipse({ radius: 50, fill: "red" })], clip: iuiEllipsePath(0, 0, 10) });
  near(group.localBounds()!.width, 20, 0.01);
  assert.equal(new IuiGroup().bounds(), null);
  near(new IuiRect({ width: -10, height: 5, fill: "red" }).localBounds()!.x, -10);
});

test("hit tests follow the geometry", () => {
  const ring = new IuiArc({ x: 50, y: 50, radius: 40, innerRadius: 30, closed: true, fill: "red" });
  const line = new IuiLine({ points: [{ x: 0, y: 0 }, { x: 100, y: 100 }], stroke: "red", strokeWidth: 2, hitSlop: 4 });
  const stage = scene(line, ring);
  assert.equal(stage.pick({ x: 85, y: 50 }), ring);
  assert.equal(stage.pick({ x: 53, y: 50 }), line);
  assert.equal(stage.pick({ x: 60, y: 50 }), null);
  ring.interactive = false;
  assert.equal(stage.pick({ x: 85, y: 50 }), null);
  line.trimEnd = 0.1;
  assert.equal(stage.pick({ x: 50, y: 50 }), null);
});

test("a scene renders the same shapes as pixels and as svg", () => {
  const stage = new IuiStage({ width: 40, height: 20, background: "#fff", label: "demo" });
  stage.add(
    new IuiRect({ x: 5, y: 5, width: 10, height: 10, fill: "#f00", radius: 2 }),
    new IuiStar({ x: 30, y: 10, radius: 8, innerRadius: 4, fill: "#00f", stroke: "#000", opacity: 0.5 }),
    new IuiPathShape({ path: "M0 0L5 0", stroke: "#0f0", visible: false }),
  );
  const { data, width, skipped } = stage.toPixels({ scale: 2 });
  assert.equal(width, 80);
  assert.deepEqual(skipped, []);
  assert.deepEqual([...data.slice((20 * 80 + 20) * 4, (20 * 80 + 20) * 4 + 4)], [255, 0, 0, 255]);
  const svg = stage.toSvg();
  assert.match(svg, /<title>demo<\/title>/);
  assert.equal(svg.match(/<path/g)?.length, 3);
  assert.ok(!svg.includes("#00ff00"));
});

test("timelines move nodes directly", () => {
  const dot = new IuiEllipse({ radius: 5, fill: "#000000" });
  const tl = new IuiTimeline({ defaults: { duration: 100, ease: "linear" } });
  tl.to(dot, { x: 50, radius: 10, fill: "#ffffff" });
  tl.seek(50);
  assert.deepEqual([dot.x, dot.radiusX, dot.radiusY], [25, 7.5, 7.5]);
  assert.match(String(dot.fill), /^#/);
  tl.revert();
  assert.deepEqual([dot.x, dot.radius, dot.fill], [0, 5, "#000000"]);
});

test("text wraps, splits long words and keeps emoji whole", () => {
  const font = { family: "x", size: 10 };
  const lines = (text: string, maxWidth: number) => iuiLayoutText(text, font, { maxWidth, measure }).map((line) => line.text);
  assert.deepEqual(lines("one two three", 35), ["one two", "three"]);
  assert.deepEqual(lines("abcdefghij", 20), ["abcd", "efgh", "ij"]);
  assert.deepEqual(lines("a\r\nb\n\nc", 100), ["a", "b", "", "c"]);
  assert.deepEqual(lines("👩‍👩‍👧🇮🇩e\u0301", 5), ["👩‍👩‍👧", "🇮🇩", "e\u0301"]);
  assert.deepEqual(lines("wide", 1), ["w", "i", "d", "e"]);
  assert.deepEqual(lines("", 10), [""]);
  const text = new IuiText({ text: "hello", size: 20, align: "center", baseline: "top", measure });
  assert.deepEqual(text.localBounds(), { x: -25, y: 0, width: 50, height: 20 });
  text.text = "hi";
  assert.equal(text.localBounds()!.width, 20);
});

test("pointer events bubble, enter and leave once, and tell clicks from drags", () => {
  const dot = new IuiRect({ width: 20, height: 20, fill: "red" });
  const group = new IuiGroup({ children: [dot] });
  const stage = scene(group);
  const log: string[] = [];
  for (const type of ["down", "up", "click", "enter", "leave", "cancel"] as const) {
    dot.on(type, () => log.push(`dot ${type}`));
    group.on(type, () => log.push(`group ${type}`));
  }
  const at = (x: number, time = 0) => ({ id: 0, x, y: 5, time });
  stage.pointer.move(at(5));
  stage.pointer.move(at(6));
  stage.pointer.down(at(6));
  stage.pointer.up(at(6));
  stage.pointer.move(at(60));
  assert.deepEqual(log, [
    "group enter",
    "dot enter",
    "dot down",
    "group down",
    "dot up",
    "group up",
    "dot click",
    "group click",
    "dot leave",
    "group leave",
  ]);
  log.length = 0;
  stage.pointer.down(at(5));
  dot.remove();
  stage.pointer.up(at(5));
  assert.ok(!log.includes("dot click"));
  assert.ok(log.includes("dot leave"));
});

test("dragging respects the threshold, limits and inertia", () => {
  const scheduler = new IuiScheduler({ source: iuiManualSource() });
  const stage = new IuiStage({ width: 200, height: 200, scheduler });
  const dot = new IuiRect({ width: 20, height: 20, fill: "red" });
  stage.add(new IuiGroup({ scale: 2, children: [dot] }));
  const log: string[] = [];
  dot.on("click", () => log.push("click"));
  const stop = iuiDraggable(dot, stage, {
    axis: "x",
    bounds: { x: { min: 0, max: 50 } },
    inertia: true,
    onStart: () => log.push("start"),
    onEnd: () => log.push("end"),
  });
  const at = (x: number, time: number) => ({ id: 3, x, y: 10, time });
  stage.pointer.down(at(10, 0));
  stage.pointer.move(at(11, 5));
  assert.equal(dot.x, 0);
  for (let i = 1; i <= 5; i++) stage.pointer.move(at(10 + i * 10, i * 10));
  assert.equal(dot.x, 25);
  assert.equal(dot.y, 0);
  stage.pointer.up(at(60, 52));
  for (let i = 0; i < 200; i++) scheduler.step(16);
  assert.equal(dot.x, 50);
  assert.deepEqual(log, ["start", "end"]);
  stage.pointer.down(at(110, 5000));
  stage.pointer.move(at(310, 5100));
  assert.ok(dot.x > 50 && dot.x < 150);
  stage.pointer.cancel(at(310, 5110));
  for (let i = 0; i < 200; i++) scheduler.step(16);
  assert.equal(dot.x, 50);
  log.length = 0;
  stage.pointer.down(at(110, 9000));
  stage.pointer.up(at(110, 9010));
  assert.deepEqual(log, ["click"]);
  stop();
  assert.ok(scheduler.isIdle);
});
