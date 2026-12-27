import { iuiClamp, iuiRound, iuiWrap } from "../core/math.ts";
import { IuiPath } from "./path.ts";

export interface IuiTrimOptions {
  /** Shares of the length, 0 to 1. */
  start?: number;
  end?: number;
  /** Turns the visible stretch around the outline. 1 is one full turn. */
  offset?: number;
  /** Trims every outline on its own instead of treating them as one line. */
  each?: boolean;
}

export function iuiTrimPath(path: IuiPath, options: IuiTrimOptions): IuiPath {
  let a = iuiClamp(options.start ?? 0, 0, 1);
  let b = iuiClamp(options.end ?? 1, 0, 1);
  if (a > b) [a, b] = [b, a];
  if (b - a >= 1 - 1e-9) return path;
  if (b - a <= 1e-9) return new IuiPath();
  const offset = iuiWrap(options.offset ?? 0, 0, 1);
  return path.slice(a + offset, b + offset, { each: options.each ?? false });
}

/** Style that shows a stretch of an SVG stroke. Works on any element that has `pathLength="1"`. */
export interface IuiStrokeWindow {
  strokeDasharray: string;
  strokeDashoffset: number;
  /** Round caps would leave a dot behind when nothing is visible. */
  opacity: 0 | 1;
}

export function iuiStrokeWindow(start: number, end: number): IuiStrokeWindow {
  const a = iuiClamp(Math.min(start, end), 0, 1);
  const b = iuiClamp(Math.max(start, end), 0, 1);
  const visible = iuiRound(b - a, 5);
  return { strokeDasharray: `${visible} 1.5`, strokeDashoffset: iuiRound(-a, 5), opacity: visible > 0 ? 1 : 0 };
}

/** Dash and gap that fit a line evenly: open lines end with a full dash, closed ones have no seam. */
export function iuiFitDash(length: number, dash: number, gap: number, closed = false): [number, number] {
  if (!(length > 0) || !(dash > 0) || gap < 0) return [Math.max(0, length), 0];
  const period = dash + gap;
  const count = Math.max(1, Math.round(closed ? length / period : (length + gap) / period));
  const scale = length / (closed ? count * period : count * period - gap);
  return [dash * scale, gap * scale];
}

/** A light travelling along a line: enters at 0, leaves at 1. `size` is its share of the length. */
export function iuiPulse(progress: number, size = 0.2): { start: number; end: number } {
  const head = iuiClamp(progress, 0, 1) * (1 + size);
  return { start: iuiClamp(head - size, 0, 1), end: iuiClamp(head, 0, 1) };
}
