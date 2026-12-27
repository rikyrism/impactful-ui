/** Position and speed at one instant. Speed is in units per second. */
export interface IuiMotionSample {
  value: number;
  velocity: number;
}

/**
 * Movement described as a pure function of time. It can be sampled in any order,
 * which keeps live playback, tests and export identical.
 */
export interface IuiMotion {
  /** Time in ms until rest. `Infinity` when it never settles. */
  readonly duration: number;
  /** Value at rest. */
  readonly target: number;
  at(time: number): IuiMotionSample;
}

export function iuiStill(value: number): IuiMotion {
  return { duration: 0, target: value, at: () => ({ value, velocity: 0 }) };
}
