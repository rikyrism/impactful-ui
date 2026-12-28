import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiScheduler } from "../src/core/index.ts";
import {
  IuiGroup,
  IuiPathText,
  IuiRasterSurface,
  IuiRect,
  IuiStage,
  IuiText,
  iuiFilterPixels,
  iuiLayoutText,
  iuiParseFilter,
  iuiReadShadow,
} from "../src/scene2d/index.ts";
import { IuiTimeline } from "../src/timeline/index.ts";
import { IuiPath } from "../src/vector/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const measure = (text: string, font: { size: number }) => [...text].length * font.size * 0.5;
const font = { family: "x", size: 10 };

test("filters are read like in css", () => {
  assert.deepEqual(iuiParseFilter("none"), []);
  assert.deepEqual(iuiParseFilter("blur(4px)"), [{ type: "blur", radius: 4 }]);
  const [first, second] = iuiParseFilter("brightness(150%) drop-shadow(rgb(255 0 0 / 0.5) 1px -2px 3px)");
  assert.equal(first!.type === "color" && first!.matrix[0], 1.5);
  assert.deepEqual(second?.type === "shadow" && [second.x, second.y, second.blur], [1, -2, 3]);
  assert.deepEqual(iuiReadShadow({ y: 4 }), { type: "shadow", x: 0, y: 4, blur: 0, color: "rgb(0 0 0 / 0.35)" });
  for (const bad of ["blur(", "blur(4em)", "wobble(2)", "4px", "drop-shadow(1px)", "drop-shadow(1em 2px)"]) assert.throws(() => iuiParseFilter(bad), /filter|shadow|amount|bracket/, bad);
  // Filters that do nothing leave colours alone.
  const pixel = Float32Array.from([0.2, 0.3, 0.1, 0.5]);
  for (const text of ["brightness(1)", "contrast(1)", "saturate(1)", "grayscale(0)", "invert(0)", "sepia(0)", "hue-rotate(360deg)"]) {
    const [filter] = iuiParseFilter(text);
    iuiFilterPixels(pixel, 1, 1, [filter as never]).forEach((value, i) => near(value, pixel[i]!, 1e-2));
  }
});

test("a blur keeps the amount of colour and full pictures stay full", () => {
  const size = 80;
  const pixels = new Float32Array(size * size * 4);
  for (let y = 30; y < 50; y++) for (let x = 30; x < 50; x++) pixels.fill(1, (y * size + x) * 4, (y * size + x) * 4 + 4);
  const sum = (data: Float32Array) => data.reduce((total, value) => total + value, 0);
  for (const deviation of [0.5, 3, 6, 7, 9]) {
    const done = iuiFilterPixels(pixels, size, size, [{ type: "blur", x: deviation, y: deviation }]);
    near(sum(done) / sum(pixels), 1, 0.01);
    near(done[(40 * size + 20) * 4]!, done[(20 * size + 40) * 4]!, 1e-4);
    near(done[(40 * size + 25) * 4]!, done[(40 * size + 54) * 4]!, 1e-3);
  }
  const full = new Float32Array(size * size * 4).fill(1);
  iuiFilterPixels(full, size, size, [{ type: "blur", x: 9, y: 9 }]).forEach((value) => near(value, 1, 1e-4));
});

test("shadows fall below, are clipped with the content and can be animated", () => {
  const stage = new IuiStage({ width: 60, height: 60 });
  const box = new IuiRect({ x: 10, y: 10, width: 20, height: 20, fill: "#ff0000", shadow: "10px 10px 0 #0000ff" });
  stage.add(box);
  const at = (x: number, y: number) => [...stage.toPixels().data.slice((y * 60 + x) * 4, (y * 60 + x) * 4 + 4)];
  assert.deepEqual(at(15, 15), [255, 0, 0, 255]);
  assert.deepEqual(at(35, 35), [0, 0, 255, 255]);
  assert.deepEqual(at(35, 15), [0, 0, 0, 0]);
  const outer = new IuiGroup({ clip: IuiPath.parse("M0 0H33V60H0Z"), children: [box] });
  stage.add(outer);
  assert.equal(at(32, 35)[2], 255);
  assert.equal(at(34, 35)[3], 0);
  // The shadow turns and grows with its owner.
  outer.remove();
  stage.add(box);
  box.assign({ x: 30, y: 10, rotation: 90 });
  assert.deepEqual(at(5, 25).slice(0, 3), [0, 0, 255]);
  const timeline = new IuiTimeline({ scheduler: new IuiScheduler() }).to(box, { shadow: "0px 20px 8px #ff000080", blur: 4 }, { duration: 100, ease: "linear" });
  timeline.seek(50);
  assert.equal(box.blur, 2);
  assert.deepEqual(box.filters.map(({ type }) => type), ["blur", "shadow"]);
  const shadow = box.filters[1]!;
  assert.deepEqual(shadow.type === "shadow" && [shadow.x, shadow.y, shadow.blur], [5, 15, 4]);
  assert.match(stage.toSvg(), /<filter [^>]*color-interpolation-filters="sRGB"[^>]*><feGaussianBlur stdDeviation="2"\/><feDropShadow dx="5" dy="15" stdDeviation="2"/);
  timeline.revert();
  assert.equal(box.blur, 0);
});

test("text that does not fit ends in a sign", () => {
  const lay = (text: string, options: object) => iuiLayoutText(text, font, { measure, ...options }).map((line) => line.text);
  assert.deepEqual(lay("one two three four", { maxWidth: 40, maxLines: 2 }), ["one two", "three f…"]);
  assert.deepEqual(lay("one two three four", { maxWidth: 40, maxLines: 1, ellipsis: " (more)" }), ["o (more)"]);
  assert.deepEqual(lay("one two", { maxWidth: 40, maxLines: 1 }), ["one two"]);
  assert.deepEqual(lay("one\ntwo", { maxLines: 1 }), ["one…"]);
  assert.deepEqual(lay("one\ntwo", { maxLines: 2 }), ["one", "two"]);
  assert.deepEqual(lay("word", { maxWidth: 1, maxLines: 1 }), ["…"]);
  const started = performance.now();
  lay("lorem ipsum ".repeat(50_000), { maxWidth: 200, maxLines: 3 });
  assert.ok(performance.now() - started < 1500);
});

test("justified lines reach both sides, the last one does not", () => {
  const runs: { text: string; x: number; width: number; y: number }[] = [];
  const text = new IuiText({ text: "aa bb cc dd ee\nzz", size: 10, maxWidth: 45, align: "justify", measure });
  const surface = new Proxy({}, { get: (_, key) => (run: never) => key === "text" && runs.push(run) });
  text.draw(surface as never);
  const [first, second, third] = [...new Set(runs.map((run) => run.y))].map((y) => runs.filter((run) => run.y === y));
  assert.deepEqual(first!.map((run) => run.text), ["aa", "bb", "cc"]);
  near(first!.at(-1)!.x + first!.at(-1)!.width, 45);
  assert.deepEqual(second!.map((run) => run.text), ["dd ee"]);
  assert.deepEqual(third!.map((run) => run.text), ["zz"]);
  assert.equal(text.localBounds()!.width, 45);
});

test("letters stand on a line and follow its direction", () => {
  const spots: { text: string; matrix: number[] }[] = [];
  const record = (node: IuiPathText) => {
    spots.length = 0;
    let matrix: number[] = [];
    node.draw({ push: (state: { matrix: number[] }) => void (matrix = state.matrix), pop() {}, text: (run: { text: string }) => void spots.push({ text: run.text, matrix }) } as never);
    return spots;
  };
  const text = new IuiPathText({ text: "abcd", size: 10, path: "M0 0H15V100", measure });
  record(text);
  assert.deepEqual(spots.map((spot) => spot.text), ["a", "b", "c", "d"]);
  [0, 5, 10].forEach((x, i) => near(spots[i]!.matrix[4]!, x, 1e-3));
  near(spots[3]!.matrix[1]!, 1);
  near(spots[3]!.matrix[5]!, 0, 1e-3);
  assert.equal(record(text.assign({ start: 1 }) as IuiPathText).length, 0);
  assert.equal(record(text.assign({ align: "right" }) as IuiPathText).length, 4);
  const ring = new IuiPathText({ text: "round", size: 10, path: "M0 0H50V50H0Z", start: 0, align: "center", measure });
  assert.equal(record(ring).length, 5);
  assert.ok(ring.localBounds()!.width > 0);
  assert.equal(new IuiPathText({ text: "x" }).localBounds(), null);
  assert.ok(new IuiRasterSurface(4, 4));
});
