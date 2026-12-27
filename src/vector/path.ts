import { IuiError } from "../core/errors.ts";
import { iuiClamp, iuiRound } from "../core/math.ts";
import { type IuiBox, type IuiMatrix, type IuiPoint, iuiBoxAround, iuiMatrixApply } from "../core/matrix.ts";

/** One cubic piece. Straight lines are cubics with handles at one and two thirds. */
export interface IuiCurve {
  readonly p0: IuiPoint;
  readonly p1: IuiPoint;
  readonly p2: IuiPoint;
  readonly p3: IuiPoint;
}

export interface IuiSubpath {
  readonly curves: readonly IuiCurve[];
  readonly closed: boolean;
}

/** The part of a canvas context that outlines are drawn into. */
export interface IuiPathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): void;
  closePath(): void;
}

export interface IuiPathSpot extends IuiPoint {
  /** Direction of travel in degrees. */
  angle: number;
}

const between = (a: IuiPoint, b: IuiPoint, t: number): IuiPoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const distance = (a: IuiPoint, b: IuiPoint) => Math.hypot(b.x - a.x, b.y - a.y);
const same = (a: IuiPoint, b: IuiPoint) => {
  const scale = Math.max(1, Math.abs(a.x), Math.abs(a.y));
  return Math.abs(a.x - b.x) <= 1e-9 * scale && Math.abs(a.y - b.y) <= 1e-9 * scale;
};

export function iuiLineCurve(p0: IuiPoint, p3: IuiPoint): IuiCurve {
  return { p0, p1: between(p0, p3, 1 / 3), p2: between(p0, p3, 2 / 3), p3 };
}

export function iuiIsStraight({ p0, p1, p2, p3 }: IuiCurve): boolean {
  const slack = 1e-6 * Math.max(1, Math.abs(p0.x), Math.abs(p0.y), Math.abs(p3.x), Math.abs(p3.y));
  return distance(p1, between(p0, p3, 1 / 3)) < slack && distance(p2, between(p0, p3, 2 / 3)) < slack;
}

export function iuiCurvePoint({ p0, p1, p2, p3 }: IuiCurve, t: number): IuiPoint {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

/** Rate of change with respect to the curve parameter. */
export function iuiCurveSlope({ p0, p1, p2, p3 }: IuiCurve, t: number): IuiPoint {
  const u = 1 - t;
  const a = 3 * u * u;
  const b = 6 * u * t;
  const c = 3 * t * t;
  return {
    x: a * (p1.x - p0.x) + b * (p2.x - p1.x) + c * (p3.x - p2.x),
    y: a * (p1.y - p0.y) + b * (p2.y - p1.y) + c * (p3.y - p2.y),
  };
}

export function iuiCurveSplit({ p0, p1, p2, p3 }: IuiCurve, t: number): [IuiCurve, IuiCurve] {
  const a = between(p0, p1, t);
  const b = between(p1, p2, t);
  const c = between(p2, p3, t);
  const d = between(a, b, t);
  const e = between(b, c, t);
  const mid = between(d, e, t);
  return [
    { p0, p1: a, p2: d, p3: mid },
    { p0: mid, p1: e, p2: c, p3 },
  ];
}

export function iuiCurveSlice(curve: IuiCurve, from: number, to: number): IuiCurve {
  if (from <= 0 && to >= 1) return curve;
  const tail = from <= 0 ? curve : iuiCurveSplit(curve, from)[1];
  return to >= 1 ? tail : iuiCurveSplit(tail, from >= 1 ? 1 : (to - from) / (1 - from))[0];
}

export function iuiCurveReverse({ p0, p1, p2, p3 }: IuiCurve): IuiCurve {
  return { p0: p3, p1: p2, p2: p1, p3: p0 };
}

/** Exact box, from the points where the curve turns around. */
export function iuiCurveBounds(curve: IuiCurve): IuiBox {
  const { p0, p1, p2, p3 } = curve;
  const points = [p0, p3];
  for (const axis of ["x", "y"] as const) {
    const a = -p0[axis] + 3 * p1[axis] - 3 * p2[axis] + p3[axis];
    const b = 2 * (p0[axis] - 2 * p1[axis] + p2[axis]);
    const c = p1[axis] - p0[axis];
    const scale = Math.abs(a) + Math.abs(b) + Math.abs(c);
    let roots: number[] = [];
    if (Math.abs(a) <= 1e-12 * scale) roots = b === 0 ? [] : [-c / b];
    else {
      const inside = b * b - 4 * a * c;
      if (inside >= 0) roots = [(-b + Math.sqrt(inside)) / (2 * a), (-b - Math.sqrt(inside)) / (2 * a)];
    }
    for (const t of roots) if (t > 0 && t < 1) points.push(iuiCurvePoint(curve, t));
  }
  return iuiBoxAround(points)!;
}

const PIECES = 32;
/** Five-point Gauss rule: position on `[-1, 1]` and weight. */
const GAUSS = [
  [0, 0.5688888888888889],
  [-0.5384693101056831, 0.47862867049936647],
  [0.5384693101056831, 0.47862867049936647],
  [-0.906179845938664, 0.23692688505618908],
  [0.906179845938664, 0.23692688505618908],
] as const;

/** Running length after each of `PIECES` equal parameter steps. */
function lengthTable(curve: IuiCurve): number[] {
  const table = [0];
  if (iuiIsStraight(curve)) {
    const total = distance(curve.p0, curve.p3);
    for (let i = 1; i <= PIECES; i++) table.push((total * i) / PIECES);
    return table;
  }
  const half = 0.5 / PIECES;
  for (let i = 0; i < PIECES; i++) {
    const middle = (i + 0.5) / PIECES;
    let sum = 0;
    for (const [x, weight] of GAUSS) {
      const slope = iuiCurveSlope(curve, middle + x * half);
      sum += weight * Math.hypot(slope.x, slope.y);
    }
    table.push(table[i]! + sum * half);
  }
  return table;
}

interface MeasuredCurve {
  curve: IuiCurve;
  table: number[];
  length: number;
  subpath: number;
}

function parameterAt({ curve, table, length }: MeasuredCurve, along: number): number {
  if (along <= 0 || length === 0) return 0;
  if (along >= length) return 1;
  let i = 1;
  while (i < PIECES && table[i]! < along) i++;
  const low = table[i - 1]!;
  const span = table[i]! - low;
  let t = (i - 1 + (span === 0 ? 0 : (along - low) / span)) / PIECES;
  // Corrects what the straight guess inside the interval leaves over.
  const from = (i - 1) / PIECES;
  for (let round = 0; round < 3; round++) {
    const half = (t - from) / 2;
    let reached = low;
    for (const [x, weight] of GAUSS) {
      const slope = iuiCurveSlope(curve, from + half + x * half);
      reached += weight * half * Math.hypot(slope.x, slope.y);
    }
    const speed = iuiCurveSlope(curve, t);
    const rate = Math.hypot(speed.x, speed.y);
    if (rate < 1e-9 || Math.abs(reached - along) < 1e-7 * length) break;
    t = iuiClamp(t - (reached - along) / rate, from, i / PIECES);
  }
  return t;
}

/** Outline made of cubic curves. Never changes once made, so measurements are kept. */
export class IuiPath {
  readonly subpaths: readonly IuiSubpath[];
  #measured: { parts: MeasuredCurve[]; length: number } | null = null;

  constructor(subpaths: readonly IuiSubpath[] = []) {
    this.subpaths = subpaths
      .filter((subpath) => subpath.curves.length > 0)
      .map((subpath) => {
        const [first, last] = [subpath.curves[0]!.p0, subpath.curves[subpath.curves.length - 1]!.p3];
        if (!subpath.closed || same(first, last)) return subpath;
        return { closed: true, curves: [...subpath.curves, iuiLineCurve(last, first)] };
      });
  }

  static parse(data: string): IuiPath {
    const { path, error } = iuiReadPath(data);
    if (error) throw new IuiError("parse-failed", error);
    return path;
  }

  get isEmpty(): boolean {
    return this.subpaths.length === 0;
  }

  get curves(): IuiCurve[] {
    return this.subpaths.flatMap((subpath) => subpath.curves);
  }

  get length(): number {
    return this.#measure().length;
  }

  bounds(): IuiBox | null {
    return iuiBoxAround(
      this.curves.flatMap((curve) => {
        const { x, y, width, height } = iuiCurveBounds(curve);
        return [
          { x, y },
          { x: x + width, y: y + height },
        ];
      }),
    );
  }

  /** Enclosed area. Positive when it runs clockwise on screen. */
  area(): number {
    let sum = 0;
    for (const subpath of this.subpaths) sum += iuiSubpathArea(subpath);
    return sum;
  }

  transform(matrix: IuiMatrix): IuiPath {
    const move = (point: IuiPoint) => iuiMatrixApply(matrix, point);
    return new IuiPath(
      this.subpaths.map(({ curves, closed }) => ({
        closed,
        curves: curves.map(({ p0, p1, p2, p3 }) => ({ p0: move(p0), p1: move(p1), p2: move(p2), p3: move(p3) })),
      })),
    );
  }

  reverse(): IuiPath {
    return new IuiPath(
      this.subpaths.map(({ curves, closed }) => ({ closed, curves: [...curves].reverse().map(iuiCurveReverse) })),
    );
  }

  /** All outlines of both, painted as one shape. */
  concat(...others: readonly IuiPath[]): IuiPath {
    return new IuiPath([...this.subpaths, ...others.flatMap((other) => other.subpaths)]);
  }

  /** Place and direction after a share of the length, at even speed. */
  at(progress: number): IuiPathSpot {
    const { parts, length } = this.#measure();
    if (parts.length === 0) return { x: 0, y: 0, angle: 0 };
    let along = iuiClamp(progress, 0, 1) * length;
    let part = parts[parts.length - 1]!;
    for (const candidate of parts) {
      if (along <= candidate.length) {
        part = candidate;
        break;
      }
      along -= candidate.length;
    }
    const t = progress >= 1 ? 1 : parameterAt(part, along);
    const { x, y } = iuiCurvePoint(part.curve, t);
    return { x, y, angle: directionAt(part.curve, t) };
  }

  /**
   * The stretch between two shares of the length. `each` cuts every outline on its own,
   * otherwise they count as one long line. Going past the end wraps around.
   */
  slice(from: number, to: number, options: { each?: boolean } = {}): IuiPath {
    if (!(to > from)) return new IuiPath();
    if (to - from >= 1) return this;
    if (options.each && this.subpaths.length > 1) {
      return new IuiPath(this.subpaths.flatMap((subpath) => new IuiPath([subpath]).slice(from, to).subpaths));
    }
    const shift = Math.floor(from);
    const start = from - shift;
    const end = to - shift;
    if (end <= 1) return this.#cut(start, end);
    const tail = this.#cut(start, 1);
    const head = this.#cut(0, end - 1);
    if (this.subpaths.length === 1 && this.subpaths[0]!.closed) {
      return new IuiPath([{ curves: [...tail.curves, ...head.curves], closed: false }]);
    }
    return tail.concat(head);
  }

  /** Closest place on the outline, with the share of the length at which it lies. */
  nearest(point: IuiPoint): (IuiPathSpot & { progress: number; distance: number }) | null {
    const { parts, length } = this.#measure();
    let best: { t: number; gap: number; part: MeasuredCurve; before: number } | null = null;
    let before = 0;
    for (const part of parts) {
      const gapAt = (t: number) => distance(iuiCurvePoint(part.curve, t), point);
      let t = 0;
      let gap = Infinity;
      for (let i = 0; i <= 24; i++) {
        const here = gapAt(i / 24);
        if (here < gap) {
          gap = here;
          t = i / 24;
        }
      }
      for (let step = 1 / 48; step > 1e-7; step /= 2) {
        for (const next of [t - step, t + step]) {
          if (next < 0 || next > 1) continue;
          const here = gapAt(next);
          if (here < gap) {
            gap = here;
            t = next;
          }
        }
      }
      if (!best || gap < best.gap) best = { t, gap, part, before };
      before += part.length;
    }
    if (!best) return null;
    const { part, t, gap } = best;
    const inside = iuiCurveSlice(part.curve, 0, t);
    const along = best.before + (t === 0 ? 0 : (lengthTable(inside).at(-1) ?? 0));
    const { x, y } = iuiCurvePoint(part.curve, t);
    return { x, y, angle: directionAt(part.curve, t), distance: gap, progress: length === 0 ? 0 : Math.min(1, along / length) };
  }

  /** Straight pieces that stay within `tolerance` of the curve. */
  flatten(tolerance = 0.25): IuiPoint[][] {
    return this.subpaths.map(({ curves }) => {
      const points: IuiPoint[] = [curves[0]!.p0];
      for (const curve of curves) {
        const { p0, p1, p2, p3 } = curve;
        const bend = Math.max(
          Math.hypot(p0.x - 2 * p1.x + p2.x, p0.y - 2 * p1.y + p2.y),
          Math.hypot(p1.x - 2 * p2.x + p3.x, p1.y - 2 * p2.y + p3.y),
        );
        const count = iuiIsStraight(curve) ? 1 : iuiClamp(Math.ceil(Math.sqrt((0.75 * bend) / tolerance)), 1, 200);
        for (let i = 1; i <= count; i++) points.push(iuiCurvePoint(curve, i / count));
      }
      return points;
    });
  }

  /** Even-odd or nonzero test, as used for filling. */
  contains(point: IuiPoint, rule: "nonzero" | "evenodd" = "nonzero"): boolean {
    let winding = 0;
    let crossings = 0;
    for (const line of this.flatten(0.1)) {
      for (let i = 0; i < line.length; i++) {
        const a = line[i]!;
        const b = line[(i + 1) % line.length]!;
        if (a.y <= point.y === b.y <= point.y) continue;
        if (a.x + ((point.y - a.y) / (b.y - a.y)) * (b.x - a.x) <= point.x) continue;
        crossings++;
        winding += b.y > a.y ? 1 : -1;
      }
    }
    return rule === "evenodd" ? crossings % 2 === 1 : winding !== 0;
  }

  /** Draws the outline into a canvas context or `Path2D`. */
  trace(sink: IuiPathSink): void {
    for (const { curves, closed } of this.subpaths) {
      sink.moveTo(curves[0]!.p0.x, curves[0]!.p0.y);
      for (const [i, curve] of curves.entries()) {
        const { p1, p2, p3 } = curve;
        if (!iuiIsStraight(curve)) sink.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
        else if (!(closed && i === curves.length - 1 && i > 0)) sink.lineTo(p3.x, p3.y);
      }
      if (closed) sink.closePath();
    }
  }

  /** SVG path data. */
  toString(digits = 3): string {
    const out: string[] = [];
    const n = (value: number) => String(iuiRound(value, digits));
    this.trace({
      moveTo: (x, y) => out.push(`M${n(x)} ${n(y)}`),
      lineTo: (x, y) => out.push(`L${n(x)} ${n(y)}`),
      bezierCurveTo: (a, b, c, d, x, y) => out.push(`C${n(a)} ${n(b)} ${n(c)} ${n(d)} ${n(x)} ${n(y)}`),
      closePath: () => out.push("Z"),
    });
    return out.join("");
  }

  #measure(): { parts: MeasuredCurve[]; length: number } {
    if (this.#measured) return this.#measured;
    const parts = this.subpaths.flatMap(({ curves }, subpath) =>
      curves.map((curve): MeasuredCurve => {
        const table = lengthTable(curve);
        return { curve, table, length: table[PIECES]!, subpath };
      }),
    );
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    return (this.#measured = { parts, length });
  }

  #cut(from: number, to: number): IuiPath {
    const { parts, length } = this.#measure();
    if (from <= 0 && to >= 1) return this;
    const [start, end] = [from * length, to * length];
    const kept = new Map<number, IuiCurve[]>();
    let before = 0;
    for (const part of parts) {
      const after = before + part.length;
      if (after > start && before < end && part.length > 0) {
        const a = start <= before ? 0 : parameterAt(part, start - before);
        const b = end >= after ? 1 : parameterAt(part, end - before);
        if (b > a) {
          const list = kept.get(part.subpath) ?? [];
          list.push(iuiCurveSlice(part.curve, a, b));
          kept.set(part.subpath, list);
        }
      }
      before = after;
    }
    return new IuiPath(
      [...kept].map(([index, curves]) => {
        const source = this.subpaths[index]!;
        return { curves, closed: source.closed && curves.length === source.curves.length && curves.every((c, i) => c === source.curves[i]) };
      }),
    );
  }
}

export function iuiSubpathArea({ curves }: IuiSubpath): number {
  let sum = 0;
  for (const curve of curves) {
    // The integrand has degree five, which a three-point rule integrates exactly.
    for (const [x, weight] of [
      [0, 8 / 9],
      [-Math.sqrt(0.6), 5 / 9],
      [Math.sqrt(0.6), 5 / 9],
    ] as const) {
      const t = 0.5 + x / 2;
      const at = iuiCurvePoint(curve, t);
      const slope = iuiCurveSlope(curve, t);
      sum += (weight / 2) * (at.x * slope.y - at.y * slope.x) * 0.5;
    }
  }
  const [first, last] = [curves[0]!.p0, curves[curves.length - 1]!.p3];
  return sum + (last.x * first.y - last.y * first.x) / 2;
}

/** Handles may sit on their end point, where the slope is zero; then a nearby chord gives the direction. */
function directionAt(curve: IuiCurve, t: number): number {
  let slope = iuiCurveSlope(curve, t);
  if (Math.hypot(slope.x, slope.y) < 1e-9) {
    const [a, b] = t > 0.5 ? [iuiCurvePoint(curve, t - 1e-3), iuiCurvePoint(curve, t)] : [iuiCurvePoint(curve, t), iuiCurvePoint(curve, t + 1e-3)];
    slope = { x: b.x - a.x, y: b.y - a.y };
  }
  return (Math.atan2(slope.y, slope.x) * 180) / Math.PI;
}

/** Collects drawing commands into a path. */
export class IuiPathBuilder implements IuiPathSink {
  #subpaths: IuiSubpath[] = [];
  #curves: IuiCurve[] = [];
  #start: IuiPoint = { x: 0, y: 0 };
  #point: IuiPoint = { x: 0, y: 0 };

  get point(): IuiPoint {
    return this.#point;
  }

  moveTo(x: number, y: number): this {
    this.#flush(false);
    this.#start = this.#point = { x, y };
    return this;
  }

  lineTo(x: number, y: number): this {
    return this.#push(iuiLineCurve(this.#point, { x, y }));
  }

  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): this {
    return this.#push({ p0: this.#point, p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 }, p3: { x, y } });
  }

  quadraticCurveTo(cx: number, cy: number, x: number, y: number): this {
    const [p0, control, p3] = [this.#point, { x: cx, y: cy }, { x, y }];
    return this.#push({ p0, p1: between(p0, control, 2 / 3), p2: between(p3, control, 2 / 3), p3 });
  }

  /** Part of an ellipse around a centre, angles in degrees. A full turn or more draws the whole ellipse. */
  arc(cx: number, cy: number, rx: number, ry: number, from: number, sweep: number, tilt = 0): this {
    const span = iuiClamp(sweep, -360, 360);
    const count = Math.max(1, Math.ceil(Math.abs(span) / 90 - 1e-9));
    const step = (span / count) * (Math.PI / 180);
    const reach = (4 / 3) * Math.tan(step / 4);
    const [cos, sin] = [Math.cos((tilt * Math.PI) / 180), Math.sin((tilt * Math.PI) / 180)];
    const place = (x: number, y: number): IuiPoint => ({
      x: cx + rx * x * cos - ry * y * sin,
      y: cy + rx * x * sin + ry * y * cos,
    });
    let angle = (from * Math.PI) / 180;
    for (let i = 0; i < count; i++) {
      const [c0, s0] = [Math.cos(angle), Math.sin(angle)];
      angle += step;
      const [c1, s1] = [Math.cos(angle), Math.sin(angle)];
      const p1 = place(c0 - reach * s0, s0 + reach * c0);
      const p2 = place(c1 + reach * s1, s1 - reach * c1);
      const p3 = place(c1, s1);
      this.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
    }
    return this;
  }

  /** Elliptical arc given by its end point, as in SVG path data. */
  arcTo(rx: number, ry: number, tilt: number, large: boolean, clockwise: boolean, x: number, y: number): this {
    const { x: x0, y: y0 } = this.#point;
    let [a, b] = [Math.abs(rx), Math.abs(ry)];
    if (x0 === x && y0 === y) return this;
    if (a === 0 || b === 0) return this.lineTo(x, y);
    const [cos, sin] = [Math.cos((tilt * Math.PI) / 180), Math.sin((tilt * Math.PI) / 180)];
    const [hx, hy] = [(x0 - x) / 2, (y0 - y) / 2];
    const u = cos * hx + sin * hy;
    const v = -sin * hx + cos * hy;
    const stretch = Math.hypot(u / a, v / b);
    if (stretch > 1) {
      a *= stretch;
      b *= stretch;
    }
    const spare = Math.max(0, 1 / ((u / a) ** 2 + (v / b) ** 2) - 1);
    const side = Math.sqrt(spare) * (large === clockwise ? -1 : 1);
    const [mx, my] = [(side * a * v) / b, (-side * b * u) / a];
    const cx = cos * mx - sin * my + (x0 + x) / 2;
    const cy = sin * mx + cos * my + (y0 + y) / 2;
    const from = Math.atan2((v - my) / b, (u - mx) / a);
    let sweep = Math.atan2((-v - my) / b, (-u - mx) / a) - from;
    if (clockwise && sweep < 0) sweep += 2 * Math.PI;
    if (!clockwise && sweep > 0) sweep -= 2 * Math.PI;
    const before = this.#curves.length;
    this.arc(cx, cy, a, b, (from * 180) / Math.PI, (sweep * 180) / Math.PI, tilt);
    // Ends exactly where it was told to, whatever the trigonometry says.
    if (this.#curves.length > before) this.#curves.push({ ...this.#curves.pop()!, p3: { x, y } });
    this.#point = { x, y };
    return this;
  }

  closePath(): this {
    if (this.#curves.length > 0 && !same(this.#point, this.#start)) this.lineTo(this.#start.x, this.#start.y);
    this.#flush(true);
    this.#point = this.#start;
    return this;
  }

  build(): IuiPath {
    this.#flush(false);
    return new IuiPath(this.#subpaths);
  }

  #push(curve: IuiCurve): this {
    this.#curves.push(curve);
    this.#point = curve.p3;
    return this;
  }

  #flush(closed: boolean): void {
    if (this.#curves.length > 0) this.#subpaths.push({ curves: this.#curves, closed });
    this.#curves = [];
  }
}

const ARGUMENTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

interface Handle {
  kind: "C" | "Q";
  point: IuiPoint;
}

/** Reads SVG path data. After a mistake it keeps what came before, as browsers do, and says what is wrong. */
export function iuiReadPath(data: string): { path: IuiPath; error?: string } {
  const builder = new IuiPathBuilder();
  const number = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/iy;
  const flag = /[\s,]*([01])/y;
  const letter = /[\s,]*([a-z])/iy;
  let at = 0;
  let command = "";
  let begun = false;
  let handle: Handle | null = null;
  const fail = (reason: string) => ({ path: builder.build(), error: `path data is invalid at character ${at}: ${reason}` });
  const read = (pattern: RegExp): string | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(data);
    if (!match) return null;
    at = pattern.lastIndex;
    return match[1]!;
  };

  while (/[^\s,]/.test(data.slice(at))) {
    const next = read(letter);
    if (next) command = next;
    else if (command === "" || command.toUpperCase() === "Z") return fail("a command letter is missing");
    else if (command === "M") command = "L";
    else if (command === "m") command = "l";
    const kind = command.toUpperCase();
    const count = ARGUMENTS[kind];
    if (count === undefined) return fail(`"${command}" is not a path command`);
    if (!begun && kind !== "M") return fail("a path must begin with a move");
    begun = true;
    const args: number[] = [];
    for (let i = 0; i < count; i++) {
      const token = read(kind === "A" && (i === 3 || i === 4) ? flag : number);
      if (token === null) return fail(`"${command}" needs ${count} numbers`);
      args.push(Number(token));
    }
    const { x, y } = builder.point;
    const relative = command !== kind;
    const X = (i: number) => args[i]! + (relative ? x : 0);
    const Y = (i: number) => args[i]! + (relative ? y : 0);
    const mirrored = (wanted: "C" | "Q"): IuiPoint =>
      handle?.kind === wanted ? { x: 2 * x - handle.point.x, y: 2 * y - handle.point.y } : { x, y };
    let nextHandle: Handle | null = null;
    switch (kind) {
      case "M":
        builder.moveTo(X(0), Y(1));
        break;
      case "L":
        builder.lineTo(X(0), Y(1));
        break;
      case "H":
        builder.lineTo(X(0), y);
        break;
      case "V":
        builder.lineTo(x, Y(0));
        break;
      case "C":
        nextHandle = { kind: "C", point: { x: X(2), y: Y(3) } };
        builder.bezierCurveTo(X(0), Y(1), X(2), Y(3), X(4), Y(5));
        break;
      case "S": {
        const first = mirrored("C");
        nextHandle = { kind: "C", point: { x: X(0), y: Y(1) } };
        builder.bezierCurveTo(first.x, first.y, X(0), Y(1), X(2), Y(3));
        break;
      }
      case "Q":
        nextHandle = { kind: "Q", point: { x: X(0), y: Y(1) } };
        builder.quadraticCurveTo(X(0), Y(1), X(2), Y(3));
        break;
      case "T": {
        const control = mirrored("Q");
        nextHandle = { kind: "Q", point: control };
        builder.quadraticCurveTo(control.x, control.y, X(0), Y(1));
        break;
      }
      case "A":
        builder.arcTo(args[0]!, args[1]!, args[2]!, args[3] === 1, args[4] === 1, X(5), Y(6));
        break;
      case "Z":
        builder.closePath();
        break;
    }
    handle = nextHandle;
  }
  return { path: builder.build() };
}
