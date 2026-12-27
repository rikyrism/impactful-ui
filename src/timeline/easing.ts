import { IuiError } from "../core/errors.ts";
import { iuiClamp, iuiRound } from "../core/math.ts";
import { IuiRandom } from "../core/random.ts";

/** Maps progress to progress. Must return finite numbers outside `[0, 1]` too. */
export type IuiEase = (t: number) => number;
export type IuiEaseMode = "in" | "out" | "in-out" | "out-in";
type Family = (...args: number[]) => IuiEase;

/** A name such as `"cubic-out"`, a call such as `"back-out(2)"`, CSS easing syntax, a function, or a spring curve. */
export type IuiEaseInput = string | IuiEase | { ease: IuiEase };

export const iuiLinear: IuiEase = (t) => t;

/** Derives the other directions from a curve that accelerates. */
export function iuiEaseMode(base: IuiEase, mode: IuiEaseMode): IuiEase {
  switch (mode) {
    case "in":
      return base;
    case "out":
      return (t) => 1 - base(1 - t);
    case "in-out":
      return (t) => (t < 0.5 ? base(2 * t) / 2 : 1 - base(2 - 2 * t) / 2);
    case "out-in":
      return (t) => (t < 0.5 ? (1 - base(1 - 2 * t)) / 2 : (base(2 * t - 1) + 1) / 2);
  }
}

const power =
  (fallback: number): Family =>
  (exponent = fallback) =>
  (t) =>
    t < 0 ? -(Math.abs(t) ** exponent) : t ** exponent;

function bounceIn(t: number): number {
  const u = 1 - t;
  const k = 7.5625;
  const landing = u < 1 / 2.75 ? [0, 0] : u < 2 / 2.75 ? [1.5, 0.75] : u < 2.5 / 2.75 ? [2.25, 0.9375] : [2.625, 0.984375];
  return 1 - (k * (u - landing[0]! / 2.75) ** 2 + landing[1]!);
}

/** Every family is stored as its accelerating form. */
const families = new Map<string, Family>([
  ["quad", () => power(2)()],
  ["cubic", () => power(3)()],
  ["quart", () => power(4)()],
  ["quint", () => power(5)()],
  ["power", power(2)],
  ["sine", () => (t) => 1 - Math.cos((t * Math.PI) / 2)],
  ["circ", () => (t) => 1 - Math.sqrt(Math.max(0, 1 - t * t))],
  ["expo", () => (t) => (2 ** (10 * t) - 1) / 1023],
  ["back", (pull = 1.70158) => (t) => ((pull + 1) * t - pull) * t * t],
  ["bounce", () => bounceIn],
  [
    "elastic",
    (amplitude = 1, period = 0.3) => {
      const a = Math.max(1, amplitude);
      const p = iuiClamp(period, 0.01, 2);
      const shift = (p / (2 * Math.PI)) * Math.asin(1 / a);
      return (t) =>
        t === 0 || t === 1 ? t : -a * 2 ** (10 * (t - 1)) * Math.sin(((t - 1 - shift) * 2 * Math.PI) / p);
    },
  ],
]);

/** Cubic Bézier through (0, 0) and (1, 1), as in CSS. */
export function iuiBezierEase(x1: number, y1: number, x2: number, y2: number): IuiEase {
  if (![x1, y1, x2, y2].every((n) => Number.isFinite(n))) {
    throw new IuiError("invalid-argument", "a bezier curve needs four finite numbers");
  }
  const ax = iuiClamp(x1, 0, 1);
  const bx = iuiClamp(x2, 0, 1);
  if (ax === y1 && bx === y2) return iuiLinear;
  const at = (a: number, b: number, u: number) => ((1 - 3 * b + 3 * a) * u + (3 * b - 6 * a)) * u * u + 3 * a * u;
  const slope = (a: number, b: number, u: number) => 3 * (1 - 3 * b + 3 * a) * u * u + 2 * (3 * b - 6 * a) * u + 3 * a;
  return (t) => {
    if (t <= 0 || t >= 1) return iuiClamp(t, 0, 1);
    let u = t;
    for (let i = 0; i < 8; i++) {
      const miss = at(ax, bx, u) - t;
      if (Math.abs(miss) < 1e-7) return at(y1, y2, u);
      const steep = slope(ax, bx, u);
      if (Math.abs(steep) < 1e-6) break;
      u -= miss / steep;
    }
    let low = 0;
    let high = 1;
    u = t;
    for (let i = 0; i < 50; i++) {
      if (at(ax, bx, u) < t) low = u;
      else high = u;
      u = (low + high) / 2;
    }
    return at(y1, y2, u);
  };
}

export function iuiStepsEase(count: number, jump: "start" | "end" = "end"): IuiEase {
  const n = Math.max(1, Math.floor(count) || 1);
  return (t) => {
    const raw = jump === "start" ? Math.ceil(t * n - 1e-9) : Math.floor(t * n + 1e-9);
    return iuiClamp(raw / n, 0, 1);
  };
}

export interface IuiEaseStop {
  value: number;
  /** Position in `[0, 1]`. Left out, it is spread evenly between its neighbours. */
  at?: number;
}

/** Straight lines between stops. Two stops at one position make a jump. */
export function iuiStopsEase(stops: readonly IuiEaseStop[]): IuiEase {
  if (stops.length === 0) throw new IuiError("invalid-argument", "at least one stop is needed");
  const ys = stops.map((stop) => stop.value);
  const xs: (number | undefined)[] = stops.map((stop) => stop.at);
  xs[0] ??= 0;
  if (xs.length > 1) xs[xs.length - 1] ??= 1;
  let known = 0;
  let floor = xs[0];
  for (let i = 1; i < xs.length; i++) {
    const x = xs[i];
    if (x === undefined) continue;
    const clean = Math.max(x, floor);
    for (let j = known + 1; j < i; j++) xs[j] = xs[known]! + ((clean - xs[known]!) * (j - known)) / (i - known);
    xs[i] = clean;
    floor = clean;
    known = i;
  }
  const last = xs.length - 1;
  return (t) => {
    if (last === 0) return ys[0]!;
    let i = 1;
    while (i < last && t >= xs[i]!) i++;
    const x0 = xs[i - 1]!;
    const x1 = xs[i]!;
    if (x1 === x0) return t < x0 ? ys[i - 1]! : ys[i]!;
    return ys[i - 1]! + ((ys[i]! - ys[i - 1]!) * (t - x0)) / (x1 - x0);
  };
}

/** Uneven but repeatable progress, good for hand-made or typed movement. */
export function iuiIrregularEase(points = 12, roughness = 1, seed: number | string = 1): IuiEase {
  const random = new IuiRandom(seed);
  const n = Math.max(1, Math.floor(points));
  const gains = Array.from({ length: n }, () => (0.05 + random.next()) ** Math.max(0, roughness));
  const total = gains.reduce((sum, gain) => sum + gain, 0);
  let sum = 0;
  const stops = [{ value: 0 }, ...gains.map((gain) => ({ value: (sum += gain) / total }))];
  stops[n]!.value = 1;
  return iuiStopsEase(stops);
}

const curves = new Map<string, IuiEase>([
  ["linear", iuiLinear],
  ["ease", iuiBezierEase(0.25, 0.1, 0.25, 1)],
  ["ease-in", iuiBezierEase(0.42, 0, 1, 1)],
  ["ease-out", iuiBezierEase(0, 0, 0.58, 1)],
  ["ease-in-out", iuiBezierEase(0.42, 0, 0.58, 1)],
  ["snappy", iuiBezierEase(0.22, 1, 0.36, 1)],
  ["soft", iuiBezierEase(0.25, 1, 0.5, 1)],
  ["travel", iuiBezierEase(0.7, 0, 0.25, 1)],
  ["exit", iuiBezierEase(0.5, 0, 0.9, 0.4)],
]);

/** Makes an easing available by name. Names already in use cannot be replaced. */
export function iuiRegisterEase(name: string, ease: IuiEase): void {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    throw new IuiError("invalid-argument", `"${name}" is not a valid easing name; use lowercase words and dashes`);
  }
  if (curves.has(name) || parseFamily(name, [])) {
    throw new IuiError("invalid-state", `an easing named "${name}" already exists`);
  }
  curves.set(name, ease);
}

export function iuiEaseNames(): string[] {
  const modes: IuiEaseMode[] = ["in", "out", "in-out", "out-in"];
  return [...curves.keys(), ...[...families.keys()].flatMap((family) => modes.map((mode) => `${family}-${mode}`))];
}

function parseFamily(name: string, args: number[]): IuiEase | null {
  const match = /^([a-z]+)-(in-out|out-in|in|out)$/.exec(name);
  const family = match && families.get(match[1]!);
  return family ? iuiEaseMode(family(...args), match[2] as IuiEaseMode) : null;
}

function parseStops(body: string): IuiEaseStop[] {
  return body.split(",").flatMap((part) => {
    const [value, ...marks] = part.trim().split(/\s+/);
    const y = Number(value);
    if (value === "" || !Number.isFinite(y) || marks.length > 2) throw badEase(`linear(${body})`);
    if (marks.length === 0) return [{ value: y }];
    return marks.map((mark) => {
      const x = /^[+-]?[\d.]+%$/.test(mark) ? parseFloat(mark) / 100 : NaN;
      if (!Number.isFinite(x)) throw badEase(`linear(${body})`);
      return { value: y, at: x };
    });
  });
}

function badEase(text: string): IuiError {
  return new IuiError("parse-failed", `"${text}" is not a known easing`);
}

export function iuiResolveEase(input: IuiEaseInput): IuiEase {
  if (typeof input === "function") return input;
  if (typeof input === "object" && input !== null && typeof input.ease === "function") return input.ease;
  if (typeof input !== "string") throw badEase(String(input));
  const text = input.trim().toLowerCase();
  const named = curves.get(text) ?? parseFamily(text, []);
  if (named) return named;
  const call = /^([a-z-]+)\((.*)\)$/s.exec(text);
  if (!call) throw badEase(input);
  const name = call[1]!;
  const body = call[2]!;
  if (name === "linear") return iuiStopsEase(parseStops(body));
  const words = body.split(",").map((word) => word.trim());
  if (name === "steps") {
    const count = Number(words[0]);
    const jump = words[1] ?? "end";
    if (!(count >= 1) || !/^(?:jump-)?(?:start|end)$/.test(jump)) throw badEase(input);
    return iuiStepsEase(count, jump.endsWith("start") ? "start" : "end");
  }
  const args = words.map((word) => (word === "" ? NaN : Number(word)));
  if (!args.every((arg) => Number.isFinite(arg))) throw badEase(input);
  if (name === "cubic-bezier" && args.length === 4) return iuiBezierEase(args[0]!, args[1]!, args[2]!, args[3]!);
  const family = parseFamily(name, args);
  if (!family) throw badEase(input);
  return family;
}

/**
 * Writes any easing as CSS `linear()`, with as few points as the tolerance allows,
 * so script-made curves can run in stylesheets and native transitions.
 */
export function iuiEaseToCss(input: IuiEaseInput, tolerance = 0.001): string {
  const ease = iuiResolveEase(input);
  const count = 256;
  const ys = Array.from({ length: count + 1 }, (_, i) => ease(i / count));
  const keep = new Set([0, count]);
  const visit = (a: number, b: number): void => {
    let worst = tolerance;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const gap = Math.abs(ys[i]! - (ys[a]! + ((ys[b]! - ys[a]!) * (i - a)) / (b - a)));
      if (gap > worst) {
        worst = gap;
        at = i;
      }
    }
    if (at < 0) return;
    keep.add(at);
    visit(a, at);
    visit(at, b);
  };
  visit(0, count);
  const points = [...keep].sort((a, b) => a - b);
  const text = points.map((i) => {
    const y = iuiRound(ys[i]!, 4);
    return i === 0 || i === count ? String(y) : `${y} ${iuiRound((i / count) * 100, 2)}%`;
  });
  return `linear(${text.join(", ")})`;
}
