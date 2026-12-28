import assert from "node:assert/strict";
import { test } from "node:test";
import { IuiRandom } from "../src/core/index.ts";
import { type IuiCombination, IuiPath, iuiCombinePaths, iuiEllipsePath, iuiOffsetPath, iuiRectPath, iuiSimplifyPath, iuiStarPath } from "../src/vector/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6, what = "") => assert.ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} is not ${expected}`);
const rect = (x: number, y: number, width: number, height: number) => iuiRectPath({ x, y, width, height });

test("simple shapes combine to exact areas", () => {
  const [a, b] = [rect(0, 0, 10, 10), rect(5, 5, 10, 10)];
  near(iuiCombinePaths("union", [a, b]).area(), 175);
  near(iuiCombinePaths("intersect", [a, b]).area(), 25);
  near(iuiCombinePaths("subtract", [a, b]).area(), 75);
  near(iuiCombinePaths("exclude", [a, b]).area(), 150);
  assert.equal(iuiCombinePaths("union", [a, b]).subpaths.length, 1);
  // Shared sides vanish, equal shapes are one, and holes stay open.
  assert.equal(iuiCombinePaths("union", [a, rect(10, 0, 10, 10)]).subpaths.length, 1);
  near(iuiCombinePaths("union", [a, a]).area(), 100);
  assert.ok(iuiCombinePaths("subtract", [a, a]).isEmpty);
  assert.ok(iuiCombinePaths("intersect", [a, rect(20, 0, 5, 5)]).isEmpty);
  const ring = iuiCombinePaths("subtract", [a, rect(2, 2, 3, 3)]);
  near(ring.area(), 91);
  assert.equal(ring.subpaths.length, 2);
  assert.equal(ring.contains({ x: 3, y: 3 }), false);
  assert.ok(iuiCombinePaths("union", []).isEmpty);
  assert.ok(iuiCombinePaths("union", [new IuiPath()]).isEmpty);
  assert.throws(() => iuiCombinePaths("glue" as never, []), /no combination/);
});

test("curves stay curves", () => {
  const [a, b] = [iuiEllipsePath(0, 0, 100), iuiEllipsePath(100, 0, 100)];
  const lens = 2 * 100 ** 2 * Math.acos(0.5) - 50 * Math.sqrt(4 * 100 ** 2 - 100 ** 2);
  near(iuiCombinePaths("intersect", [a, b]).area(), lens, 10);
  const both = iuiCombinePaths("union", [a, b]);
  near(both.area(), 2 * Math.PI * 100 ** 2 - lens, 15);
  assert.ok(both.curves.length <= 10, `${both.curves.length} curves`);
  // A shape within another, and one that touches it from inside.
  near(iuiCombinePaths("union", [a, iuiEllipsePath(20, 0, 80)]).area(), a.area(), 1);
});

test("overlaps inside one shape are settled by its fill rule", () => {
  const star = IuiPath.parse("M50 0L80 95L2 36H98L20 95Z");
  const solid = iuiSimplifyPath(star);
  const hollow = iuiSimplifyPath(star, { rule: "evenodd" });
  assert.equal(solid.contains({ x: 50, y: 50 }), true);
  assert.equal(hollow.contains({ x: 50, y: 50 }), false);
  assert.equal(hollow.contains({ x: 50, y: 50 }, "evenodd"), false);
  assert.ok(solid.area() > hollow.area());
  assert.equal(solid.subpaths.length, 1);
});

test("any shapes give what a look at every point gives", () => {
  const random = new IuiRandom(77);
  const shape = (): IuiPath => {
    const at = () => Math.round(random.range(0, 100));
    switch (random.int(0, 4)) {
      case 0:
        return rect(at(), at(), 5 + at(), 5 + at());
      case 1:
        return iuiEllipsePath(at(), at(), 5 + at() / 2, 5 + at() / 2);
      case 2:
        return iuiStarPath(at(), at(), 20 + at() / 2, 10, 5);
      case 3:
        return IuiPath.parse(`M${at()} ${at()}C${at()} ${at()} ${at()} ${at()} ${at()} ${at()}S${at()} ${at()} ${at()} ${at()}Z`);
      default:
        return IuiPath.parse(`M${Array.from({ length: 6 }, () => `${at()} ${at()}`).join("L")}Z`);
    }
  };
  for (let round = 0; round < 250; round++) {
    const shapes = Array.from({ length: random.int(2, 3) }, shape);
    const rule = random.next() < 0.5 ? "nonzero" : "evenodd";
    for (const kind of ["union", "subtract", "intersect", "exclude"] as IuiCombination[]) {
      const result = iuiCombinePaths(kind, shapes, { rule });
      for (let i = 0; i < 40; i++) {
        const point = { x: random.range(-10, 160), y: random.range(-10, 160) };
        // Right on a line, both answers are fine.
        if (shapes.some((path) => (path.nearest(point)?.distance ?? 9) < 0.15)) continue;
        const [first, ...others] = shapes.map((path) => path.contains(point, rule));
        const count = [first, ...others].filter(Boolean).length;
        const wanted = kind === "union" ? count > 0 : kind === "intersect" ? count === shapes.length : kind === "subtract" ? first && !others.some(Boolean) : count % 2 === 1;
        for (const test of ["nonzero", "evenodd"] as const) {
          assert.equal(result.contains(point, test), wanted, `round ${round}, ${kind}, ${rule}: ${shapes.map(String).join(" | ")} at ${point.x} ${point.y}`);
        }
      }
    }
  }
});

test("outlines grow and shrink by a distance", () => {
  const square = rect(0, 0, 10, 10);
  near(iuiOffsetPath(square, 2).area(), 196);
  near(iuiOffsetPath(square, 2, { join: "bevel" }).area(), 188);
  near(iuiOffsetPath(square, 2, { join: "round" }).area(), 100 + 80 + Math.PI * 4, 0.1);
  near(iuiOffsetPath(square, -2).area(), 36);
  assert.ok(iuiOffsetPath(square, -5.1).isEmpty);
  near(iuiOffsetPath(iuiEllipsePath(0, 0, 50), -20).area(), Math.PI * 900, 5);
  // The hole shrinks while the outside grows, whichever way they were drawn.
  const ring = square.concat(rect(3, 3, 4, 4));
  near(iuiOffsetPath(ring, 1, { rule: "evenodd" }).area(), 144 - 4);
  near(iuiOffsetPath(ring.reverse(), 1, { rule: "evenodd" }).area(), 144 - 4);
  // A narrow waist breaks in two.
  const bone = iuiCombinePaths("union", [rect(0, 0, 10, 10), rect(9, 4, 12, 2), rect(20, 0, 10, 10)]);
  assert.equal(iuiOffsetPath(bone, -1.5).subpaths.length, 2);
  const random = new IuiRandom(3);
  for (let round = 0; round < 60; round++) {
    const at = () => random.range(0, 100);
    const shape = iuiSimplifyPath(IuiPath.parse(`M${Array.from({ length: 6 }, () => `${at()} ${at()}`).join("L")}Z`));
    const by = random.range(-6, 8);
    const grown = iuiOffsetPath(shape, by, { join: "round" });
    for (let i = 0; i < 40; i++) {
      const point = { x: random.range(-10, 110), y: random.range(-10, 110) };
      const gap = shape.nearest(point)!.distance * (shape.contains(point) ? -1 : 1);
      if (Math.abs(gap - by) > 0.15) assert.equal(grown.contains(point), gap < by, `round ${round}: ${shape} by ${by} at ${point.x} ${point.y}`);
    }
  }
});
