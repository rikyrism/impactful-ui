import { IuiError } from "./errors.ts";

export const IUI_TAU = Math.PI * 2;

export function iuiClamp(value: number, min: number, max: number): number {
  if (min > max) return iuiClamp(value, max, min);
  return value < min ? min : value > max ? max : value;
}

/** Linear blend. Exact at both ends, which `a + (b - a) * t` is not. */
export function iuiLerp(a: number, b: number, t: number): number {
  if (t === 0) return a;
  if (t === 1) return b;
  return a + (b - a) * t;
}

/** Where `value` sits between `a` and `b`. A zero-width range counts as finished. */
export function iuiInverseLerp(a: number, b: number, value: number): number {
  return a === b ? 1 : (value - a) / (b - a);
}

/** Wraps into the half-open range `[min, max)`, including for negative input. */
export function iuiWrap(value: number, min: number, max: number): number {
  const span = max - min;
  if (span === 0) return min;
  const wrapped = (((value - min) % span) + span) % span;
  return wrapped + min;
}

export function iuiRound(value: number, digits = 0): number {
  if (!Number.isFinite(value)) return value;
  const scale = 10 ** digits;
  const rounded = Math.round((value + Math.sign(value) * Number.EPSILON) * scale) / scale;
  return rounded === 0 ? 0 : rounded;
}

/** Snaps to the nearest multiple of a step, or to the nearest entry of a list. */
export function iuiSnap(value: number, to: number | readonly number[], origin = 0): number {
  if (typeof to === "number") {
    if (to === 0) return value;
    return iuiRound(Math.round((value - origin) / to) * to + origin, 10);
  }
  let best = value;
  let gap = Infinity;
  for (const candidate of to) {
    const distance = Math.abs(candidate - value);
    if (distance < gap) {
      gap = distance;
      best = candidate;
    }
  }
  return best;
}

/**
 * Frame-rate independent approach toward a target. `halfLife` is the time in ms
 * needed to cover half of the remaining distance, so one 32 ms step lands on the
 * same value as two 16 ms steps.
 */
export function iuiApproach(value: number, target: number, halfLife: number, dt: number): number {
  if (halfLife <= 0) return target;
  return target + (value - target) * 2 ** (-dt / halfLife);
}

export function iuiToRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function iuiToDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

/** Signed turn in `[-180, 180)` that leads from one heading to another. */
export function iuiShortestTurn(from: number, to: number): number {
  return iuiWrap(to - from, -180, 180);
}

export function iuiNearlyEqual(a: number, b: number, tolerance = 1e-9): boolean {
  if (a === b) return true;
  return Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));
}

export interface IuiRemapOptions {
  clamp?: boolean;
  /** Shapes the progress inside every segment. */
  ease?: (t: number) => number;
}

/** Builds a piecewise mapping. Input stops may ascend or descend, and may repeat to create a jump. */
export function iuiRemap(
  input: readonly number[],
  output: readonly number[],
  options: IuiRemapOptions = {},
): (value: number) => number {
  if (input.length === 0 || input.length !== output.length) {
    throw new IuiError("invalid-argument", "remap needs two non-empty lists of equal length");
  }
  const descending = input[0]! > input[input.length - 1]!;
  const xs = descending ? [...input].reverse() : [...input];
  const ys = descending ? [...output].reverse() : [...output];
  for (let i = 1; i < xs.length; i++) {
    if (!(xs[i]! >= xs[i - 1]!)) {
      throw new IuiError("invalid-argument", "remap input must be sorted in one direction");
    }
  }
  const clamp = options.clamp ?? true;
  const last = xs.length - 1;
  return (value) => {
    if (last === 0) return ys[0]!;
    if (clamp && (value < xs[0]! || (value === xs[0] && xs[0] !== xs[1]))) return ys[0]!;
    if (clamp && value >= xs[last]!) return ys[last]!;
    let i = 1;
    while (i < last && value >= xs[i]!) i++;
    // Before the first stop, a jump that lies right on it has not happened yet.
    if (value < xs[0]! && xs[0] === xs[1]) return ys[0]!;
    let t = iuiInverseLerp(xs[i - 1]!, xs[i]!, value);
    if (options.ease) t = options.ease(t);
    return iuiLerp(ys[i - 1]!, ys[i]!, t);
  };
}
