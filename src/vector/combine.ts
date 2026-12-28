import { IuiError } from "../core/errors.ts";
import { iuiClamp } from "../core/math.ts";
import { type IuiPoint, iuiBoxAround } from "../core/matrix.ts";
import { type IuiCurve, IuiPath, type IuiSubpath, iuiCurvePoint, iuiCurveReverse, iuiCurveSlice, iuiIsStraight, iuiLineCurve } from "./path.ts";

/**
 * `union` keeps everything, `intersect` what all shapes share, `subtract` what is left of the
 * first one without the others, and `exclude` what an odd number of shapes cover.
 */
export type IuiCombination = "union" | "subtract" | "intersect" | "exclude";

const KEEPS: Record<IuiCombination, (inside: readonly boolean[]) => boolean> = {
  union: (inside) => inside.some(Boolean),
  intersect: (inside) => inside.every(Boolean),
  subtract: ([first, ...others]) => first === true && !others.some(Boolean),
  exclude: (inside) => inside.filter(Boolean).length % 2 === 1,
};

/** Short straight piece that remembers which part of which curve it stands for. */
interface Edge {
  a: number;
  b: number;
  shape: number;
  curve: number;
  from: number;
  to: number;
}

/** Edge between two corners, whatever the direction, with what crossing it means for every shape. */
interface Wall {
  edge: Edge;
  turns: number[];
}

/** Corners that lie closer together than `reach` count as one. */
class Corners {
  readonly points: IuiPoint[] = [];
  readonly #reach: number;
  readonly #cells = new Map<string, number[]>();

  constructor(reach: number) {
    this.#reach = reach;
  }

  add(point: IuiPoint): number {
    const [column, row] = [Math.round(point.x / this.#reach), Math.round(point.y / this.#reach)];
    for (let x = column - 1; x <= column + 1; x++) {
      for (let y = row - 1; y <= row + 1; y++) {
        for (const i of this.#cells.get(`${x},${y}`) ?? []) {
          if (Math.hypot(this.points[i]!.x - point.x, this.points[i]!.y - point.y) <= this.#reach) return i;
        }
      }
    }
    const at = this.points.push(point) - 1;
    const key = `${column},${row}`;
    this.#cells.set(key, [...(this.#cells.get(key) ?? []), at]);
    return at;
  }
}



/** Cuts edges wherever they touch, so that afterwards they only meet in corners. */
function cutAtCrossings(edges: readonly Edge[], corners: Corners, reach: number): Edge[] {
  const { points } = corners;
  const cuts = edges.map(() => [] as { corner: number; at: number }[]);
  const left = (edge: Edge) => Math.min(points[edge.a]!.x, points[edge.b]!.x);
  const right = (edge: Edge) => Math.max(points[edge.a]!.x, points[edge.b]!.x);
  const order = edges.map((_, i) => i).sort((i, j) => left(edges[i]!) - left(edges[j]!));
  const share = (point: IuiPoint, { a, b }: Edge): number | null => {
    const [p, q] = [points[a]!, points[b]!];
    const [dx, dy] = [q.x - p.x, q.y - p.y];
    const size = dx * dx + dy * dy;
    const t = ((point.x - p.x) * dx + (point.y - p.y) * dy) / size;
    return t > 0 && t < 1 && Math.hypot(p.x + dx * t - point.x, p.y + dy * t - point.y) <= reach ? t : null;
  };
  let active: number[] = [];
  for (const i of order) {
    const one = edges[i]!;
    const start = left(one);
    active = active.filter((j) => right(edges[j]!) >= start - reach);
    const [p, q] = [points[one.a]!, points[one.b]!];
    const [low, high] = [Math.min(p.y, q.y) - reach, Math.max(p.y, q.y) + reach];
    for (const j of active) {
      const two = edges[j]!;
      const [r, s] = [points[two.a]!, points[two.b]!];
      if (Math.max(r.y, s.y) < low || Math.min(r.y, s.y) > high) continue;
      let touches = false;
      for (const [corner, on, list] of [[one.a, two, j], [one.b, two, j], [two.a, one, i], [two.b, one, i]] as const) {
        if (corner === on.a || corner === on.b) touches = true;
        else {
          const at = share(points[corner]!, on);
          if (at === null) continue;
          cuts[list]!.push({ corner, at });
          touches = true;
        }
      }
      if (touches) continue;
      const cross = (q.x - p.x) * (s.y - r.y) - (q.y - p.y) * (s.x - r.x);
      if (cross === 0) continue;
      const t = ((r.x - p.x) * (s.y - r.y) - (r.y - p.y) * (s.x - r.x)) / cross;
      const u = ((r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x)) / cross;
      if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
      const corner = corners.add({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      cuts[i]!.push({ corner, at: t });
      cuts[j]!.push({ corner, at: u });
    }
    active.push(i);
  }
  return edges.flatMap((edge, i) => {
    const stops = [...cuts[i]!].sort((x, y) => x.at - y.at);
    const pieces: Edge[] = [];
    let [corner, at] = [edge.a, 0];
    for (const stop of [...stops, { corner: edge.b, at: 1 }]) {
      if (stop.corner === corner) continue;
      const along = (t: number) => edge.from + (edge.to - edge.from) * t;
      pieces.push({ ...edge, a: corner, b: stop.corner, from: along(at), to: along(stop.at) });
      [corner, at] = [stop.corner, stop.at];
    }
    return pieces;
  });
}

/**
 * Joins, cuts and intersects outlines. Curves stay curves. Open outlines count as closed, and
 * overlaps within one shape are settled by `rule`. In the result, holes run against the outside,
 * so it looks right with either fill rule.
 */
export function iuiCombinePaths(kind: IuiCombination, paths: readonly IuiPath[], options: { rule?: "nonzero" | "evenodd" } = {}): IuiPath {
  return combine(kind, paths, options.rule ?? "nonzero");
}

/** `clockwise` counts only what is surrounded clockwise more often than the other way. */
function combine(kind: IuiCombination, paths: readonly IuiPath[], rule: "nonzero" | "evenodd" | "clockwise"): IuiPath {
  const keeps = KEEPS[kind];
  if (!keeps) throw new IuiError("invalid-argument", `there is no combination named "${kind}"`);
  const curves: IuiCurve[] = [];
  const owners: number[] = [];
  paths.forEach((path, shape) => {
    for (const subpath of path.subpaths) {
      for (const curve of new IuiPath([{ curves: subpath.curves, closed: true }]).curves) {
        curves.push(curve);
        owners.push(shape);
      }
    }
  });
  const box = iuiBoxAround(curves.flatMap(({ p0, p1, p2, p3 }) => [p0, p1, p2, p3]));
  if (!box) return new IuiPath();
  const size = Math.max(box.width, box.height);
  if (!Number.isFinite(size)) throw new IuiError("invalid-argument", "an outline contains a number that is not finite");
  if (size === 0) return new IuiPath();
  const reach = size * 1e-7;
  const corners = new Corners(reach);
  const edges = curves.flatMap((curve, index): Edge[] => {
    const { p0, p1, p2, p3 } = curve;
    const bend = Math.max(Math.hypot(p0.x - 2 * p1.x + p2.x, p0.y - 2 * p1.y + p2.y), Math.hypot(p1.x - 2 * p2.x + p3.x, p1.y - 2 * p2.y + p3.y));
    const count = iuiIsStraight(curve) ? 1 : iuiClamp(Math.ceil(Math.sqrt((0.75 * bend) / (size / 20_000))), 2, 200);
    const pieces: Edge[] = [];
    let before = corners.add(p0);
    for (let i = 1; i <= count; i++) {
      const next = corners.add(i === count ? p3 : iuiCurvePoint(curve, i / count));
      if (next !== before) pieces.push({ a: before, b: next, shape: owners[index]!, curve: index, from: (i - 1) / count, to: i / count });
      before = next;
    }
    return pieces;
  });

  // Moving a crossing onto a common corner can make a new one nearby, so a second look is taken.
  const pieces = cutAtCrossings(cutAtCrossings(edges, corners, reach), corners, reach);
  const walls = new Map<string, Wall>();
  for (const edge of pieces) {
    const forward = edge.a < edge.b;
    const key = forward ? `${edge.a},${edge.b}` : `${edge.b},${edge.a}`;
    let wall = walls.get(key);
    if (!wall) walls.set(key, (wall = { edge, turns: paths.map(() => 0) }));
    // Counted in the direction of the first edge that was found here.
    wall.turns[edge.shape]! += edge.a === wall.edge.a ? 1 : -1;
  }

  const { points } = corners;
  const list = [...walls.values()].filter(({ turns }) => turns.some((turn) => turn !== 0));
  const kept = new Map<number, Edge[]>();
  const rows = lookUp(list, points, box.y, box.height, "y");
  const columns = lookUp(list, points, box.x, box.width, "x");
  for (const wall of list) {
    const [a, b] = [points[wall.edge.a]!, points[wall.edge.b]!];
    const steep = Math.abs(b.y - a.y) >= Math.abs(b.x - a.x);
    // Looks sideways from the middle, along the axis that the edge crosses most clearly.
    const [across, along] = steep ? (["x", "y"] as const) : (["y", "x"] as const);
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const beyond = paths.map(() => 0);
    for (const other of (steep ? rows : columns)(middle[along])) {
      if (other === wall) continue;
      const [c, d] = [points[other.edge.a]!, points[other.edge.b]!];
      if (c[along] <= middle[along] === d[along] <= middle[along]) continue;
      const hit = c[across] + ((middle[along] - c[along]) / (d[along] - c[along])) * (d[across] - c[across]);
      if (hit <= middle[across]) continue;
      const sign = d[along] > c[along] ? 1 : -1;
      other.turns.forEach((turn, i) => (beyond[i]! += turn * sign));
    }
    const sign = b[along] > a[along] ? 1 : -1;
    const near = beyond.map((winding, i) => winding + wall.turns[i]! * sign);
    const isInside = (winding: number) => (rule === "evenodd" ? winding % 2 !== 0 : rule === "nonzero" ? winding !== 0 : winding * (steep ? 1 : -1) > 0);
    const [far, close] = [keeps(beyond.map(isInside)), keeps(near.map(isInside))];
    if (far === close) continue;
    // The inside always lies to the right, so outsides run clockwise and holes the other way.
    const farIsRight = steep ? b.y < a.y : b.x > a.x;
    const { edge } = wall;
    const turned = far === farIsRight ? edge : { ...edge, a: edge.b, b: edge.a, from: edge.to, to: edge.from };
    kept.set(turned.a, [...(kept.get(turned.a) ?? []), turned]);
  }
  return new IuiPath(chain(kept, points).flatMap((loop) => toOutline(loop, curves, points, size)));
}

/** Finds quickly which walls a line at some height can meet. */
function lookUp(walls: readonly Wall[], points: readonly IuiPoint[], start: number, length: number, axis: "x" | "y"): (at: number) => readonly Wall[] {
  const count = Math.max(1, Math.min(512, walls.length >> 2));
  const cells = Array.from({ length: count }, () => [] as Wall[]);
  const cell = (at: number) => iuiClamp(Math.floor(((at - start) / (length || 1)) * count), 0, count - 1);
  for (const wall of walls) {
    const [a, b] = [cell(points[wall.edge.a]![axis]), cell(points[wall.edge.b]![axis])];
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) cells[i]!.push(wall);
  }
  return (at) => cells[cell(at)]!;
}

/** Follows edges from corner to corner until every one has found its place in a loop. */
function chain(kept: Map<number, Edge[]>, points: readonly IuiPoint[]): Edge[][] {
  const loops: Edge[][] = [];
  const heading = (edge: Edge) => Math.atan2(points[edge.b]!.y - points[edge.a]!.y, points[edge.b]!.x - points[edge.a]!.x);
  for (const start of kept.keys()) {
    for (let first = kept.get(start)!.pop(); first; first = kept.get(start)!.pop()) {
      const loop = [first];
      let last = first;
      while (last.b !== start) {
        const ways = kept.get(last.b);
        if (!ways || ways.length === 0) break;
        const back = heading(last) + Math.PI;
        // Where loops touch, the sharpest turn to the right keeps them apart.
        const turn = (edge: Edge) => (((back - heading(edge)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
        const next = ways.reduce((best, way) => (turn(way) < turn(best) ? way : best));
        ways.splice(ways.indexOf(next), 1);
        loop.push(next);
        last = next;
      }
      if (last.b === start) loops.push(loop);
    }
  }
  return loops;
}

/** Puts the pieces of each curve together again. */
function toOutline(loop: readonly Edge[], curves: readonly IuiCurve[], points: readonly IuiPoint[], size: number): IuiSubpath[] {
  const follows = (one: Edge, two: Edge) => one.curve === two.curve && Math.abs(one.to - two.from) < 1e-9 && Math.sign(one.to - one.from) === Math.sign(two.to - two.from);
  const seam = loop.findIndex((edge, i) => !follows(loop[(i || loop.length) - 1]!, edge));
  const turned = seam > 0 ? [...loop.slice(seam), ...loop.slice(0, seam)] : loop;
  const parts: Edge[] = [];
  for (const edge of turned) {
    const last = parts[parts.length - 1];
    if (last && follows(last, edge)) parts[parts.length - 1] = { ...last, b: edge.b, to: edge.to };
    else parts.push(edge);
  }
  let area = 0;
  for (const { a, b } of loop) area += points[a]!.x * points[b]!.y - points[a]!.y * points[b]!.x;
  // Curves that run along each other leave slivers that nobody asked for.
  if (Math.abs(area) / 2 < size * size * 1e-9 || isSliver(loop, points, Math.abs(area) / 2, size)) return [];
  const pieces = parts.map(({ curve: index, a, b, from, to }): IuiCurve => {
    const curve = curves[index]!;
    const [p0, p3] = [points[a]!, points[b]!];
    if (iuiIsStraight(curve)) return iuiLineCurve(p0, p3);
    const slice = iuiCurveSlice(curve, Math.min(from, to), Math.max(from, to));
    const { p1, p2 } = from <= to ? slice : iuiCurveReverse(slice);
    return { p0, p1, p2, p3 };
  });
  return [{ curves: pieces, closed: true }];
}

function isSliver(loop: readonly Edge[], points: readonly IuiPoint[], area: number, size: number): boolean {
  const around = loop.reduce((sum, { a, b }) => sum + Math.hypot(points[b]!.x - points[a]!.x, points[b]!.y - points[a]!.y), 0);
  return area / around < size / 100_000;
}

/** Outline without overlaps inside itself, painted the same as before. */
export function iuiSimplifyPath(path: IuiPath, options: { rule?: "nonzero" | "evenodd" } = {}): IuiPath {
  return iuiCombinePaths("union", [path], options);
}

export interface IuiOffsetOptions {
  /** How gaps at corners are closed when the outline moves away from them. */
  join?: "miter" | "round" | "bevel";
  /** Longest spike of a mitred corner, as a multiple of the distance. */
  miterLimit?: number;
  rule?: "nonzero" | "evenodd";
}

/** Makes a filled shape grow by a distance on every side, or shrink when it is negative. Holes do the opposite. */
export function iuiOffsetPath(path: IuiPath, by: number, options: IuiOffsetOptions = {}): IuiPath {
  if (!Number.isFinite(by)) throw new IuiError("invalid-argument", "the distance must be a finite number");
  const { join = "miter", miterLimit = 4, rule = "nonzero" } = options;
  const clean = combine("union", [path], rule);
  if (by === 0 || clean.isEmpty) return clean;
  const box = clean.bounds()!;
  const reach = Math.abs(by);
  const fine = Math.max(box.width, box.height, reach) / 4000;
  const rings = clean.flatten(fine).flatMap((given) => {
    const points = given.filter((p, i) => Math.hypot(p.x - given[(i || given.length) - 1]!.x, p.y - given[(i || given.length) - 1]!.y) > 1e-9);
    if (points.length < 3) return [];
    const count = points.length;
    const ways = points.map((a, i) => {
      const b = points[(i + 1) % count]!;
      const size = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: (b.x - a.x) / size, y: (b.y - a.y) / size };
    });
    const moved: IuiPoint[] = [];
    points.forEach((corner, i) => {
      const [into, out] = [ways[(i || count) - 1]!, ways[i]!];
      const cross = into.x * out.y - into.y * out.x;
      const dot = into.x * out.x + into.y * out.y;
      const [p, q] = [into, out].map((way) => ({ x: corner.x + way.y * by, y: corner.y - way.x * by })) as [IuiPoint, IuiPoint];
      if (Math.abs(cross) < 1e-9 && dot > 0) moved.push(q);
      // Towards the inside of a corner the sides cross each other. Going through the corner itself
      // turns what is too much the wrong way round, so that it is left out in the end.
      else if (cross * by < 0) moved.push(p, corner, q);
      else {
        const spike = 1 / Math.sqrt(Math.max(1e-12, (1 + dot) / 2));
        moved.push(p);
        if (join === "miter" && spike <= miterLimit) {
          const middle = { x: p.x + q.x - 2 * corner.x, y: p.y + q.y - 2 * corner.y };
          const size = Math.hypot(middle.x, middle.y);
          if (size > 1e-12) moved.push({ x: corner.x + (middle.x / size) * reach * spike, y: corner.y + (middle.y / size) * reach * spike });
        } else if (join !== "bevel") {
          const turn = Math.atan2(Math.abs(cross), dot);
          const steps = join === "miter" ? 1 : Math.max(1, Math.ceil(turn / (2 * Math.acos(Math.max(0.5, 1 - fine / reach)))));
          const [from, way] = [Math.atan2(p.y - corner.y, p.x - corner.x), Math.sign(cross)];
          for (let k = 1; k < steps; k++) moved.push({ x: corner.x + reach * Math.cos(from + (way * turn * k) / steps), y: corner.y + reach * Math.sin(from + (way * turn * k) / steps) });
        }
        moved.push(q);
      }
    });
    return [{ closed: true, curves: moved.map((point, i) => iuiLineCurve(point, moved[(i + 1) % moved.length]!)) }];
  });
  return combine("union", [new IuiPath(rings)], "clockwise");
}
