/** How one stretch of time repeats. */
export interface IuiPlaybackShape {
  /** Length of one pass in ms. */
  duration: number;
  /** Extra passes after the first one. `Infinity` loops forever. */
  repeat: number;
  /** Pause between passes in ms. */
  gap: number;
  /** Runs every second pass backwards. */
  alternate: boolean;
  /** Runs the first pass backwards. */
  reversed: boolean;
}

export interface IuiPlayhead {
  /** Zero-based pass. */
  iteration: number;
  /** Time since this pass began, without the gap. */
  elapsed: number;
  /** Time inside the content, already mirrored for backward passes. */
  local: number;
  backward: boolean;
}

/** Hides the last digits of float noise, so 0.1 + 0.2 meets 0.3. */
export function iuiTidyTime(time: number): number {
  // Adding zero turns a negative zero into a plain one.
  return Number.isFinite(time) ? Math.round(time * 1e7) / 1e7 + 0 : time;
}

export function iuiTotalDuration(shape: IuiPlaybackShape): number {
  if (shape.duration <= 0) return 0;
  return iuiTidyTime((shape.duration + shape.gap) * (shape.repeat + 1) - shape.gap);
}

/** Finds pass and position for an overall time. Index and remainder come from one division so they always agree. */
export function iuiLocate(shape: IuiPlaybackShape, time: number): IuiPlayhead {
  const total = iuiTotalDuration(shape);
  const t = Math.min(Math.max(time, 0), total);
  const cycle = shape.duration + shape.gap;
  let iteration = 0;
  if (cycle > 0 && total > 0) {
    iteration = Math.min(shape.repeat, Math.floor((t / cycle) * (1 + 1e-15) + 1e-12));
  }
  const elapsed = Math.min(shape.duration, Math.max(0, iteration === 0 ? t : iuiTidyTime(t - iteration * cycle)));
  const backward = shape.reversed !== (shape.alternate && iteration % 2 === 1);
  return { iteration, elapsed, local: backward ? shape.duration - elapsed : elapsed, backward };
}
