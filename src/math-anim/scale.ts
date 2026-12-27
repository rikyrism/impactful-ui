import { IuiError } from "../core/errors.ts";

/** Maps values to positions and back. `null` marks values that have no place, such as zero on a log scale. */
export interface IuiScale {
  readonly domain: readonly [number, number];
  readonly range: readonly [number, number];
  toRange(value: number): number | null;
  toDomain(position: number): number;
  ticks(count?: number): number[];
}

function check(domain: readonly [number, number], range: readonly [number, number]): void {
  if (![...domain, ...range].every(Number.isFinite) || domain[0] === domain[1]) {
    throw new IuiError("invalid-argument", "a scale needs finite limits that differ from each other");
  }
}

/** Step of 1, 2, 2.5 or 5 times a power of ten that gives about `count` intervals. */
export function iuiNiceStep(span: number, count = 8): number {
  const raw = Math.abs(span) / Math.max(1, count);
  if (!(raw > 0) || !Number.isFinite(raw)) throw new IuiError("invalid-argument", "a step needs a finite span above zero");
  const power = 10 ** Math.floor(Math.log10(raw));
  const share = raw / power;
  const nice = [1, 2, 2.5, 5, 10].find((candidate) => share <= candidate * (1 + 1e-9)) ?? 10;
  return nice * power;
}

/** Digits after the point needed to write multiples of a step. */
export function iuiStepDecimals(step: number): number {
  for (let digits = 0; digits < 15; digits++) {
    const scaled = Math.abs(step) * 10 ** digits;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-6 * Math.max(1, scaled) && Math.round(scaled) > 0) return digits;
  }
  return 15;
}

/** Multiples of a step within limits, zero included whenever it lies inside. */
export function iuiTicks(from: number, to: number, step = iuiNiceStep(to - from)): number[] {
  if (!(step > 0)) throw new IuiError("invalid-argument", "ticks need a step above zero");
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  const [first, last] = [Math.ceil(low / step - 1e-6), Math.floor(high / step + 1e-6)];
  if (last - first > 10_000) throw new IuiError("invalid-argument", "that step would give more than ten thousand ticks");
  const digits = iuiStepDecimals(step);
  // Counting in whole steps keeps rounding errors from adding up.
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => Number(((first + i) * step).toFixed(digits)) + 0);
}

export function iuiLinearScale(domain: readonly [number, number], range: readonly [number, number]): IuiScale {
  check(domain, range);
  const factor = (range[1] - range[0]) / (domain[1] - domain[0]);
  return {
    domain,
    range,
    toRange: (value) => (Number.isFinite(value) ? range[0] + (value - domain[0]) * factor : null),
    toDomain: (position) => domain[0] + (position - range[0]) / factor,
    ticks: (count) => iuiTicks(domain[0], domain[1], iuiNiceStep(domain[1] - domain[0], count)),
  };
}

export function iuiLogScale(domain: readonly [number, number], range: readonly [number, number], base = 10): IuiScale {
  check(domain, range);
  if (domain[0] <= 0 || domain[1] <= 0) throw new IuiError("invalid-argument", "a log scale only covers values above zero");
  if (!(base > 0) || base === 1) throw new IuiError("invalid-argument", "a log scale needs a base above zero other than one");
  const log = (value: number) => Math.log(value) / Math.log(base);
  const line = iuiLinearScale([log(domain[0]), log(domain[1])], range);
  return {
    domain,
    range,
    toRange: (value) => (value > 0 ? line.toRange(log(value)) : null),
    toDomain: (position) => base ** line.toDomain(position),
    ticks: (count = 8) => {
      const span = Math.abs(log(domain[1]) - log(domain[0]));
      return iuiTicks(log(domain[0]), log(domain[1]), Math.max(1, Math.ceil(span / count))).map((power) => base ** power);
    },
  };
}
