import { IuiError } from "../core/errors.ts";
import { iuiClamp } from "../core/math.ts";
import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { type IuiCurve, IuiPath, IuiPathBuilder, iuiIsStraight, iuiLineCurve } from "./path.ts";

/** One radius for all corners, or one each: top left, top right, bottom right, bottom left. */
export type IuiCornerRadius = number | readonly [number, number, number, number];

/** Runs clockwise from the top left corner. Radii too large for their side shrink together, as in CSS. */
export function iuiRectPath({ x, y, width, height }: IuiBox, radius: IuiCornerRadius = 0): IuiPath {
  const wanted = (typeof radius === "number" ? [radius, radius, radius, radius] : [...radius]).map((r) => Math.max(0, r));
  const [tl, tr, br, bl] = wanted as [number, number, number, number];
  const fit = Math.min(
    1,
    ...[
      [width, tl + tr],
      [height, tr + br],
      [width, br + bl],
      [height, bl + tl],
    ].map(([side, sum]) => (sum! > 0 ? Math.abs(side!) / sum! : 1)),
  );
  const [a, b, c, d] = [tl * fit, tr * fit, br * fit, bl * fit];
  const [right, bottom] = [x + width, y + height];
  const pen = new IuiPathBuilder().moveTo(x + a, y);
  pen.lineTo(right - b, y);
  if (b > 0) pen.arc(right - b, y + b, b, b, -90, 90);
  pen.lineTo(right, bottom - c);
  if (c > 0) pen.arc(right - c, bottom - c, c, c, 0, 90);
  pen.lineTo(x + d, bottom);
  if (d > 0) pen.arc(x + d, bottom - d, d, d, 90, 90);
  pen.lineTo(x, y + a);
  if (a > 0) pen.arc(x + a, y + a, a, a, 180, 90);
  return dropEmpty(pen.closePath().build());
}

/** Runs clockwise from the top. */
export function iuiEllipsePath(cx: number, cy: number, rx: number, ry: number = rx): IuiPath {
  return new IuiPathBuilder().moveTo(cx, cy - ry).arc(cx, cy, rx, ry, -90, 360).closePath().build();
}

/** Open arc, or a slice through the centre when `closed`. An inner radius turns the slice into a ring segment. */
export function iuiArcPath(
  cx: number,
  cy: number,
  radius: number,
  from: number,
  to: number,
  options: { closed?: boolean; innerRadius?: number } = {},
): IuiPath {
  const spot = (r: number, angle: number): IuiPoint => ({
    x: cx + r * Math.cos((angle * Math.PI) / 180),
    y: cy + r * Math.sin((angle * Math.PI) / 180),
  });
  const begin = spot(radius, from);
  const pen = new IuiPathBuilder().moveTo(begin.x, begin.y).arc(cx, cy, radius, radius, from, to - from);
  if (!options.closed) return pen.build();
  const inner = options.innerRadius ?? 0;
  if (Math.abs(to - from) >= 360) {
    pen.closePath();
    if (inner > 0) {
      const edge = spot(inner, to);
      pen.moveTo(edge.x, edge.y).arc(cx, cy, inner, inner, to, from - to).closePath();
    }
    return pen.build();
  }
  const edge = spot(inner, to);
  pen.lineTo(edge.x, edge.y);
  if (inner > 0) pen.arc(cx, cy, inner, inner, to, from - to);
  return pen.closePath().build();
}

export function iuiPolygonPath(points: readonly IuiPoint[], options: { closed?: boolean; radius?: number } = {}): IuiPath {
  const corners = points.filter((point, i) => i === 0 || Math.hypot(point.x - points[i - 1]!.x, point.y - points[i - 1]!.y) > 1e-9);
  if (corners.length < 2) return new IuiPath();
  const pen = new IuiPathBuilder().moveTo(corners[0]!.x, corners[0]!.y);
  for (const { x, y } of corners.slice(1)) pen.lineTo(x, y);
  if (options.closed ?? true) pen.closePath();
  const path = pen.build();
  return options.radius ? iuiRoundCorners(path, options.radius) : path;
}

export function iuiRegularPolygon(cx: number, cy: number, radius: number, sides: number, turn = 0): IuiPath {
  return iuiStarPath(cx, cy, radius, radius, sides, turn);
}

/** Star with alternating radii. Equal radii give a regular polygon. The first point is at the top. */
export function iuiStarPath(cx: number, cy: number, outer: number, inner: number, points: number, turn = 0): IuiPath {
  const count = Math.floor(points);
  if (!(count >= 3)) throw new IuiError("invalid-argument", "a polygon needs at least three points");
  const plain = outer === inner;
  const total = plain ? count : count * 2;
  return iuiPolygonPath(
    Array.from({ length: total }, (_, i) => {
      const angle = ((turn - 90 + (360 * i) / total) * Math.PI) / 180;
      const radius = plain || i % 2 === 0 ? outer : inner;
      return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
    }),
  );
}

/** Replaces corners between straight lines with arcs. Uses at most half of each neighbouring line. */
export function iuiRoundCorners(path: IuiPath, radius: number): IuiPath {
  if (!(radius > 0)) return path;
  return new IuiPath(
    path.subpaths.map(({ curves, closed }) => {
      const count = curves.length;
      const size = (c: IuiCurve) => Math.hypot(c.p3.x - c.p0.x, c.p3.y - c.p0.y);
      const cuts = curves.map((curve, i) => {
        const next = curves[i + 1] ?? (closed ? curves[0] : undefined);
        if (!next || next === curve || !iuiIsStraight(curve) || !iuiIsStraight(next)) return null;
        const [a, b] = [size(curve), size(next)];
        if (a === 0 || b === 0) return null;
        const into = { x: (curve.p3.x - curve.p0.x) / a, y: (curve.p3.y - curve.p0.y) / a };
        const out = { x: (next.p3.x - next.p0.x) / b, y: (next.p3.y - next.p0.y) / b };
        const turn = Math.atan2(into.x * out.y - into.y * out.x, into.x * out.x + into.y * out.y);
        if (Math.abs(turn) < 1e-4 || Math.PI - Math.abs(turn) < 1e-4) return null;
        const lean = Math.tan(Math.abs(turn) / 2);
        const cut = Math.min(radius * lean, a / 2, b / 2);
        const reach = (4 / 3) * Math.tan(Math.abs(turn) / 4) * (cut / lean);
        return { cut, into, out, reach, corner: curve.p3 };
      });
      const result: IuiCurve[] = [];
      for (const [i, curve] of curves.entries()) {
        const before = cuts[i - 1] ?? (i === 0 && closed ? cuts[count - 1] : null);
        const after = cuts[i];
        const from = before ? shift(before.corner, before.out, before.cut) : curve.p0;
        const to = after ? shift(after.corner, after.into, -after.cut) : curve.p3;
        if (before || after) {
          if (Math.hypot(to.x - from.x, to.y - from.y) > 1e-9) result.push(iuiLineCurve(from, to));
        } else result.push(curve);
        if (!after) continue;
        const end = shift(after.corner, after.out, after.cut);
        result.push({ p0: to, p1: shift(to, after.into, after.reach), p2: shift(end, after.out, -after.reach), p3: end });
      }
      return { curves: result, closed };
    }),
  );
}

/** Smooth line through every point, with even curvature. */
export function iuiSmoothPath(points: readonly IuiPoint[], options: { closed?: boolean } = {}): IuiPath {
  const closed = (options.closed ?? false) && points.length > 2;
  const n = closed ? points.length : points.length - 1;
  if (n < 1) return new IuiPath();
  if (n === 1) return new IuiPath([{ curves: [iuiLineCurve(points[0]!, points[1]!)], closed: false }]);
  const solve = (axis: "x" | "y"): number[] => {
    const value = (i: number) => points[i % points.length]![axis];
    const below = new Array<number>(n).fill(1);
    const middle = new Array<number>(n).fill(4);
    const above = new Array<number>(n).fill(1);
    const right = Array.from({ length: n }, (_, i) => 4 * value(i) + 2 * value(i + 1));
    if (closed) return solveRing(right);
    middle[0] = 2;
    right[0] = value(0) + 2 * value(1);
    below[n - 1] = 2;
    middle[n - 1] = 7;
    right[n - 1] = 8 * value(n - 1) + value(n);
    return solveBand(below, middle, above, right);
  };
  const [hx, hy] = [solve("x"), solve("y")];
  const curves = Array.from({ length: n }, (_, i): IuiCurve => {
    const [p0, p3] = [points[i]!, points[(i + 1) % points.length]!];
    const j = (i + 1) % n;
    const last = !closed && i === n - 1;
    return {
      p0,
      p1: { x: hx[i]!, y: hy[i]! },
      p2: last ? { x: (p3.x + hx[i]!) / 2, y: (p3.y + hy[i]!) / 2 } : { x: 2 * p3.x - hx[j]!, y: 2 * p3.y - hy[j]! },
      p3,
    };
  });
  return new IuiPath([{ curves, closed }]);
}

/** Elimination for a matrix with entries only next to its diagonal. */
function solveBand(below: number[], middle: number[], above: number[], right: number[]): number[] {
  const n = right.length;
  const [m, r] = [[...middle], [...right]];
  for (let i = 1; i < n; i++) {
    const factor = below[i]! / m[i - 1]!;
    m[i]! -= factor * above[i - 1]!;
    r[i]! -= factor * r[i - 1]!;
  }
  const result = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) result[i] = (r[i]! - (i < n - 1 ? above[i]! * result[i + 1]! : 0)) / m[i]!;
  return result;
}

/** The same with ones in the two far corners, for closed lines: solved twice and combined. */
function solveRing(right: number[]): number[] {
  const n = right.length;
  const ones = new Array<number>(n).fill(1);
  const middle = new Array<number>(n).fill(4);
  middle[0] = 3;
  middle[n - 1] = 3;
  const corner = new Array<number>(n).fill(0);
  corner[0] = 1;
  corner[n - 1] = 1;
  const plain = solveBand(ones, middle, ones, right);
  const extra = solveBand(ones, middle, ones, corner);
  const factor = (plain[0]! + plain[n - 1]!) / (1 + extra[0]! + extra[n - 1]!);
  return plain.map((value, i) => value - factor * extra[i]!);
}

export type IuiSide = "top" | "right" | "bottom" | "left";

const SIDES: Record<IuiSide, IuiPoint> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

/** Curve from one box to another that leaves and arrives square to their sides. */
export function iuiConnectorPath(
  from: IuiBox,
  to: IuiBox,
  options: { fromSide?: IuiSide; toSide?: IuiSide; bend?: number } = {},
): IuiPath {
  const middle = (box: IuiBox): IuiPoint => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const [a, b] = [middle(from), middle(to)];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const sideways = Math.abs(dx) >= Math.abs(dy);
  const leave = options.fromSide ?? (sideways ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top");
  const enter = options.toSide ?? (sideways ? (dx >= 0 ? "left" : "right") : dy >= 0 ? "top" : "bottom");
  const edge = (box: IuiBox, center: IuiPoint, side: IuiSide): IuiPoint => ({
    x: center.x + (SIDES[side].x * box.width) / 2,
    y: center.y + (SIDES[side].y * box.height) / 2,
  });
  const [p0, p3] = [edge(from, a, leave), edge(to, b, enter)];
  const reach = Math.hypot(p3.x - p0.x, p3.y - p0.y) * iuiClamp(options.bend ?? 0.45, 0, 2);
  return new IuiPath([
    { curves: [{ p0, p1: shift(p0, SIDES[leave], reach), p2: shift(p3, SIDES[enter], reach), p3 }], closed: false },
  ]);
}

function shift(point: IuiPoint, direction: IuiPoint, by: number): IuiPoint {
  return { x: point.x + direction.x * by, y: point.y + direction.y * by };
}

function dropEmpty(path: IuiPath): IuiPath {
  return new IuiPath(
    path.subpaths.map(({ curves, closed }) => ({
      closed,
      curves: curves.filter(({ p0, p3 }) => Math.hypot(p3.x - p0.x, p3.y - p0.y) > 1e-9),
    })),
  );
}
