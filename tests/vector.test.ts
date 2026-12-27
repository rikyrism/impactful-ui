import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IuiError,
  IuiRandom,
  type IuiPoint,
  iuiMatrixApply,
  iuiMatrixApplyBox,
  iuiMatrixCompose,
  iuiMatrixDecompose,
  iuiMatrixInvert,
  iuiMatrixMultiply,
} from "../src/core/index.ts";
import {
  IuiPath,
  iuiArcPath,
  iuiConnectorPath,
  iuiCurveBounds,
  iuiCurvePoint,
  iuiEllipsePath,
  iuiFitDash,
  iuiMorphPath,
  iuiPolygonPath,
  iuiPulse,
  iuiReadPath,
  iuiRectPath,
  iuiRegularPolygon,
  iuiRoundCorners,
  iuiSmoothPath,
  iuiStarPath,
  iuiStrokeWindow,
  iuiTrimPath,
} from "../src/vector/index.ts";

const near = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
const nearPoint = (a: IuiPoint, b: IuiPoint, tolerance = 1e-6) => {
  near(a.x, b.x, tolerance);
  near(a.y, b.y, tolerance);
};
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

/** Length by brute force. */
const walk = (path: IuiPath) =>
  path.curves.reduce((sum, curve) => {
    let last = curve.p0;
    for (let i = 1; i <= 5000; i++) {
      const next = iuiCurvePoint(curve, i / 5000);
      sum += Math.hypot(next.x - last.x, next.y - last.y);
      last = next;
    }
    return sum;
  }, 0);

test("matrices compose, invert and decompose", () => {
  const random = new IuiRandom(4);
  for (let i = 0; i < 50; i++) {
    const parts = {
      x: random.range(-50, 50),
      y: random.range(-50, 50),
      rotation: random.range(-179, 179),
      scaleX: random.range(0.2, 3),
      scaleY: random.range(0.2, 3) * (i % 2 ? -1 : 1),
      skew: random.range(-60, 60),
    };
    const matrix = iuiMatrixCompose(parts);
    const back = iuiMatrixDecompose(matrix);
    for (const key of Object.keys(parts) as (keyof typeof parts)[]) near(back[key], parts[key], 1e-6);
    const point = { x: 3, y: -8 };
    nearPoint(iuiMatrixApply(iuiMatrixInvert(matrix)!, iuiMatrixApply(matrix, point)), point);
    const second = iuiMatrixCompose({ rotation: 33, x: 5 });
    nearPoint(iuiMatrixApply(iuiMatrixMultiply(second, matrix), point), iuiMatrixApply(second, iuiMatrixApply(matrix, point)));
  }
  assert.equal(iuiMatrixInvert(iuiMatrixCompose({ scaleX: 0 })), null);
  nearPoint(iuiMatrixApply(iuiMatrixCompose({ rotation: 90, originX: 10, originY: 10 }), { x: 10, y: 10 }), { x: 10, y: 10 });
  const turned = iuiMatrixApplyBox(iuiMatrixCompose({ rotation: 90 }), box(0, 0, 10, 4));
  nearPoint(turned, { x: -4, y: 0 });
  near(turned.width, 4);
});

test("path data parses in all its forms", () => {
  const same: [string, string][] = [
    ["M0 0 10 0 10 10z", "M0 0L10 0L10 10Z"],
    ["m5,5l10-5.5.5.5V3h-2z", "M5 5L15 -0.5L15.5 0L15.5 3L13.5 3Z"],
    ["M1e1 0L.5.5", "M10 0L0.5 0.5"],
    ["M0 0h4v4h-4z m10 0 h2", "M0 0L4 0L4 4L0 4ZM10 0L12 0"],
    ["M0 0C0 10 10 10 10 0S20-10 20 0", "M0 0C0 10 10 10 10 0C10 -10 20 -10 20 0"],
    ["M0 0L5 5S6 6 9 0", "M0 0L5 5C5 5 6 6 9 0"],
    ["M0 0A0 5 0 0 1 9 9", "M0 0L9 9"],
  ];
  for (const [input, output] of same) assert.equal(IuiPath.parse(input).toString(), output);
  assert.equal(IuiPath.parse("").isEmpty, true);
  const quad = IuiPath.parse("M0 0Q5 10 10 0T20 0");
  nearPoint(iuiCurvePoint(quad.curves[1]!, 0.5), { x: 15, y: -5 });
  const text = "M3 4C1 2 3 4 5 6L7 8Z";
  assert.equal(IuiPath.parse(IuiPath.parse(text).toString()).toString(), IuiPath.parse(text).toString());
});

test("damaged path data keeps the valid start and explains itself", () => {
  const read = iuiReadPath("M0 0L10 10L5");
  assert.equal(read.path.toString(), "M0 0L10 10");
  assert.match(read.error!, /needs 2 numbers/);
  for (const bad of ["L1 1", "M0 0 X", "M0 0Z 5 5", "10 10", "M0 0A5 5 0 2 1 9 9"]) {
    assert.ok(iuiReadPath(bad).error, bad);
    assert.throws(() => IuiPath.parse(bad), IuiError);
  }
});

test("arcs lie on their circle, scale up when too small and end exactly", () => {
  for (const flags of ["0 0", "0 1", "1 0", "1 1"]) {
    const path = IuiPath.parse(`M10 0A10 10 0 ${flags} 0 10`);
    const [large, clockwise] = flags.split(" ");
    const center = large === clockwise ? { x: 0, y: 0 } : { x: 10, y: 10 };
    const flipped = flags === "0 1" || flags === "1 0" ? { x: 0, y: 0 } : { x: 10, y: 10 };
    for (let i = 0; i <= 20; i++) {
      const p = path.at(i / 20);
      near(Math.min(Math.abs(Math.hypot(p.x - center.x, p.y - center.y) - 10), Math.abs(Math.hypot(p.x - flipped.x, p.y - flipped.y) - 10)), 0, 0.01);
    }
    near(path.length, (large === "1" ? 1.5 : 0.5) * Math.PI * 10, 0.02);
    const end = path.curves.at(-1)!.p3;
    assert.deepEqual(end, { x: 0, y: 10 });
  }
  near(IuiPath.parse("M0 0A1 1 0 0 1 20 0").length, Math.PI * 10, 0.02);
  const compact = IuiPath.parse("M0 0a5 5 0 0110 0");
  assert.deepEqual(compact.curves.at(-1)!.p3, { x: 10, y: 0 });
  near(compact.bounds()!.y, -5, 0.01);
});

test("lengths, areas and boxes match brute force", () => {
  const random = new IuiRandom(11);
  const spot = () => ({ x: random.range(-100, 100), y: random.range(-100, 100) });
  for (let i = 0; i < 25; i++) {
    const curve = { p0: spot(), p1: spot(), p2: spot(), p3: spot() };
    const path = new IuiPath([{ curves: [curve], closed: false }]);
    near(path.length, walk(path), path.length * 1e-4);
    const tight = iuiCurveBounds(curve);
    let [left, top] = [Infinity, Infinity];
    for (let k = 0; k <= 4000; k++) {
      const p = iuiCurvePoint(curve, k / 4000);
      left = Math.min(left, p.x);
      top = Math.min(top, p.y);
    }
    near(tight.x, left, 1e-3);
    near(tight.y, top, 1e-3);
  }
  near(iuiRectPath(box(3, 4, 10, 20)).area(), 200);
  near(iuiEllipsePath(5, 5, 10, 4).area(), Math.PI * 40, 0.05);
  near(iuiRectPath(box(0, 0, 10, 20)).reverse().area(), -200);
});

test("travel along a path is even and slices add up", () => {
  const path = IuiPath.parse("M0 0C0 90 10 0 100 0L100 50");
  let last = path.at(0);
  const step = path.length / 200;
  for (let i = 1; i <= 200; i++) {
    const here = path.at(i / 200);
    assert.ok(Math.hypot(here.x - last.x, here.y - last.y) <= step * 1.001);
    near(path.slice(0, i / 200).length, step * i, 0.01);
    last = here;
  }
  nearPoint(path.at(1), { x: 100, y: 50 }, 0);
  near(path.at(1).angle, 90);
  near(path.slice(0.2, 0.45).length, path.length * 0.25, 0.01);
  assert.ok(path.slice(0.5, 0.5).isEmpty);
  assert.equal(path.slice(0, 1), path);
  assert.deepEqual(new IuiPath().at(0.5), { x: 0, y: 0, angle: 0 });
});

test("trimming wraps closed outlines without a seam", () => {
  const square = iuiRectPath(box(0, 0, 10, 10));
  const around = iuiTrimPath(square, { start: 0, end: 0.5, offset: 0.75 });
  assert.equal(around.subpaths.length, 1);
  assert.equal(around.subpaths[0]!.closed, false);
  near(around.length, 20, 1e-6);
  nearPoint(around.at(0), { x: 0, y: 10 });
  nearPoint(around.at(1), { x: 10, y: 0 });
  assert.equal(iuiTrimPath(square, { start: 0, end: 1, offset: 0.3 }), square);
  assert.ok(iuiTrimPath(square, { start: 0.4, end: 0.4 }).isEmpty);
  near(iuiTrimPath(square, { start: 0.8, end: 0.3 }).length, 20);
  const pairOfSquares = square.concat(iuiRectPath(box(50, 0, 30, 30)));
  near(iuiTrimPath(pairOfSquares, { end: 0.5, each: true }).length, 80);
  assert.equal(iuiTrimPath(pairOfSquares, { end: 0.25 }).subpaths.length, 1);
});

test("nearest point and hit test", () => {
  const circle = iuiEllipsePath(0, 0, 10);
  const hit = circle.nearest({ x: 30, y: 0 })!;
  nearPoint(hit, { x: 10, y: 0 }, 1e-3);
  near(hit.progress, 0.25, 1e-3);
  near(hit.distance, 20, 1e-3);
  assert.ok(circle.contains({ x: 7, y: 7 }));
  assert.ok(!circle.contains({ x: 7.2, y: 7.2 }));
  const ring = circle.concat(iuiEllipsePath(0, 0, 5));
  assert.ok(!ring.contains({ x: 0, y: 0 }, "evenodd"));
  assert.ok(ring.contains({ x: 0, y: 0 }, "nonzero"));
  assert.ok(!circle.concat(iuiEllipsePath(0, 0, 5).reverse()).contains({ x: 0, y: 0 }));
});

test("shapes keep their proportions and survive odd input", () => {
  assert.equal(iuiRectPath(box(0, 0, 10, 10)).toString(), "M0 0L10 0L10 10L0 10Z");
  const pill = iuiRectPath(box(0, 0, 40, 10), 999);
  near(pill.length, 60 + Math.PI * 10, 0.02);
  near(iuiRectPath(box(0, 0, 100, 100), [50, 0, 0, 0]).area(), 10000 - (1 - Math.PI / 4) * 2500, 1);
  near(iuiRegularPolygon(0, 0, 10, 6).length, 60);
  assert.equal(iuiStarPath(0, 0, 10, 5, 5).curves.length, 10);
  assert.throws(() => iuiRegularPolygon(0, 0, 1, 2), IuiError);
  assert.ok(iuiPolygonPath([{ x: 1, y: 1 }, { x: 1, y: 1 }]).isEmpty);
  near(iuiArcPath(0, 0, 10, 0, 90, { closed: true }).area(), (Math.PI * 100) / 4, 0.05);
  near(Math.abs(iuiArcPath(0, 0, 10, 0, 90, { closed: true, innerRadius: 5 }).area()), (Math.PI * 75) / 4, 0.05);
  near(Math.abs(iuiArcPath(0, 0, 10, 0, 360, { closed: true, innerRadius: 5 }).area()), Math.PI * 75, 0.1);
});

test("rounded corners stay inside their edges", () => {
  const square = iuiRectPath(box(0, 0, 100, 100));
  const soft = iuiRoundCorners(square, 20);
  near(soft.area(), 10000 - (4 - Math.PI) * 400, 0.5);
  near(iuiRoundCorners(square, 500).area(), Math.PI * 2500, 3);
  const line = iuiPolygonPath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }], { closed: false, radius: 5 });
  near(line.length, 20);
  assert.ok(!/NaN/.test(iuiRoundCorners(IuiPath.parse("M0 0L10 0L0 0Z"), 4).toString()));
});

test("smooth lines pass through every point without kinks", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 30, y: 40 },
    { x: 60, y: -10 },
    { x: 100, y: 20 },
    { x: 50, y: 80 },
  ];
  for (const closed of [false, true]) {
    const { curves } = iuiSmoothPath(points, { closed });
    assert.equal(curves.length, closed ? 5 : 4);
    for (const [i, curve] of curves.entries()) {
      nearPoint(curve.p0, points[i]!);
      const next = curves[i + 1] ?? (closed ? curves[0] : undefined);
      if (!next) continue;
      nearPoint({ x: curve.p3.x - curve.p2.x, y: curve.p3.y - curve.p2.y }, { x: next.p1.x - next.p0.x, y: next.p1.y - next.p0.y });
      // Equal second derivatives on both sides mean the curvature does not jump.
      nearPoint(
        { x: curve.p1.x - 2 * curve.p2.x + curve.p3.x, y: curve.p1.y - 2 * curve.p2.y + curve.p3.y },
        { x: next.p0.x - 2 * next.p1.x + next.p2.x, y: next.p0.y - 2 * next.p1.y + next.p2.y },
      );
    }
  }
  assert.equal(iuiSmoothPath(points.slice(0, 2)).toString(), "M0 0L30 40");
  assert.ok(iuiSmoothPath(points.slice(0, 1)).isEmpty);
});

test("connectors leave and arrive square to the boxes", () => {
  const path = iuiConnectorPath(box(0, 0, 20, 20), box(100, 60, 20, 20));
  nearPoint(path.at(0), { x: 20, y: 10 });
  nearPoint(path.at(1), { x: 100, y: 70 });
  near(path.at(0).angle, 0);
  near(path.at(1).angle, 0);
});

test("morphs return the originals at both ends and stay sane between", () => {
  const square = iuiRectPath(box(0, 0, 100, 100));
  const circle = iuiEllipsePath(50, 50, 50);
  const morph = iuiMorphPath(square, circle);
  assert.equal(morph(0), square);
  assert.equal(morph(1), circle);
  const { x, width } = morph(0.5).bounds()!;
  near(x, 0, 6);
  near(width, 100, 12);
  assert.ok(morph(0.5).area() > 7854 && morph(0.5).area() < 10000);
  near(Math.abs(morph(0.0001).area()), 10000, 5);
  near(Math.abs(morph(0.9999).area()), 7854, 5);
  const backwards = iuiMorphPath(square, circle.reverse());
  assert.ok(backwards(0.5).area() > 7854);
  const shifted = iuiMorphPath(square, "M100 100L0 100L0 0L100 0Z");
  near(shifted(0.5).area(), 10000, 1e-6);
});

test("morphs handle different numbers of outlines and open lines", () => {
  const one = iuiRectPath(box(0, 0, 10, 10));
  const two = one.concat(iuiRectPath(box(40, 0, 10, 10)));
  const split = iuiMorphPath(one, two);
  assert.equal(split(0.5).subpaths.length, 2);
  near(split(0.5).area(), 125, 1e-6);
  near(iuiMorphPath(two, one)(0.5).area(), 125, 1e-6);
  const open = iuiMorphPath("M0 0L10 0", "M10 5L0 5");
  assert.equal(open(0.5).toString(), "M0 2.5L10 2.5");
  assert.equal(open(0.5).subpaths[0]!.closed, false);
  assert.ok(iuiMorphPath("", "")(0.5).isEmpty);
  assert.ok(!iuiMorphPath("M0 0L5 5Z", one)(0.5).toString().includes("NaN"));
});

test("stroke helpers", () => {
  assert.deepEqual(iuiStrokeWindow(0.25, 0.75), { strokeDasharray: "0.5 1.5", strokeDashoffset: -0.25, opacity: 1 });
  assert.equal(iuiStrokeWindow(0.3, 0.3).opacity, 0);
  const [dash, gap] = iuiFitDash(100, 9, 6);
  near((100 + gap) / (dash + gap), 7);
  const [d, g] = iuiFitDash(100, 9, 6, true);
  near(100 / (d + g), 7);
  assert.deepEqual(iuiFitDash(0, 5, 5), [0, 0]);
  assert.deepEqual(iuiPulse(0), { start: 0, end: 0 });
  assert.deepEqual(iuiPulse(1), { start: 1, end: 1 });
});
