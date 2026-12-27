import { IuiError } from "../core/errors.ts";
import { type IuiEase, type IuiEaseInput, iuiResolveEase } from "./easing.ts";
import type { IuiSegment } from "./lane.ts";
import { iuiTidyTime } from "./playhead.ts";
import type { IuiValue } from "./target.ts";

export interface IuiKeyframe {
  from?: IuiValue;
  to: IuiValue;
  /** Left out, the remaining time of the tween is shared evenly. */
  duration?: number;
  /** Holds the previous value for this long first. */
  delay?: number;
  ease?: IuiEaseInput;
}

export type IuiPropertyShape = IuiValue | IuiKeyframe | readonly (IuiValue | IuiKeyframe)[];

/**
 * What a property should do: a destination, a list of values to pass through,
 * detailed keyframes, or a function that returns one of these per target.
 */
export type IuiPropertyInput = IuiPropertyShape | ((target: object, index: number, total: number) => IuiPropertyShape);

export type IuiProperties = Record<string, IuiPropertyInput>;

const isKeyframe = (item: IuiValue | IuiKeyframe): item is IuiKeyframe => typeof item === "object" && item !== null;

function assertValue(value: unknown, key: string): void {
  if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) return;
  throw new IuiError("invalid-argument", `"${key}" needs a finite number or a string, received ${String(value)}`);
}

export function iuiAssertDuration(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new IuiError("invalid-argument", `${label} must be zero or a positive number of milliseconds, received ${value}`);
  }
  return value;
}

/** Turns one property description into timed segments that exactly fill the tween. */
export function iuiBuildSegments(
  key: string,
  shape: IuiPropertyShape,
  timing: { delay: number; duration: number; ease: IuiEase },
): IuiSegment[] {
  if (!Array.isArray(shape) && !isKeyframe(shape as IuiValue)) {
    assertValue(shape, key);
    return [{ start: timing.delay, duration: timing.duration, path: [shape as IuiValue], ease: timing.ease }];
  }
  const items = (Array.isArray(shape) ? shape : [shape]) as (IuiValue | IuiKeyframe)[];
  if (items.length === 0) throw new IuiError("invalid-argument", `"${key}" has an empty list of values`);

  if (!items.some(isKeyframe)) {
    const values = items as IuiValue[];
    for (const value of values) assertValue(value, key);
    const segment: IuiSegment = {
      start: timing.delay,
      duration: timing.duration,
      path: values.length === 1 ? [...values] : values.slice(1),
      ease: timing.ease,
    };
    if (values.length > 1) segment.from = values[0]!;
    return [segment];
  }

  const frames: IuiKeyframe[] = [];
  let lead: IuiValue | undefined;
  for (const [i, item] of items.entries()) {
    if (isKeyframe(item)) frames.push(item);
    else if (i === 0) lead = item;
    else frames.push({ to: item });
  }
  const fixed = frames.reduce((sum, frame) => sum + (frame.duration ?? 0) + (frame.delay ?? 0), 0);
  const open = frames.filter((frame) => frame.duration === undefined).length;
  const share = open > 0 ? Math.max(0, timing.duration - fixed) / open : 0;
  let cursor = timing.delay;
  return frames.map((frame, i) => {
    assertValue(frame.to, key);
    const from = frame.from ?? (i === 0 ? lead : undefined);
    const start = cursor + iuiAssertDuration(frame.delay ?? 0, "keyframe delay");
    const duration = iuiAssertDuration(frame.duration ?? share, "keyframe duration");
    cursor = iuiTidyTime(start + duration);
    const segment: IuiSegment = {
      start: iuiTidyTime(start),
      duration,
      path: [frame.to],
      ease: frame.ease === undefined ? timing.ease : iuiResolveEase(frame.ease),
    };
    if (from !== undefined) {
      assertValue(from, key);
      segment.from = from;
    }
    return segment;
  });
}
