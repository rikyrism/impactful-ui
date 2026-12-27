import { IuiError, iuiAssertFinite } from "../core/errors.ts";
import { iuiClamp, iuiSnap } from "../core/math.ts";
import { type IuiBounds, iuiNormalizeBounds } from "./bounds.ts";
import { type IuiMotion, iuiStill } from "./motion.ts";
import { type IuiSpringOptions, iuiSpringMotion } from "./spring.ts";

export interface IuiInertiaOptions {
  from: number;
  /** Release speed in units per second. */
  velocity: number;
  /** How long it coasts, in ms. About 63 % of the trip is done after this time. */
  timeConstant?: number;
  bounds?: IuiBounds;
  /** Step size, list of points, or a function that picks the resting place. */
  snap?: number | readonly number[] | ((rest: number) => number);
  /** Spring that catches the value at a bound. */
  catch?: IuiSpringOptions;
  /** Remaining distance that counts as stopped. */
  restDistance?: number;
}

/**
 * Coasting after a release. Leaves at exactly the release speed, may settle on a snap
 * point, and hands over to a spring at the exact moment it meets a bound.
 */
export function iuiInertiaMotion(options: IuiInertiaOptions): IuiMotion {
  const from = iuiAssertFinite(options.from, "from");
  const velocity = iuiAssertFinite(options.velocity, "velocity");
  const tau = iuiAssertFinite(options.timeConstant ?? 325, "timeConstant");
  if (tau <= 0) throw new IuiError("invalid-argument", "timeConstant must be above zero");
  const rest = options.restDistance ?? 0.25;
  if (!(rest > 0)) throw new IuiError("invalid-argument", "restDistance must be above zero");
  const { min, max } = iuiNormalizeBounds(options.bounds);
  const spring = options.catch ?? { duration: 400, bounce: 0 };

  if (from < min || from > max) {
    return iuiSpringMotion({ ...spring, from, to: iuiClamp(from, min, max), velocity });
  }

  const natural = from + (velocity * tau) / 1000;
  const { snap } = options;
  let target = natural;
  if (snap !== undefined) {
    target = iuiAssertFinite(typeof snap === "function" ? snap(natural) : iuiSnap(natural, snap), "snap result");
    target = iuiClamp(target, min, max);
    // A snap point rarely matches the natural path. A spring reaches it without a speed jump.
    return target === from && velocity === 0
      ? iuiStill(from)
      : iuiSpringMotion({ duration: tau * 1.6, bounce: 0, from, to: target, velocity });
  }

  const reach = target - from;
  if (Math.abs(reach) <= rest) return iuiStill(from);
  const coast = (time: number) => {
    const left = reach * Math.exp(-time / tau);
    return { value: target - left, velocity: (left / tau) * 1000 };
  };

  if (target >= min && target <= max) {
    const duration = tau * Math.log(Math.abs(reach) / rest);
    // The last bit is spread over the trip, so it ends on the target without a hop.
    const end = target - Math.sign(reach) * rest;
    return {
      duration,
      target: end,
      at(time) {
        if (time <= 0) return { value: from, velocity };
        if (time >= duration) return { value: end, velocity: 0 };
        return coast(time);
      },
    };
  }

  const wall = target > max ? max : min;
  const contact = wall === from ? 0 : -tau * Math.log((target - wall) / reach);
  const landing = iuiSpringMotion({ ...spring, from: wall, to: wall, velocity: coast(contact).velocity });
  return {
    duration: contact + landing.duration,
    target: wall,
    at(time) {
      if (time <= 0) return { value: from, velocity };
      return time < contact ? coast(time) : landing.at(time - contact);
    },
  };
}
