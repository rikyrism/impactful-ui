import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiRandom } from "../src/core/index.ts";
import { iuiFlipTransform, iuiScrollLink, iuiScrollShare, iuiWordsOf } from "../src/dom/index.ts";
import { iuiParseExpression } from "../src/math-anim/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test("nested layout moves put every box where it should be", () => {
  const random = new IuiRandom(3);
  const box = () => ({ x: random.next() * 500, y: random.next() * 500, width: 20 + random.next() * 300, height: 20 + random.next() * 300 });
  for (let i = 0; i < 200; i++) {
    // Applies the transforms the way a browser does: inner ones first, each around its own middle.
    let chain: { rest: ReturnType<typeof box>; move: ReturnType<typeof iuiFlipTransform> }[] = [];
    let outer: ReturnType<typeof iuiFlipTransform>["result"] | undefined;
    for (let depth = 0; depth < 3; depth++) {
      const [rest, wanted] = [box(), box()];
      const move = iuiFlipTransform(rest, wanted, outer);
      outer = move.result;
      chain = [...chain, { rest, move }];
      for (const [sx, sy] of [[0, 0], [1, 0], [1, 1]] as const) {
        let [x, y] = [rest.x + sx * rest.width, rest.y + sy * rest.height];
        for (const { rest: r, move: m } of [...chain].reverse()) {
          const [cx, cy] = [r.x + r.width / 2, r.y + r.height / 2];
          [x, y] = [cx + (x - cx) * m.scaleX + m.x, cy + (y - cy) * m.scaleY + m.y];
        }
        near(x, wanted.x + sx * wanted.width, 1e-6);
        near(y, wanted.y + sy * wanted.height, 1e-6);
      }
    }
  }
});

test("scroll progress covers its range and never becomes NaN", () => {
  assert.equal(iuiScrollShare({ offset: 0, limit: 0, view: 500 }), 0);
  assert.equal(iuiScrollShare({ offset: 250, limit: 1000, view: 500 }), 0.25);
  const at = (offset: number, range: "through" | "enter" | "leave" | "cover", length = 200) => iuiScrollShare({ offset, limit: 5000, view: 500, start: 1000, length }, range);
  assert.deepEqual([at(500, "through"), at(850, "through"), at(1200, "through")], [0, 0.5, 1]);
  assert.deepEqual([at(500, "enter"), at(700, "enter"), at(1000, "leave"), at(1200, "leave")], [0, 1, 0, 1]);
  assert.deepEqual([at(1000, "cover", 1500), at(2000, "cover", 1500)], [0, 1]);
  assert.deepEqual([at(999, "cover", 500), at(1000, "cover", 500)], [0, 1]);
  assert.equal(iuiScrollShare({ offset: 900, limit: 5000, view: 500, start: 1000, length: 100 }, { from: { target: 0, view: 0.5, shift: 50 }, to: { target: 0, view: 0 } }), 0.5);
  assert.throws(() => iuiScrollLink(), /need a browser/);
});

test("words keep their spaces", () => {
  for (const text of ["", " a  b\n", "Halo dunia", "你好 世界"]) assert.equal(iuiWordsOf(text).join(""), text);
});

test("expressions follow the rules of written math", () => {
  const cases: [string, number, number][] = [
    ["2x^2 + 1", 3, 19],
    ["-x^2", 3, -9],
    ["2^3^2", 0, 512],
    ["2^-1", 0, 0.5],
    ["10 - 4 - 3", 0, 3],
    ["12 / 3 / 2", 0, 2],
    ["3(x + 1)(x - 1)", 2, 9],
    ["x sin(pi / 2)", 4, 4],
    ["1 - 2x", 3, -5],
    ["max(1, x, 2) * mod(-1, 3)", 5, 10],
    ["1e3 + .5", 0, 1000.5],
    ["--x", 2, 2],
    ["e^ln(x)", 7, 7],
    ["2 + 3 * 4 - 5", 0, 9],
  ];
  for (const [text, x, expected] of cases) near(iuiParseExpression(text)(x), expected, 1e-9);
  near(iuiParseExpression("x^2 + y^2", ["x", "y"])(3, 4), 25);
  for (const bad of ["", "2 +", "(1", "1)", "foo(1)", "constructor", "x; 1", "sin x", "a.b", "1,2", "(".repeat(5000)]) assert.throws(() => iuiParseExpression(bad), { code: "parse-failed" }, bad);
});
