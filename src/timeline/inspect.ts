import { iuiCanMix, iuiSplitValue } from "../core/mix.ts";
import { iuiAdapterFor } from "./target.ts";
import type { IuiTimeline } from "./timeline.ts";

export interface IuiContinuityFinding {
  kind: "jump" | "open-loop";
  key: string;
  target: object;
  /** Time in ms at which the step was seen. */
  time: number;
  before: number | string;
  after: number | string;
}

export interface IuiInspectOptions {
  /** Distance between samples in ms. */
  step?: number;
  /** A step larger than this many times the usual one counts as a jump. */
  tolerance?: number;
  /** Also checks that the last frame leads back into the first. */
  loop?: boolean;
}

const size = (a: number | string, b: number | string): number => {
  if (typeof a === "number" && typeof b === "number") return Math.abs(b - a);
  if (!iuiCanMix(a, b)) return a === b ? 0 : Infinity;
  const numbers = (value: number | string) =>
    iuiSplitValue(String(value)).flatMap((part) =>
      part.kind === "number" ? [part.value] : part.kind === "color" ? [part.color.r, part.color.g, part.color.b, part.color.a] : [],
    );
  const right = numbers(b);
  return numbers(a).reduce((sum, n, i) => sum + Math.abs(n - (right[i] ?? n)), 0);
};

/**
 * Plays one pass silently and reports values that jump instead of move, or a loop that
 * does not close. Afterwards the timeline is back where it was.
 */
export function iuiInspectTimeline(timeline: IuiTimeline, options: IuiInspectOptions = {}): IuiContinuityFinding[] {
  const step = Math.max(1, options.step ?? 1000 / 60);
  const tolerance = options.tolerance ?? 4;
  const duration = timeline.duration;
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const resume = timeline.time;
  const wasPlaying = timeline.isPlaying;
  if (wasPlaying) timeline.pause();
  const tracks = timeline.tracks();
  const count = Math.max(2, Math.ceil(duration / step));
  const history = tracks.map((): (number | string)[] => []);
  for (let i = 0; i <= count; i++) {
    // Stops just short of the end, where a repeating timeline would already show its next pass.
    timeline.seek(Math.min((i / count) * duration, duration - 1e-3), { silent: true });
    for (const [t, { target, key }] of tracks.entries()) {
      history[t]!.push(iuiAdapterFor(target).capture(target, key).value);
    }
  }
  timeline.seek(resume, { silent: true });
  if (wasPlaying) timeline.play();

  const findings: IuiContinuityFinding[] = [];
  for (const [t, { target, key }] of tracks.entries()) {
    const values = history[t]!;
    const steps = values.slice(1).map((value, i) => size(values[i]!, value));
    const range = Math.max(...steps.filter(Number.isFinite), 0);
    for (const [i, change] of steps.entries()) {
      const near = Math.max(steps[i - 1] ?? 0, steps[i + 1] ?? 0);
      const isolated = change > near * tolerance && change > 0 && change >= range * 0.5;
      if (change !== Infinity && !isolated) continue;
      findings.push({ kind: "jump", key, target, time: ((i + 1) / count) * duration, before: values[i]!, after: values[i + 1]! });
    }
    const [first, last] = [values[0]!, values[values.length - 1]!];
    if (options.loop && size(last, first) > Math.max(range, 1e-3)) {
      findings.push({ kind: "open-loop", key, target, time: duration, before: last, after: first });
    }
  }
  return findings;
}
