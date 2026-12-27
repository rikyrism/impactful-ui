import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiRasterSurface } from "../src/scene2d/raster.ts";
import type { IuiStroke, IuiSurface } from "../src/scene2d/surface.ts";
import { IuiSvgSurface, iuiSvgToString } from "../src/scene2d/svg.ts";
import { IuiPath, iuiEllipsePath, iuiRectPath } from "../src/vector/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const rect = (x: number, y: number, width: number, height: number) => iuiRectPath({ x, y, width, height });

const draw = (size: number, body: (surface: IuiRasterSurface) => void, background?: string) => {
  const surface = new IuiRasterSurface(size, size, background ? { background } : {});
  body(surface);
  const { data } = surface.pixels();
  const at = (x: number, y: number) => [...data.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];
  /** Painted area in pixels, partial ones included. */
  const area = () => data.reduce((sum, value, i) => (i % 4 === 3 ? sum + value / 255 : sum), 0);
  return { at, area, data };
};

test("fills cover exactly the area of the shape", () => {
  near(draw(40, (s) => s.fill(rect(5.25, 5.5, 20.5, 10), "#f00")).area(), 205, 0.6);
  near(draw(60, (s) => s.fill(iuiEllipsePath(30, 30, 25), "red")).area(), Math.PI * 625, 3);
  const ring = iuiEllipsePath(30, 30, 25).concat(iuiEllipsePath(30, 30, 10));
  near(draw(60, (s) => s.fill(ring, "red", "evenodd")).area(), Math.PI * 525, 3);
  near(draw(60, (s) => s.fill(ring, "red")).area(), Math.PI * 625, 3);
  assert.deepEqual(draw(10, (s) => s.fill(rect(2, 2, 4, 4), "rgb(10 20 30 / .5)")).at(3, 3), [10, 20, 30, 128]);
  near(draw(10, (s) => s.fill(rect(-50, -50, 100, 100), "red")).area(), 100, 1e-6);
});

test("strokes have the right area for joins, caps and dashes", () => {
  const area = (path: IuiPath, stroke: Partial<IuiStroke>) =>
    draw(80, (s) => s.stroke(path, { paint: "#000", width: 6, ...stroke })).area();
  const line = IuiPath.parse("M20 40L60 40");
  near(area(line, {}), 240, 0.5);
  near(area(line, { cap: "square" }), 276, 0.5);
  near(area(line, { cap: "round" }), 240 + Math.PI * 9, 1);
  near(area(line, { dash: [10, 5] }), 180, 1);
  near(area(line, { dash: [10, 5], dashOffset: 10 }), 6 * (40 - 15), 1);
  const square = rect(20, 20, 40, 40);
  near(area(square, {}), 46 * 46 - 34 * 34, 0.5);
  near(area(square, { join: "bevel" }), 46 * 46 - 34 * 34 - 18, 0.8);
  near(area(square, { join: "round" }), 46 * 46 - 34 * 34 - 36 + Math.PI * 9, 1);
  near(area(iuiEllipsePath(40, 40, 20), {}), Math.PI * (23 ** 2 - 17 ** 2), 3);
  assert.equal(area(line, { width: 0 }), 0);
  assert.ok(area(IuiPath.parse("M20 40L60 40L20 40"), {}) < 300);
  near(area(IuiPath.parse("M20 40L20 40"), { cap: "round" }), Math.PI * 9, 1);
});

test("groups fade as one picture, clip and transform", () => {
  const two = (isolate: boolean) =>
    draw(10, (s) => {
      s.push({ opacity: 0.5, isolate });
      s.fill(rect(0, 0, 10, 10), "#fff");
      s.fill(rect(0, 0, 10, 10), "#000");
      s.pop();
    }).at(5, 5);
  assert.deepEqual(two(true), [0, 0, 0, 128]);
  assert.equal(two(false)[3], 191);
  const clipped = draw(40, (s) => {
    s.push({ matrix: [2, 0, 0, 2, 10, 10], clip: { path: rect(0, 0, 5, 5) } });
    s.fill(rect(-100, -100, 200, 200), "red");
    s.pop();
    s.fill(rect(0, 0, 1, 1), "blue");
  });
  near(clipped.area(), 101, 0.01);
  assert.deepEqual(clipped.at(0, 0), [0, 0, 255, 255]);
});

test("masks work in all four modes", () => {
  const masked = (mode: "alpha" | "inverse-alpha" | "luma" | "inverse-luma") =>
    draw(4, (s) => {
      s.push({ mask: { mode, draw: (inner: IuiSurface) => inner.fill(rect(0, 0, 2, 4), "#000") } });
      s.fill(rect(0, 0, 4, 4), "red");
      s.pop();
    });
  assert.deepEqual([masked("alpha").at(0, 0)[3], masked("alpha").at(3, 0)[3]], [255, 0]);
  assert.deepEqual([masked("inverse-alpha").at(0, 0)[3], masked("inverse-alpha").at(3, 0)[3]], [0, 255]);
  assert.equal(masked("luma").area(), 0);
  assert.equal(masked("inverse-luma").area(), 16);
});

test("blend modes match their definitions on opaque colours", () => {
  const blend = (mode: "multiply" | "screen" | "add" | "difference") =>
    draw(
      2,
      (s) => {
        s.push({ blend: mode });
        s.fill(rect(0, 0, 2, 2), "rgb(128 64 255)");
        s.pop();
      },
      "rgb(100 200 50)",
    ).at(0, 0);
  assert.deepEqual(blend("multiply"), [50, 50, 50, 255]);
  assert.deepEqual(blend("screen"), [178, 214, 255, 255]);
  assert.deepEqual(blend("add"), [228, 255, 255, 255]);
  assert.deepEqual(blend("difference"), [28, 136, 205, 255]);
});

test("gradients and raw images", () => {
  const stops = [
    { at: 0, color: "#000" },
    { at: 1, color: "#fff" },
  ];
  const linear = draw(11, (s) => s.fill(rect(0, 0, 11, 11), { type: "linear", from: { x: 0.5, y: 0 }, to: { x: 10.5, y: 0 }, stops }));
  near(linear.at(5, 3)[0]!, 128, 1);
  assert.equal(linear.at(0, 0)[0], 0);
  const radial = draw(21, (s) => s.fill(rect(0, 0, 21, 21), { type: "radial", center: { x: 10.5, y: 10.5 }, radius: 10, stops }));
  assert.equal(radial.at(10, 10)[0], 0);
  near(radial.at(15, 10)[0]!, 128, 1);
  assert.equal(radial.at(0, 0)[0], 255);
  const image = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };
  const picture = draw(4, (s) => s.image(image, { x: 0, y: 0, width: 4, height: 4 }));
  assert.deepEqual(picture.at(0, 0), [255, 0, 0, 255]);
  assert.deepEqual(picture.at(3, 3), [0, 0, 255, 255]);
});

test("raster output is identical on every run and reports what it cannot draw", () => {
  const once = () =>
    draw(50, (s) => {
      s.fill(iuiEllipsePath(25, 25, 20, 13), "oklch(.7 .15 200)");
      s.stroke(IuiPath.parse("M5 5C20 40 30 0 45 45"), { paint: "#123456", width: 3, cap: "round", dash: [6, 4] });
    }).data;
  assert.deepEqual(once(), once());
  const surface = new IuiRasterSurface(5, 5);
  surface.text({ text: "hi", x: 0, y: 4, width: 5, font: { family: "serif", size: 4 }, paint: "red" });
  assert.deepEqual([...surface.skipped], ["text"]);
  assert.throws(() => surface.pop());
  assert.throws(() => new IuiRasterSurface(0, 5));
});

test("svg output is compact, shares definitions and escapes text", () => {
  const surface = new IuiSvgSurface("t");
  const paint = { type: "linear", from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stops: [{ at: 0, color: "#f008" }] } as const;
  surface.push({ matrix: [1, 0, 0, 1, 5, 5], opacity: 0.5, clip: { path: rect(0, 0, 4, 4) } });
  surface.fill(rect(0, 0, 2, 2), paint);
  surface.fill(rect(2, 0, 2, 2), paint);
  surface.pop();
  surface.text({ text: `<b> & "x"`, x: 1, y: 2, width: 3, font: { family: `"A B", serif`, size: 10 }, paint: "rgb(0 0 0 / .25)" });
  surface.image("javascript:alert(1)", { x: 0, y: 0, width: 1, height: 1 });
  const text = iuiSvgToString(surface.toNode(20, 10, { title: "a < b" }));
  assert.equal(text.match(/<linearGradient/g)?.length, 1);
  assert.match(text, /viewBox="0 0 20 10"/);
  assert.match(text, /<title>a &lt; b<\/title>/);
  assert.match(text, /fill-opacity="0.25"/);
  assert.match(text, /&lt;b&gt; &amp; &quot;x&quot;<\/text>/);
  assert.match(text, /stop-opacity="0.5333"/);
  assert.ok(!text.includes("javascript"));
});
