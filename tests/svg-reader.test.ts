import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiCombinedShape, IuiEllipse, IuiGroup, IuiImage, IuiRect, IuiStage, IuiText, iuiReadSvg } from "../src/scene2d/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

/** Colour that is seen at a place. */
function look(source: string) {
  const { node, width, height, warnings } = iuiReadSvg(source);
  const stage = new IuiStage({ width, height });
  stage.add(node);
  const { data } = stage.toPixels();
  return { node, warnings, at: (x: number, y: number) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)] };
}

test("a file becomes nodes that keep their names", () => {
  const { node, at, warnings } = look(`<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "boom">]>
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 20 20" width="40">
    <!-- <rect/> --><style>.hot { fill: #f00 } #cold.hot { fill: blue }</style>
    <defs><rect id="tile" width="4" height="4"/></defs>
    <g id="box" transform="translate(2 2)"><title>Tiles &amp; more</title><use xlink:href="#tile" x="1" class="hot"/><rect id="cold" class="hot" x="8" width="4" height="4"/></g>
    <circle cx="15" cy="15" r="3" style="fill: rgb(0 128 0); opacity: 1"/></svg>`);
  assert.deepEqual(at(8, 6), [255, 0, 0, 255]);
  assert.deepEqual(at(22, 6), [0, 0, 255, 255]);
  assert.deepEqual(at(30, 30), [0, 128, 0, 255]);
  assert.deepEqual(at(1, 1), [0, 0, 0, 0]);
  assert.equal(node.find("box")!.label, "Tiles & more");
  assert.deepEqual(warnings, []);
});

test("nothing dangerous gets through", () => {
  const { node, warnings } = iuiReadSvg(`<svg width="9" height="9" onload="alert(1)"><script>alert(1)</script><foreignObject><div onclick="x()">hi</div></foreignObject>
    <image href="https://example.com/spy.png" width="5" height="5"/><image href="data:image/svg+xml,<svg/>" width="5" height="5"/><image href="data:image/png;base64,AAAA" width="5" height="5"/>
    <a href="javascript:alert(1)"><rect width="3" height="3" fill="url(https://example.com/#a) #0f0"/></a></svg>`);
  const stage = new IuiStage({ width: 9, height: 9 });
  stage.add(node);
  assert.doesNotMatch(stage.toSvg(), /script|alert|example|onload|foreignObject|javascript/i);
  assert.ok(warnings.includes("script elements") && warnings.includes("pictures") && warnings.includes("foreignObject elements"));
  const images = (source: IuiGroup): number => source.children.reduce((sum, child) => sum + (child instanceof IuiImage ? 1 : child instanceof IuiGroup ? images(child) : 0), 0);
  assert.equal(images(node), 1);
  // Files made to eat memory or never end.
  const bomb = Array.from({ length: 12 }, (_, i) => `<g id="b${i + 1}">${`<use href="#b${i}"/>`.repeat(10)}</g>`).join("");
  assert.throws(() => iuiReadSvg(`<svg><rect id="b0" width="1" height="1"/>${bomb}</svg>`), /too often/);
  assert.throws(() => iuiReadSvg(`<svg>${"<g>".repeat(5000)}</svg>`), /too deeply/);
  iuiReadSvg('<svg><g id="a"><use href="#a"/></g><mask id="m"><rect mask="url(#m)" width="1" height="1"/></mask><rect width="4" height="4" mask="url(#m)"/></svg>');
  assert.throws(() => iuiReadSvg("<p>no</p>"), /no svg/);
  for (const broken of ["<svg", "<svg><rect", '<svg><rect width="', "<svg><path d='M0 0L", "<svg></g></svg>", "<svg viewBox='0 0 0 0'><rect width='1e999' height='5'/></svg>"]) iuiReadSvg(broken);
});

test("clips, masks, gradients and text come along", () => {
  const { at, node, warnings } = look(`<svg width="60" height="40"><defs><clipPath id="c"><circle cx="10" cy="10" r="8"/></clipPath>
    <mask id="m"><rect width="60" height="40" fill="#fff"/><rect x="25" width="10" height="10" fill="#000"/></mask>
    <linearGradient id="a"><stop offset="0" stop-color="red"/><stop offset="100%" stop-color="blue"/></linearGradient><linearGradient id="g" href="#a" gradientTransform="rotate(90 .5 .5)"/></defs>
    <rect width="20" height="20" clip-path="url(#c)"/><rect x="20" width="20" height="20" mask="url(#m)"/><rect x="40" width="20" height="20" fill="url(#g)"/>
    <text x="5" y="35" font-size="10" font-weight="bold">Hi <tspan fill="red">you</tspan></text></svg>`);
  assert.equal(at(1, 1)[3], 0);
  assert.equal(at(10, 10)[3], 255);
  assert.equal(at(30, 5)[3], 0);
  assert.equal(at(30, 15)[3], 255);
  assert.ok(at(50, 1)[0]! > 230 && at(50, 18)[2]! > 230);
  assert.deepEqual(warnings, []);
  const texts = (source: IuiGroup): IuiText[] => source.children.flatMap((child) => (child instanceof IuiText ? [child] : child instanceof IuiGroup ? texts(child) : []));
  assert.deepEqual(texts(node).map(({ text, y, fill, weight }) => [text, y, fill, weight]), [["Hi", 35, "#000000", 700], ["you", 35, "#ff0000", 700]]);
});

test("a combined shape follows its parts", () => {
  const hole = new IuiEllipse({ x: 10, y: 10, radius: 5 });
  const shape = new IuiCombinedShape({ kind: "subtract", parts: [new IuiRect({ width: 20, height: 20 }), hole], fill: "#000" });
  const stage = new IuiStage({ width: 40, height: 20 });
  stage.add(shape);
  near(shape.outline.area(), 400 - Math.PI * 25, 0.1);
  assert.equal(shape.hits({ x: 10, y: 10 }), false);
  hole.x = 100;
  near(shape.outline.area(), 400);
  assert.equal(shape.hits({ x: 10, y: 10 }), true);
  hole.visible = false;
  shape.kind = "union";
  near(shape.outline.area(), 400);
  assert.throws(() => (shape.kind = "melt" as never) && shape.outline, /no combination/);
});

test("a mask that moves is painted anew and never covers itself", () => {
  const cover = new IuiRect({ width: 5, height: 10, fill: "#000" });
  const group = new IuiGroup({ children: [new IuiRect({ width: 10, height: 10, fill: "#f00" })], mask: cover });
  let changes = 0;
  const stage = new IuiStage({ width: 10, height: 10 });
  stage.add(group);
  const paint = group.children[0]!;
  const alpha = (x: number) => stage.toPixels().data[(50 + x) * 4 + 3];
  assert.deepEqual([alpha(2), alpha(7)], [255, 0]);
  (stage as unknown as { onDescendantChange(): void }).onDescendantChange = () => void changes++;
  cover.x = 5;
  assert.equal(changes, 1);
  assert.deepEqual([alpha(2), alpha(7)], [0, 255]);
  group.maskMode = "inverse-alpha";
  assert.deepEqual([alpha(2), alpha(7)], [255, 0]);
  assert.throws(() => (paint.mask = group), /masked by itself/);
  assert.equal(paint.mask, null);
  group.mask = null;
  changes = 0;
  cover.x = 0;
  assert.equal(changes, 0);
});
