import type { IuiPoint } from "../core/matrix.ts";
import { IuiRandom } from "../core/random.ts";
import { IuiPath, IuiPathBuilder } from "../vector/path.ts";
import { iuiSmoothPath } from "../vector/shapes.ts";
import { type IuiPlane, iuiPlanePoint } from "./plot.ts";
import { iuiArrowPath } from "./marks.ts";

/** Direction and strength at every place, in axis units. */
export type IuiField = (x: number, y: number) => IuiPoint;

const finite = ({ x, y }: IuiPoint) => Number.isFinite(x) && Number.isFinite(y);

/** Moves a point along a field for some time, taking the bend of its route into account. */
export function iuiFollowField(field: IuiField, from: IuiPoint, time: number, steps = 8): IuiPoint {
  let at = from;
  const h = time / Math.max(1, Math.round(steps));
  for (let i = 0; i < Math.max(1, Math.round(steps)); i++) {
    const a = field(at.x, at.y);
    const b = field(at.x + (a.x * h) / 2, at.y + (a.y * h) / 2);
    const c = field(at.x + (b.x * h) / 2, at.y + (b.y * h) / 2);
    const d = field(at.x + c.x * h, at.y + c.y * h);
    const next = { x: at.x + ((a.x + 2 * b.x + 2 * c.x + d.x) * h) / 6, y: at.y + ((a.y + 2 * b.y + 2 * c.y + d.y) * h) / 6 };
    if (!finite(next)) return at;
    at = next;
  }
  return at;
}

export interface IuiFieldArrow {
  path: IuiPath;
  /** Strength at the arrow's place, for choosing a colour. */
  strength: number;
}

/** Grid of arrows. Lengths level off, so strong places do not cover everything. */
export function iuiFieldArrows(plane: IuiPlane, field: IuiField, spacing = 32): IuiFieldArrow[] {
  const [right, bottom] = [Math.max(...plane.x.range), Math.max(...plane.y.range)];
  const arrows: IuiFieldArrow[] = [];
  for (let y = spacing / 2; y < bottom; y += spacing) {
    for (let x = spacing / 2; x < right; x += spacing) {
      const at = { x: plane.x.toDomain(x), y: plane.y.toDomain(y) };
      const flow = field(at.x, at.y);
      const strength = Math.hypot(flow.x, flow.y);
      if (!Number.isFinite(strength) || strength < 1e-9) continue;
      // Direction is taken on screen, because the axes may be stretched differently.
      const tiny = 1e-4 * Math.abs(plane.x.domain[1] - plane.x.domain[0]) / strength;
      const next = iuiPlanePoint(plane, { x: at.x + flow.x * tiny, y: at.y + flow.y * tiny });
      if (!next) continue;
      const [dx, dy] = [next.x - x, next.y - y];
      const reach = (spacing * 0.42 * Math.tanh(strength)) / (Math.hypot(dx, dy) || 1);
      arrows.push({ path: iuiArrowPath({ x: x - dx * reach, y: y - dy * reach }, { x: x + dx * reach, y: y + dy * reach }, { head: spacing * 0.22 }), strength });
    }
  }
  return arrows;
}

export interface IuiStreamOptions {
  /** Distance between starting places in px. */
  spacing?: number;
  /** How long each line follows the field. */
  time?: number;
  seed?: number | string;
}

/** Lines that follow a field from scattered places. Same seed, same lines. */
export function iuiStreamlines(plane: IuiPlane, field: IuiField, options: IuiStreamOptions = {}): IuiPath[] {
  const { spacing = 48, time = 3, seed = 1 } = options;
  const random = new IuiRandom(seed);
  const [right, bottom] = [Math.max(...plane.x.range), Math.max(...plane.y.range)];
  const lines: IuiPath[] = [];
  const steps = 60;
  for (let y = spacing / 2; y < bottom; y += spacing) {
    for (let x = spacing / 2; x < right; x += spacing) {
      const start = { x: x + random.range(-0.5, 0.5) * spacing, y: y + random.range(-0.5, 0.5) * spacing };
      let at: IuiPoint = { x: plane.x.toDomain(start.x), y: plane.y.toDomain(start.y) };
      const points: IuiPoint[] = [start];
      for (let i = 0; i < steps; i++) {
        at = iuiFollowField(field, at, time / steps, 2);
        const spot = iuiPlanePoint(plane, at);
        if (!spot || spot.x < -spacing || spot.y < -spacing || spot.x > right + spacing || spot.y > bottom + spacing) break;
        const last = points[points.length - 1]!;
        if (Math.hypot(spot.x - last.x, spot.y - last.y) >= 2) points.push(spot);
      }
      if (points.length > 2) lines.push(iuiSmoothPath(points));
    }
  }
  return lines;
}

/** Entries of a 2 by 2 matrix, row by row. */
export type IuiLinearMap = readonly [number, number, number, number];

/** Background grid after a linear map. Animate the four numbers to show what a matrix does. */
export function iuiMappedGrid(plane: IuiPlane, [a, b, c, d]: IuiLinearMap, step = 1): IuiPath {
  const builder = new IuiPathBuilder();
  const [x0, x1] = [Math.min(...plane.x.domain), Math.max(...plane.x.domain)];
  const [y0, y1] = [Math.min(...plane.y.domain), Math.max(...plane.y.domain)];
  // Twice the visible range keeps corners covered after turning.
  const reach = Math.ceil((2 * Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1))) / step) * step;
  const draw = (u0: number, v0: number, u1: number, v1: number) => {
    const from = iuiPlanePoint(plane, { x: a * u0 + b * v0, y: c * u0 + d * v0 });
    const to = iuiPlanePoint(plane, { x: a * u1 + b * v1, y: c * u1 + d * v1 });
    if (from && to) builder.moveTo(from.x, from.y).lineTo(to.x, to.y);
  };
  for (let i = -Math.round(reach / step); i <= Math.round(reach / step); i++) {
    draw(i * step, -reach, i * step, reach);
    draw(-reach, i * step, reach, i * step);
  }
  return builder.build();
}
