import { IuiError } from "../core/errors.ts";
import type { IuiProperties } from "./keyframes.ts";
import type { IuiTargets } from "./target.ts";
import { IuiTimeline, type IuiPosition, type IuiTimelineOptions, type IuiTweenOptions } from "./timeline.ts";

/** One step of a sequence written as data. */
export type IuiStep =
  | ({ targets: IuiTargets; to: IuiProperties } & IuiTweenOptions)
  | ({ targets: IuiTargets; from: IuiProperties } & IuiTweenOptions)
  | { targets: IuiTargets; set: IuiProperties; at?: IuiPosition }
  | { call: (timeline: IuiTimeline) => void; at?: IuiPosition }
  | { label: string; at?: IuiPosition }
  | { wait: number; at?: IuiPosition }
  | { steps: readonly IuiStep[]; at?: IuiPosition; options?: IuiTimelineOptions };

/** Builds a timeline from a list of steps, one after another unless a step says otherwise. */
export function iuiSequence(steps: readonly IuiStep[], options: IuiTimelineOptions = {}): IuiTimeline {
  const timeline = new IuiTimeline(options);
  for (const step of steps) {
    if ("to" in step) {
      const { targets, to, ...rest } = step;
      timeline.to(targets, to, rest);
    } else if ("from" in step) {
      const { targets, from, ...rest } = step;
      timeline.from(targets, from, rest);
    } else if ("set" in step) timeline.set(step.targets, step.set, step.at);
    else if ("call" in step) timeline.call(step.call, step.at);
    else if ("label" in step) timeline.label(step.label, step.at);
    else if ("wait" in step) timeline.wait(step.wait, step.at);
    else if ("steps" in step) {
      timeline.add(iuiSequence(step.steps, { defaults: timeline.defaults, ...step.options }), step.at);
    } else throw new IuiError("invalid-argument", "a step needs one of: to, from, set, call, label, wait, steps");
  }
  return timeline;
}

export interface IuiPhaseSpan {
  start: number;
  end: number;
  duration: number;
  /** Progress inside this phase for a time on the whole loop, limited to `[0, 1]`. */
  progress(time: number): number;
}

/**
 * Splits one loop into named phases by relative weight. Parts that share the table
 * stay in step, however the total length changes.
 */
export function iuiPhases<K extends string>(duration: number, weights: Record<K, number>): Record<K, IuiPhaseSpan> {
  const entries = Object.entries(weights) as [K, number][];
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (!(total > 0) || entries.some(([, weight]) => !(weight >= 0))) {
    throw new IuiError("invalid-argument", "phase weights must be positive and add up to more than zero");
  }
  const result = {} as Record<K, IuiPhaseSpan>;
  let passed = 0;
  for (const [name, weight] of entries) {
    const start = (passed / total) * duration;
    passed += weight;
    const end = (passed / total) * duration;
    result[name] = {
      start,
      end,
      duration: end - start,
      progress: (time) => (end === start ? (time >= end ? 1 : 0) : Math.min(1, Math.max(0, (time - start) / (end - start)))),
    };
  }
  return result;
}
