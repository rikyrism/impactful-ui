import { IuiError } from "../core/errors.ts";
import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { IuiPath, type IuiSubpath, iuiLineCurve } from "../vector/path.ts";
import type { IuiScale } from "./scale.ts";

export interface IuiPlane {
  readonly x: IuiScale;
  readonly y: IuiScale;
}

/** Position of a point given in the units of the axes. */
export function iuiPlanePoint({ x, y }: IuiPlane, at: IuiPoint): IuiPoint | null {
  const [px, py] = [x.toRange(at.x), y.toRange(at.y)];
  return px === null || py === null ? null : { x: px, y: py };
}

const line = (points: readonly IuiPoint[], closed = false): IuiSubpath => ({
  closed,
  curves: points.slice(1).map((point, i) => iuiLineCurve(points[i]!, point)),
});

export interface IuiCurveOptions {
  /** Largest gap to the true curve in px. */
  tolerance?: number;
  /** Pieces to begin with. More of them catch narrower details. */
  samples?: number;
}

const DEPTH = 14;

/**
 * Traces a curve given by a parameter. Bends get more points than straight parts, and the
 * line breaks where the curve is undefined or jumps, instead of joining what is not joined.
 */
export function iuiTraceCurve(
  place: (t: number) => IuiPoint | null,
  from: number,
  to: number,
  options: IuiCurveOptions = {},
): IuiPath {
  const { tolerance = 0.25, samples = 64 } = options;
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw new IuiError("invalid-argument", "a curve needs finite limits");
  const at = (t: number): IuiPoint | null => {
    const point = place(t);
    return point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
  };
  const runs: IuiPoint[][] = [];
  let run: IuiPoint[] = [];
  const cut = () => {
    if (run.length > 1) runs.push(run);
    run = [];
  };
  const visit = (t0: number, p0: IuiPoint | null, t1: number, p1: IuiPoint | null, depth: number): void => {
    const middle = (t0 + t1) / 2;
    const pm = at(middle);
    if (!p0 && !p1 && !pm) return cut();
    if (!p0 || !p1 || !pm) {
      // One side is undefined: close in on the edge.
      if (depth >= DEPTH + 10) {
        if (p1) {
          cut();
          run.push(p1);
        } else cut();
        return;
      }
      visit(t0, p0, middle, pm, depth + 1);
      visit(middle, pm, t1, p1, depth + 1);
      return;
    }
    const [dx, dy] = [p1.x - p0.x, p1.y - p0.y];
    const length = Math.hypot(dx, dy);
    const off = length < 1e-9 ? Math.hypot(pm.x - p0.x, pm.y - p0.y) : Math.abs(dx * (pm.y - p0.y) - dy * (pm.x - p0.x)) / length;
    const lopsided = Math.abs((pm.x - p0.x) * dx + (pm.y - p0.y) * dy - (length * length) / 2) > 0.45 * length * length;
    const rough = off > tolerance || (length > 4 && lopsided);
    if (rough && depth < DEPTH) {
      visit(t0, p0, middle, pm, depth + 1);
      visit(middle, pm, t1, p1, depth + 1);
      return;
    }
    if (rough && length > 4) {
      // A gap that stays wide however closely one looks is a jump.
      cut();
      run.push(p1);
      return;
    }
    if (off > tolerance / 4) run.push(pm);
    run.push(p1);
  };
  let [t0, p0] = [from, at(from)];
  if (p0) run.push(p0);
  for (let i = 1; i <= samples; i++) {
    const t1 = from + ((to - from) * i) / samples;
    // Slightly uneven steps keep regular waves from hiding between them.
    const t = i === samples ? to : t1 + ((to - from) / samples) * 0.23 * Math.sin(i * 2.4);
    const p1 = at(t);
    visit(t0, p0, t, p1, 0);
    [t0, p0] = [t, p1];
  }
  cut();
  return new IuiPath(runs.map((points) => line(points)));
}

/** Graph of `y = f(x)`. Parts far outside the plane are cut off. */
export function iuiPlotFunction(
  plane: IuiPlane,
  f: (x: number) => number,
  options: IuiCurveOptions & { from?: number; to?: number } = {},
): IuiPath {
  const [a, b] = [plane.x.toRange(options.from ?? plane.x.domain[0]), plane.x.toRange(options.to ?? plane.x.domain[1])];
  if (a === null || b === null) throw new IuiError("invalid-argument", "the limits have no place on the x axis");
  const [top, bottom] = [Math.min(...plane.y.range), Math.max(...plane.y.range)];
  const margin = bottom - top;
  // Going along the screen rather than the values keeps detail even on log axes.
  return iuiTraceCurve(
    (x) => {
      const y = plane.y.toRange(f(plane.x.toDomain(x)));
      return y === null || y < top - margin || y > bottom + margin ? null : { x, y };
    },
    a,
    b,
    options,
  );
}

/** Curve whose two coordinates follow a parameter. */
export function iuiPlotParametric(
  plane: IuiPlane,
  f: (t: number) => IuiPoint,
  from: number,
  to: number,
  options: IuiCurveOptions = {},
): IuiPath {
  return iuiTraceCurve((t) => iuiPlanePoint(plane, f(t)), from, to, options);
}

/** All points where `f(x, y)` is zero, such as circles or saddles. */
export function iuiPlotImplicit(plane: IuiPlane, f: (x: number, y: number) => number, cells = 80): IuiPath {
  const [left, right] = [Math.min(...plane.x.range), Math.max(...plane.x.range)];
  const [top, bottom] = [Math.min(...plane.y.range), Math.max(...plane.y.range)];
  const [columns, rows] = [Math.max(2, cells), Math.max(2, Math.round((cells * (bottom - top)) / (right - left)))];
  const px = (i: number) => left + ((right - left) * i) / columns;
  const py = (j: number) => top + ((bottom - top) * j) / rows;
  const sample = (x: number, y: number) => f(plane.x.toDomain(x), plane.y.toDomain(y));
  const grid = Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: columns + 1 }, (_, i) => sample(px(i), py(j))));
  /** Crossing on the edge between two corners, refined by bisection. */
  const crossings = new Map<string, IuiPoint | null>();
  const crossing = (i0: number, j0: number, i1: number, j1: number): string | null => {
    const key = `${i0},${j0},${i1},${j1}`;
    if (!crossings.has(key)) {
      let [low, high] = [0, 1];
      const from = grid[j0]![i0]!;
      const point = (t: number) => ({ x: px(i0) + (px(i1) - px(i0)) * t, y: py(j0) + (py(j1) - py(j0)) * t });
      for (let n = 0; n < 20; n++) {
        const middle = (low + high) / 2;
        const { x, y } = point(middle);
        if (sample(x, y) >= 0 === from >= 0) low = middle;
        else high = middle;
      }
      const found = point((low + high) / 2);
      // At a pole or a jump the sign changes as well, but the value does not come near zero.
      const isZero = Math.abs(sample(found.x, found.y)) <= 0.5 * Math.max(Math.abs(from), Math.abs(grid[j1]![i1]!));
      crossings.set(key, isZero ? found : null);
    }
    return crossings.get(key) ? key : null;
  };
  const links = new Map<string, string[]>();
  const connect = (a: string | null, b: string | null) => {
    if (a === null || b === null) return;
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const corners = [grid[j]![i]!, grid[j]![i + 1]!, grid[j + 1]![i + 1]!, grid[j + 1]![i]!];
      if (!corners.every(Number.isFinite)) continue;
      const above = corners.map((value) => value >= 0);
      const edges = [
        () => crossing(i, j, i + 1, j),
        () => crossing(i + 1, j, i + 1, j + 1),
        () => crossing(i, j + 1, i + 1, j + 1),
        () => crossing(i, j, i, j + 1),
      ];
      const hit = [0, 1, 2, 3].filter((k) => above[k] !== above[(k + 1) % 4]);
      if (hit.length === 2) connect(edges[hit[0]!]!(), edges[hit[1]!]!());
      if (hit.length === 4) {
        // Two branches pass through this cell. The middle tells which corners belong together.
        const same = sample((px(i) + px(i + 1)) / 2, (py(j) + py(j + 1)) / 2) >= 0 === above[0];
        const [a, b, c, d] = edges.map((edge) => edge()) as [string | null, string | null, string | null, string | null];
        if (same) {
          connect(a, b);
          connect(c, d);
        } else {
          connect(d, a);
          connect(b, c);
        }
      }
    }
  }
  const subpaths: IuiSubpath[] = [];
  const seen = new Set<string>();
  const follow = (start: string) => {
    const keys = [start];
    seen.add(start);
    for (let at: string | undefined = start; at; ) {
      at = links.get(at)!.find((next) => !seen.has(next));
      if (!at) break;
      seen.add(at);
      keys.push(at);
    }
    const closed = keys.length > 2 && links.get(keys[keys.length - 1]!)!.includes(start);
    subpaths.push(line(keys.map((key) => crossings.get(key)!), closed));
  };
  // Open lines first, from their ends, so that they are not begun in the middle.
  for (const [key, next] of links) if (next.length === 1 && !seen.has(key)) follow(key);
  for (const key of links.keys()) if (!seen.has(key)) follow(key);
  return new IuiPath(subpaths);
}

/** Region between a graph and a base line, or between two graphs. */
export function iuiPlotArea(
  plane: IuiPlane,
  f: (x: number) => number,
  from: number,
  to: number,
  base: number | ((x: number) => number) = 0,
): IuiPath {
  const [top, bottom] = [Math.min(...plane.y.range), Math.max(...plane.y.range)];
  const margin = bottom - top;
  // Values far outside are drawn at a fixed distance instead of being cut off, so the area keeps its shape.
  const place = (value: number) => {
    const y = plane.y.toRange(value);
    return y === null ? null : Math.min(bottom + margin, Math.max(top - margin, y));
  };
  const under = (x: number) => (typeof base === "number" ? (place(base) ?? bottom) : place(base(x)));
  const [first, last] = [plane.x.toRange(from), plane.x.toRange(to)];
  if (first === null || last === null) throw new IuiError("invalid-argument", "the limits have no place on the x axis");
  if (first === last) return new IuiPath();
  const trace = (g: (x: number) => number | null, start: number, end: number) =>
    iuiTraceCurve(
      (x) => {
        const y = g(plane.x.toDomain(x));
        return y === null ? null : { x, y };
      },
      start,
      end,
    ).subpaths.flatMap(({ curves }) => (curves.length > 0 ? [curves] : []));
  return new IuiPath(
    trace((x) => (under(x) === null ? null : place(f(x))), first, last).map((upper) => {
      const [start, end] = [upper[0]!.p0, upper[upper.length - 1]!.p3];
      const lower =
        typeof base === "number"
          ? [iuiLineCurve({ x: end.x, y: under(0)! }, { x: start.x, y: under(0)! })]
          : new IuiPath(trace(under, start.x, end.x).map((curves) => ({ curves, closed: false }))).reverse().subpaths;
      const back = lower.flatMap((part) => ("curves" in part ? part.curves : [part])).sort((a, b) => (b.p0.x - a.p0.x) * Math.sign(last - first));
      const curves = [...upper];
      for (const curve of [...back, iuiLineCurve(start, start)]) {
        const tip = curves[curves.length - 1]!.p3;
        if (Math.hypot(tip.x - curve.p0.x, tip.y - curve.p0.y) > 1e-9) curves.push(iuiLineCurve(tip, curve.p0));
        if (curve.p0 !== curve.p3) curves.push(curve);
      }
      return { closed: true, curves };
    }),
  );
}

export type IuiSampleRule = "left" | "middle" | "right";

/** Bars that approximate the area under a graph. */
export function iuiAreaBars(
  plane: IuiPlane,
  f: (x: number) => number,
  from: number,
  to: number,
  count: number,
  rule: IuiSampleRule = "left",
): { boxes: (IuiBox & { value: number })[]; sum: number } {
  if (!Number.isInteger(count) || count < 1) throw new IuiError("invalid-argument", "the number of bars must be a whole number above zero");
  const width = (to - from) / count;
  const share = { left: 0, middle: 0.5, right: 1 }[rule];
  const zero = plane.y.toRange(0) ?? Math.max(...plane.y.range);
  let sum = 0;
  const boxes = Array.from({ length: count }, (_, i) => {
    const value = f(from + (i + share) * width);
    sum += value * width;
    const [a, b] = [plane.x.toRange(from + i * width)!, plane.x.toRange(from + (i + 1) * width)!];
    const top = plane.y.toRange(value) ?? zero;
    return { x: Math.min(a, b), y: Math.min(top, zero), width: Math.abs(b - a), height: Math.abs(top - zero), value };
  });
  return { boxes, sum };
}

export function iuiDerivative(f: (x: number) => number): (x: number) => number {
  return (x) => {
    // Four points around cancel the error of the simple difference.
    const slope = (h: number) => (8 * (f(x + h) - f(x - h)) - (f(x + 2 * h) - f(x - 2 * h))) / (12 * h);
    const h = 1e-3 * Math.max(1, Math.abs(x));
    const wide = slope(h);
    if (Number.isFinite(wide) || !Number.isFinite(f(x))) return wide;
    // Next to the edge of where the function exists, the points have to move closer.
    for (let near = h / 10; near > h * 1e-6; near /= 10) if (Number.isFinite(slope(near))) return slope(near / 10);
    return wide;
  };
}

/**
 * Definite integral, with more points where the function is less smooth. NaN when there is
 * no finite area, because the function is undefined somewhere or grows without end.
 */
export function iuiIntegrate(f: (x: number) => number, from: number, to: number, tolerance = 1e-9): number {
  const area = (a: number, fa: number, fm: number, fb: number, b: number) => ((b - a) / 6) * (fa + 4 * fm + fb);
  let [calls, lost] = [0, 0];
  const visit = (a: number, fa: number, m: number, fm: number, b: number, fb: number, whole: number, allowed: number, depth: number): number => {
    const [l, r] = [(a + m) / 2, (m + b) / 2];
    const [fl, fr] = [f(l), f(r)];
    const [left, right] = [area(a, fa, fl, fm, m), area(m, fm, fr, fb, b)];
    const miss = left + right - whole;
    if (!Number.isFinite(miss)) return Number.NaN;
    // No sum can be more exact than the numbers it is made of.
    if (Math.abs(miss) <= 15 * Math.max(allowed, 1e-15 * (Math.abs(left) + Math.abs(right)))) return left + right + miss / 15;
    if (depth <= 0 || ++calls > 200_000) {
      lost += Math.abs(miss);
      return left + right + miss / 15;
    }
    return visit(a, fa, l, fl, m, fm, left, allowed / 2, depth - 1) + visit(m, fm, r, fr, b, fb, right, allowed / 2, depth - 1);
  };
  let sum = 0;
  // Starting with several pieces keeps periodic functions from looking flat.
  const pieces = 7;
  for (let i = 0; i < pieces; i++) {
    const [a, b] = [from + ((to - from) * i) / pieces, from + ((to - from) * (i + 1)) / pieces];
    const m = (a + b) / 2;
    const [fa, fm, fb] = [f(a), f(m), f(b)];
    sum += visit(a, fa, m, fm, b, fb, area(a, fa, fm, fb, b), tolerance / pieces, 30);
  }
  return lost > 1e-4 * Math.max(1, Math.abs(sum)) ? Number.NaN : sum;
}

/** Straight line that touches a graph, with a fixed length on screen. */
export function iuiTangentLine(plane: IuiPlane, f: (x: number) => number, x: number, length = 120): { from: IuiPoint; to: IuiPoint; slope: number } | null {
  const at = iuiPlanePoint(plane, { x, y: f(x) });
  const slope = iuiDerivative(f)(x);
  const step = (plane.x.domain[1] - plane.x.domain[0]) * 1e-4;
  const next = iuiPlanePoint(plane, { x: x + step, y: f(x) + slope * step });
  if (!at || !next) return null;
  const [dx, dy] = [next.x - at.x, next.y - at.y];
  const half = length / 2 / (Math.hypot(dx, dy) || 1);
  return { from: { x: at.x - dx * half, y: at.y - dy * half }, to: { x: at.x + dx * half, y: at.y + dy * half }, slope };
}
