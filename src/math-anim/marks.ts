import type { IuiPoint } from "../core/matrix.ts";
import { iuiDefineProps } from "../core/props.ts";
import { IuiText, type IuiTextOptions } from "../scene2d/text.ts";
import { type IuiPath, IuiPathBuilder } from "../vector/path.ts";
import { type IuiNumberFormat, iuiFormatNumber } from "./format.ts";

/** Line with an open tip. The tip shrinks along with short arrows and never fails at length zero. */
export function iuiArrowPath(from: IuiPoint, to: IuiPoint, options: { head?: number; both?: boolean } = {}): IuiPath {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const builder = new IuiPathBuilder();
  if (length < 1e-9) return builder.build();
  const head = Math.min(options.head ?? 10, length * 0.4);
  const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  builder.moveTo(from.x, from.y).lineTo(to.x, to.y);
  const tip = (at: IuiPoint, side: number) => {
    const [bx, by] = [at.x - ux * head * side, at.y - uy * head * side];
    const wide = head * 0.6;
    builder.moveTo(bx - uy * wide, by + ux * wide).lineTo(at.x, at.y).lineTo(bx + uy * wide, by - ux * wide);
  };
  tip(to, 1);
  if (options.both) tip(from, -1);
  return builder.build();
}

/** Curly brace beside the line from one point to another, on its left when `depth` is above zero. */
export function iuiBracePath(from: IuiPoint, to: IuiPoint, depth = 12): { path: IuiPath; tip: IuiPoint } {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  const at = (along: number, out: number): [number, number] => [from.x + ux * along + uy * out * depth, from.y + uy * along - ux * out * depth];
  // Ends and tip keep their form while only the straight parts stretch.
  const bend = Math.min(Math.abs(depth), length / 4);
  const middle = length / 2;
  const builder = new IuiPathBuilder().moveTo(...at(0, 0));
  builder.bezierCurveTo(...at(0, 0.35), ...at(bend * 0.4, 0.5), ...at(bend, 0.5)).lineTo(...at(middle - bend, 0.5));
  builder.bezierCurveTo(...at(middle - bend * 0.4, 0.5), ...at(middle, 0.65), ...at(middle, 1));
  builder.bezierCurveTo(...at(middle, 0.65), ...at(middle + bend * 0.4, 0.5), ...at(middle + bend, 0.5)).lineTo(...at(length - bend, 0.5));
  builder.bezierCurveTo(...at(length - bend * 0.4, 0.5), ...at(length, 0.35), ...at(length, 0));
  const [x, y] = at(middle, 1);
  return { path: builder.build(), tip: { x, y } };
}

/** Marks the angle at `corner` between two arms. Right angles get a square. */
export function iuiAnglePath(
  corner: IuiPoint,
  a: IuiPoint,
  b: IuiPoint,
  options: { radius?: number; reflex?: boolean } = {},
): { path: IuiPath; degrees: number; label: IuiPoint } {
  const arms = [a, b].map((arm) => Math.hypot(arm.x - corner.x, arm.y - corner.y));
  const radius = Math.min(options.radius ?? 24, (2 / 3) * Math.min(...arms));
  const start = Math.atan2(a.y - corner.y, a.x - corner.x);
  let sweep = Math.atan2(b.y - corner.y, b.x - corner.x) - start;
  sweep = Math.atan2(Math.sin(sweep), Math.cos(sweep));
  if (options.reflex) sweep -= Math.sign(sweep || 1) * 2 * Math.PI;
  const degrees = (Math.abs(sweep) * 180) / Math.PI;
  const at = (angle: number, reach: number) => ({ x: corner.x + Math.cos(angle) * reach, y: corner.y + Math.sin(angle) * reach });
  const builder = new IuiPathBuilder();
  const first = at(start, radius);
  if (radius > 0) {
    if (Math.abs(degrees - 90) < 0.01) {
      const [outer, last] = [at(start + sweep / 2, radius * 0.7 * Math.SQRT2), at(start + sweep, radius * 0.7)];
      const near = at(start, radius * 0.7);
      builder.moveTo(near.x, near.y).lineTo(outer.x, outer.y).lineTo(last.x, last.y);
    } else {
      builder.moveTo(first.x, first.y).arc(corner.x, corner.y, radius, radius, (start * 180) / Math.PI, (sweep * 180) / Math.PI);
    }
  }
  return { path: builder.build(), degrees, label: at(start + sweep / 2, radius * 1.6) };
}

/** Text that shows a number. Animate `value` and it counts. */
export class IuiNumber extends IuiText {
  declare value: number;
  declare format: IuiNumberFormat;

  constructor(options: Omit<IuiTextOptions, "text"> & { value?: number; format?: IuiNumberFormat } = {}) {
    super();
    this.assign(options);
  }
}
iuiDefineProps(IuiNumber, "shape", { value: 0, format: Object.freeze({}) as IuiNumberFormat });
Object.defineProperty(IuiNumber.prototype, "text", {
  configurable: true,
  get(this: IuiNumber) {
    return iuiFormatNumber(this.value, this.format);
  },
});
