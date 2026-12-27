import { iuiClamp } from "../core/math.ts";

export interface IuiBounds {
  min?: number;
  max?: number;
}

/** Fills in open sides and swaps reversed ones, as happens when content outgrows its box. */
export function iuiNormalizeBounds(bounds: IuiBounds = {}): { min: number; max: number } {
  const min = bounds.min ?? -Infinity;
  const max = bounds.max ?? Infinity;
  return min <= max ? { min, max } : { min: max, max: min };
}

/** Lets a dragged value pass its bounds at reduced speed. Give 0 for a wall and 1 for no limit. */
export function iuiRubberBand(value: number, bounds: IuiBounds, give = 0.35): number {
  const { min, max } = iuiNormalizeBounds(bounds);
  const edge = iuiClamp(value, min, max);
  return edge + (value - edge) * iuiClamp(give, 0, 1);
}

/** Undoes `iuiRubberBand`, so grabbing a stretched item does not make it jump. */
export function iuiRubberBandInverse(shown: number, bounds: IuiBounds, give = 0.35): number {
  const { min, max } = iuiNormalizeBounds(bounds);
  const edge = iuiClamp(shown, min, max);
  const factor = iuiClamp(give, 0, 1);
  return factor === 0 ? edge : edge + (shown - edge) / factor;
}
