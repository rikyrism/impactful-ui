import { iuiAssertFinite } from "../core/errors.ts";
import { type IuiMotion, iuiStill } from "./motion.ts";

export interface IuiGlideOptions {
  from: number;
  to: number;
  velocity?: number;
  /** Exact travel time in ms. */
  duration?: number;
  /** Shortens the trip when the entry speed would carry it past the target. */
  overshoot?: boolean;
}

/**
 * Cheap alternative to a spring with a fixed length: one cubic that leaves with the
 * given speed and arrives with none. Redirecting it mid-way never causes a jolt.
 */
export function iuiGlideMotion(options: IuiGlideOptions): IuiMotion {
  const from = iuiAssertFinite(options.from, "from");
  const target = iuiAssertFinite(options.to, "to");
  const v = iuiAssertFinite(options.velocity ?? 0, "velocity") / 1000;
  let duration = iuiAssertFinite(options.duration ?? 300, "duration");
  const gap = from - target;
  if (duration <= 0 || (gap === 0 && v === 0)) return iuiStill(target);
  if (!options.overshoot) {
    if (v * gap >= 0 && v !== 0) {
      // Moving away or already there: some excursion is unavoidable, so keep the length.
    } else if (Math.abs(v) * duration > 3 * Math.abs(gap)) {
      duration = (3 * Math.abs(gap)) / Math.abs(v);
    }
  }
  const a = (v * duration + 2 * gap) / duration ** 3;
  const b = -(2 * v * duration + 3 * gap) / duration ** 2;
  return {
    duration,
    target,
    at(time) {
      if (time <= 0) return { value: from, velocity: v * 1000 };
      if (time >= duration) return { value: target, velocity: 0 };
      return {
        value: target + ((a * time + b) * time + v) * time + gap,
        velocity: ((3 * a * time + 2 * b) * time + v) * 1000,
      };
    },
  };
}
