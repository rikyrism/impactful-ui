import { IuiError } from "../core/errors.ts";
import { iuiRound } from "../core/math.ts";
import { IuiRandom } from "../core/random.ts";
import { type IuiEaseInput, iuiResolveEase } from "./easing.ts";

export interface IuiStaggerOptions {
  /** Which item goes first. A pair gives a relative spot inside a grid, `[0.5, 0.5]` being its middle. */
  from?: "first" | "last" | "center" | "edges" | "random" | number | readonly [number, number];
  /** Columns, or columns and rows, when items form a grid. */
  grid?: number | readonly [number, number];
  /** Counts distance along one axis only. */
  axis?: "x" | "y";
  ease?: IuiEaseInput;
  /** Added to every item. */
  start?: number;
  /** Largest spread between the first and the last item. Long lists are squeezed to fit. */
  limit?: number;
  seed?: number | string;
}

export type IuiStagger = (target: unknown, index: number, total: number) => number;

/** Gives each item its own offset, based on its distance from an origin. */
export function iuiStagger(step: number, options: IuiStaggerOptions = {}): IuiStagger {
  if (!Number.isFinite(step)) throw new IuiError("invalid-argument", "the stagger step must be a finite number");
  const { from = "first", start = 0, limit = Infinity, axis } = options;
  const ease = options.ease === undefined ? undefined : iuiResolveEase(options.ease);
  let cachedTotal = -1;
  let offsets: number[] = [];

  const ranks = (total: number): number[] => {
    const indices = Array.from({ length: total }, (_, i) => i);
    if (from === "random") return new IuiRandom(options.seed ?? 1).shuffle(indices);
    const columns = options.grid === undefined ? total : Array.isArray(options.grid) ? options.grid[0] : options.grid;
    const width = Math.max(1, Math.floor(columns as number));
    const height = Array.isArray(options.grid) ? Math.max(1, options.grid[1] as number) : Math.max(1, Math.ceil(total / width));
    const cell = (i: number): [number, number] => [i % width, Math.floor(i / width)];
    const middle: [number, number] = [(width - 1) / 2, (height - 1) / 2];
    let origin: [number, number];
    if (from === "first") origin = [0, 0];
    else if (from === "last") origin = cell(total - 1);
    else if (from === "center" || from === "edges") origin = middle;
    else if (typeof from === "number") origin = cell(from);
    else origin = [from[0] * (width - 1), from[1] * (height - 1)];
    const distances = indices.map((i) => {
      const [x, y] = cell(i);
      const dx = axis === "y" ? 0 : x - origin[0];
      const dy = axis === "x" ? 0 : y - origin[1];
      return Math.hypot(dx, dy);
    });
    if (from !== "edges") return distances;
    const far = distances.reduce((most, distance) => Math.max(most, distance), 0);
    return distances.map((distance) => far - distance);
  };

  return (_target, index, total) => {
    if (total !== cachedTotal) {
      const list = total > 0 ? ranks(total) : [];
      const far = list.reduce((max, rank) => Math.max(max, rank), 0);
      const spread = far * Math.abs(step);
      const squeeze = spread > limit ? limit / spread : 1;
      offsets = list.map((rank) => {
        const shaped = ease && far > 0 ? ease(rank / far) * far : rank;
        return iuiRound(start + shaped * step * squeeze, 6);
      });
      cachedTotal = total;
    }
    return offsets[index] ?? start;
  };
}
