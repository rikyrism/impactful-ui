import { IuiError, iuiAssertFinite } from "../core/errors.ts";
import { iuiClamp } from "../core/math.ts";
import type { IuiMotion } from "./motion.ts";

/** Either physical constants, or the time it feels like plus how much it bounces. */
export interface IuiSpringOptions {
  stiffness?: number;
  damping?: number;
  mass?: number;
  /** Perceived duration in ms. The tail that follows is too small to notice. */
  duration?: number;
  /** 0 never overshoots, 1 never stops, below 0 is sluggish. */
  bounce?: number;
}

export interface IuiSpringMotionOptions extends IuiSpringOptions {
  from: number;
  to: number;
  /** Starting speed in units per second. */
  velocity?: number;
  /** Share of the travelled distance that counts as arrived. */
  precision?: number;
}

export interface IuiSpringConstants {
  stiffness: number;
  damping: number;
  mass: number;
}

/** Ready-made characters. Pick by feel, then fine-tune. */
export const IUI_SPRINGS = {
  snappy: { duration: 300, bounce: 0.05 },
  gentle: { duration: 550, bounce: 0 },
  lively: { duration: 500, bounce: 0.3 },
  heavy: { duration: 900, bounce: 0.1 },
} as const satisfies Record<string, IuiSpringOptions>;

export function iuiResolveSpring(options: IuiSpringOptions = {}): IuiSpringConstants {
  const mass = options.mass ?? 1;
  iuiAssertFinite(mass, "spring mass");
  if (mass <= 0) throw new IuiError("invalid-argument", "spring mass must be above zero");
  const timed = options.duration !== undefined || options.bounce !== undefined;
  if (timed && (options.stiffness !== undefined || options.damping !== undefined)) {
    throw new IuiError("invalid-argument", "describe a spring by duration and bounce, or by stiffness and damping, not both");
  }
  if (timed) {
    const seconds = Math.max(iuiAssertFinite(options.duration ?? 500, "spring duration"), 10) / 1000;
    const bounce = iuiClamp(iuiAssertFinite(options.bounce ?? 0, "spring bounce"), -0.95, 1);
    const speed = (2 * Math.PI) / seconds;
    const ratio = bounce >= 0 ? 1 - bounce : 1 / (1 + bounce);
    return { mass, stiffness: mass * speed ** 2, damping: 2 * ratio * speed * mass };
  }
  const stiffness = iuiAssertFinite(options.stiffness ?? 170, "spring stiffness");
  const damping = iuiAssertFinite(options.damping ?? 26, "spring damping");
  if (stiffness <= 0) throw new IuiError("invalid-argument", "spring stiffness must be above zero");
  if (damping < 0) throw new IuiError("invalid-argument", "spring damping cannot be negative");
  return { mass, stiffness, damping };
}

/** Inverse of the duration and bounce form. */
export function iuiDescribeSpring(options: IuiSpringOptions): { duration: number; bounce: number } {
  const { stiffness, damping, mass } = iuiResolveSpring(options);
  const speed = Math.sqrt(stiffness / mass);
  const ratio = damping / (2 * Math.sqrt(stiffness * mass));
  return { duration: (2000 * Math.PI) / speed, bounce: ratio <= 1 ? 1 - ratio : 1 / ratio - 1 };
}

/** First moment from which a falling bound stays under the limit. `bound` must decrease after `start`. */
function settleTime(bound: (t: number) => number, limit: number, start: number): number {
  let low = start;
  let high = Math.max(start, 1e-3);
  let guard = 0;
  while (bound(high) > limit) {
    low = high;
    high *= 2;
    if (++guard > 60) return Infinity;
  }
  for (let i = 0; i < 48; i++) {
    const mid = (low + high) / 2;
    if (bound(mid) > limit) low = mid;
    else high = mid;
  }
  return high;
}

/** Damped spring in closed form, for every damping regime. */
export function iuiSpringMotion(options: IuiSpringMotionOptions): IuiMotion {
  const from = iuiAssertFinite(options.from, "from");
  const target = iuiAssertFinite(options.to, "to");
  const v0 = iuiAssertFinite(options.velocity ?? 0, "velocity");
  const { stiffness, damping, mass } = iuiResolveSpring(options);
  const x0 = from - target;
  if (x0 === 0 && v0 === 0) return { duration: 0, target, at: () => ({ value: target, velocity: 0 }) };

  const speed = Math.sqrt(stiffness / mass);
  const ratio = damping / (2 * Math.sqrt(stiffness * mass));
  const limit = Math.max(Math.abs(x0), Math.abs(v0) / (speed * Math.max(1, 2 * ratio))) * (options.precision ?? 0.0005);

  let offset: (t: number) => number;
  let rate: (t: number) => number;
  let seconds: number;

  if (Math.abs(ratio - 1) < 1e-5) {
    const c = v0 + speed * x0;
    offset = (t) => (x0 + c * t) * Math.exp(-speed * t);
    rate = (t) => (v0 - speed * c * t) * Math.exp(-speed * t);
    seconds = settleTime((t) => (Math.abs(x0) + Math.abs(c) * t) * Math.exp(-speed * t), limit, 1 / speed);
  } else if (ratio < 1) {
    const decay = ratio * speed;
    const wave = speed * Math.sqrt(1 - ratio * ratio);
    const s = (v0 + decay * x0) / wave;
    offset = (t) => Math.exp(-decay * t) * (x0 * Math.cos(wave * t) + s * Math.sin(wave * t));
    rate = (t) =>
      Math.exp(-decay * t) * (v0 * Math.cos(wave * t) - (decay * s + wave * x0) * Math.sin(wave * t));
    seconds = decay === 0 ? Infinity : Math.max(0, Math.log(Math.hypot(x0, s) / limit) / decay);
  } else {
    const fast = speed * (ratio + Math.sqrt(ratio * ratio - 1));
    // Written as a quotient because the plain difference loses all digits for heavy damping.
    const slow = (speed * speed) / fast;
    const quick = -(v0 + slow * x0) / (fast - slow);
    const tail = x0 - quick;
    offset = (t) => tail * Math.exp(-slow * t) + quick * Math.exp(-fast * t);
    rate = (t) => -slow * tail * Math.exp(-slow * t) - fast * quick * Math.exp(-fast * t);
    seconds = settleTime((t) => Math.abs(tail) * Math.exp(-slow * t) + Math.abs(quick) * Math.exp(-fast * t), limit, 0);
  }

  const duration = seconds * 1000;
  return {
    duration,
    target,
    at(time) {
      if (time <= 0) return { value: from, velocity: v0 };
      if (time >= duration) return { value: target, velocity: 0 };
      const t = time / 1000;
      return { value: target + offset(t), velocity: rate(t) };
    },
  };
}

export interface IuiSpringEase {
  ease: (t: number) => number;
  /** Time in ms the curve was sampled over. Play it at this length to keep its physics. */
  duration: number;
}

/** Turns a spring into a 0 to 1 curve, for use wherever an easing is accepted. */
export function iuiSpringEase(options: IuiSpringOptions = {}): IuiSpringEase {
  const motion = iuiSpringMotion({ ...options, from: 0, to: 1 });
  if (!Number.isFinite(motion.duration)) {
    throw new IuiError("invalid-argument", "a spring without damping never ends and cannot become an easing");
  }
  return {
    duration: motion.duration,
    ease: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : motion.at(t * motion.duration).value),
  };
}
