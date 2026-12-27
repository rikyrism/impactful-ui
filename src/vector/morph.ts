import { iuiLerp } from "../core/math.ts";
import type { IuiPoint } from "../core/matrix.ts";
import { type IuiCurve, IuiPath, type IuiSubpath, iuiCurveReverse, iuiCurveSlice, iuiSubpathArea } from "./path.ts";

export type IuiPathMorph = (t: number) => IuiPath;

const gap = (a: IuiPoint, b: IuiPoint) => Math.hypot(b.x - a.x, b.y - a.y);

function reach(curve: IuiCurve): number {
  return gap(curve.p0, curve.p1) + gap(curve.p1, curve.p2) + gap(curve.p2, curve.p3);
}

function center({ curves }: IuiSubpath): IuiPoint {
  let x = 0;
  let y = 0;
  let total = 0;
  for (const curve of curves) {
    const weight = reach(curve) + 1e-9;
    x += ((curve.p0.x + curve.p3.x) / 2) * weight;
    y += ((curve.p0.y + curve.p3.y) / 2) * weight;
    total += weight;
  }
  return { x: x / total, y: y / total };
}

/** Splits the longest curves until there are `count`, which leaves the outline unchanged. */
function divide(curves: readonly IuiCurve[], count: number): IuiCurve[] {
  const pieces = curves.map((curve) => ({ size: reach(curve), parts: 1 }));
  for (let have = curves.length; have < count; have++) {
    let widest = pieces[0]!;
    for (const piece of pieces) if (piece.size / piece.parts > widest.size / widest.parts) widest = piece;
    widest.parts++;
  }
  return curves.flatMap((curve, i) => {
    const { parts } = pieces[i]!;
    return parts === 1 ? [curve] : Array.from({ length: parts }, (_, k) => iuiCurveSlice(curve, k / parts, (k + 1) / parts));
  });
}

/** Travel between two outlines when curve `i` meets curve `i + turn`, ignoring where the shapes stand. */
function travel(a: readonly IuiCurve[], b: readonly IuiCurve[], turn: number, ca: IuiPoint, cb: IuiPoint): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const [from, to] = [a[i]!.p0, b[(i + turn) % b.length]!.p0];
    sum += (from.x - ca.x - to.x + cb.x) ** 2 + (from.y - ca.y - to.y + cb.y) ** 2;
  }
  return sum;
}

function align(from: IuiSubpath, to: IuiSubpath): [IuiCurve[], IuiCurve[]] {
  const count = Math.max(from.curves.length, to.curves.length, from.closed && to.closed ? 8 : 1);
  const a = divide(from.curves, count);
  let b = divide(to.curves, count);
  const [ca, cb] = [center(from), center(to)];
  const flip = (curves: IuiCurve[]) => [...curves].reverse().map(iuiCurveReverse);
  if (!from.closed || !to.closed) {
    if (!to.closed) {
      const flipped = flip(b);
      if (travel(a, flipped, 0, ca, cb) < travel(a, b, 0, ca, cb)) b = flipped;
      return [a, b];
    }
  } else if (iuiSubpathArea(from) * iuiSubpathArea(to) < 0) b = flip(b);
  const stride = Math.max(1, Math.floor(count / 400));
  let best = 0;
  let least = Infinity;
  for (let turn = 0; turn < count; turn += stride) {
    const cost = travel(a, b, turn, ca, cb);
    if (cost < least - 1e-9) {
      least = cost;
      best = turn;
    }
  }
  return [a, [...b.slice(best), ...b.slice(0, best)]];
}

function collapse(at: IuiPoint, like: IuiSubpath): IuiSubpath {
  return { closed: like.closed, curves: like.curves.map(() => ({ p0: at, p1: at, p2: at, p3: at })) };
}

/** Pairs outlines by position and size. What is left over grows out of, or shrinks into, its closest neighbour. */
function pair(from: readonly IuiSubpath[], to: readonly IuiSubpath[]): [IuiSubpath, IuiSubpath][] {
  if (from.length > to.length) return pair(to, from).map(([a, b]) => [b, a]);
  const info = (subpath: IuiSubpath) => ({ subpath, at: center(subpath), size: Math.sqrt(Math.abs(iuiSubpathArea(subpath))) });
  const [few, many] = [from.map(info), to.map(info)];
  const open = new Set(many);
  const pairs: [IuiSubpath, IuiSubpath][] = [];
  for (const item of [...few].sort((a, b) => b.size - a.size)) {
    let best: (typeof many)[number] | null = null;
    let least = Infinity;
    for (const other of open) {
      const cost = gap(item.at, other.at) + Math.abs(item.size - other.size);
      if (cost < least) {
        least = cost;
        best = other;
      }
    }
    open.delete(best!);
    pairs.push([item.subpath, best!.subpath]);
  }
  for (const rest of open) {
    let near = rest.at;
    let least = Infinity;
    for (const item of few) {
      if (gap(item.at, rest.at) >= least) continue;
      least = gap(item.at, rest.at);
      near = item.at;
    }
    pairs.push([collapse(near, rest.subpath), rest.subpath]);
  }
  return pairs;
}

/**
 * Turns one outline into another. Curves stay curves, matching points travel as little
 * as possible, and progress 0 and 1 give back the original paths themselves.
 */
export function iuiMorphPath(from: IuiPath | string, to: IuiPath | string): IuiPathMorph {
  const a = typeof from === "string" ? IuiPath.parse(from) : from;
  const b = typeof to === "string" ? IuiPath.parse(to) : to;
  const lanes = pair(a.subpaths, b.subpaths).map(([x, y]) => ({ curves: align(x, y), closed: x.closed && y.closed }));
  const blend = (p: IuiPoint, q: IuiPoint, t: number): IuiPoint => ({ x: iuiLerp(p.x, q.x, t), y: iuiLerp(p.y, q.y, t) });
  return (t) => {
    if (t === 0) return a;
    if (t === 1) return b;
    return new IuiPath(
      lanes.map(({ curves: [left, right], closed }) => ({
        closed,
        curves: left.map((curve, i): IuiCurve => {
          const other = right[i]!;
          return {
            p0: blend(curve.p0, other.p0, t),
            p1: blend(curve.p1, other.p1, t),
            p2: blend(curve.p2, other.p2, t),
            p3: blend(curve.p3, other.p3, t),
          };
        }),
      })),
    );
  };
}
