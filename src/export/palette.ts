import { iuiParseColor } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import type { IuiPixels } from "../scene2d/raster.ts";

/** Colours as `[r, g, b]` bytes. */
export type IuiPalette = readonly (readonly [number, number, number])[];

export interface IuiPaletteOptions {
  /** Upper limit, 2 to 256. */
  colors?: number;
  /** Colours that must appear exactly, such as a brand colour. */
  keep?: readonly string[];
}

/** Pixels below this alpha count as see-through, because a palette image knows only yes or no. */
export const IUI_ALPHA_CUT = 128;

interface Cell {
  count: number;
  r: number;
  g: number;
  b: number;
}

interface Bin extends Cell {
  at: [number, number, number];
}

interface Box {
  bins: Bin[];
  /** Sum of squared distances to the mean. */
  spread: number;
}

/** Collects colours of any number of pictures, then reduces them to a palette. */
export class IuiPaletteBuilder {
  /** 32 steps per channel, with the true sums in every cell. */
  #cells = new Map<number, Cell>();
  /** Colours as they are. Counting stops at a limit, beyond which no colour is worth a place of its own. */
  #exact = new Map<number, number>();
  #isComplete = true;

  add({ data }: IuiPixels): this {
    const cells = this.#cells;
    let lastKey = -1;
    let last: Cell | undefined;
    let [run, runColor] = [0, -1];
    const count = () => {
      if (run === 0) return;
      const known = this.#exact.get(runColor);
      if (known === undefined && this.#exact.size >= MOST_EXACT) this.#isComplete = false;
      else this.#exact.set(runColor, (known ?? 0) + run);
    };
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! < IUI_ALPHA_CUT) continue;
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      const color = (r << 16) | (g << 8) | b;
      if (color !== runColor) {
        count();
        [run, runColor] = [0, color];
      }
      run++;
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      if (key !== lastKey) {
        last = cells.get(key);
        if (!last) cells.set(key, (last = { count: 0, r: 0, g: 0, b: 0 }));
        lastKey = key;
      }
      last!.count++;
      last!.r += r;
      last!.g += g;
      last!.b += b;
    }
    count();
    return this;
  }

  build(options: IuiPaletteOptions = {}): IuiPalette {
    const limit = options.colors ?? 256;
    if (!Number.isInteger(limit) || limit < 2 || limit > 256) {
      throw new IuiError("invalid-argument", "a palette holds 2 to 256 colours");
    }
    const kept = (options.keep ?? []).map((text) => {
      const { r, g, b } = iuiParseColor(text);
      return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)] as [number, number, number];
    });
    if (kept.length > limit) throw new IuiError("invalid-argument", "more colours to keep than the palette can hold");
    const { flat, bins } = this.#flat(limit - kept.length);
    kept.push(...flat);
    const wanted = limit - kept.length;
    let centers = bins.length <= wanted ? bins.map((bin) => bin.at) : wanted > 0 ? refine(split(bins, wanted), bins) : [];
    centers = centers.map((center) => center.map(Math.round) as [number, number, number]);
    const unique = new Map<number, [number, number, number]>();
    for (const color of [...kept, ...centers]) unique.set((color[0] << 16) | (color[1] << 8) | color[2], color);
    const palette = [...unique.values()];
    return palette.length > 0 ? palette : [[0, 0, 0]];
  }

  /**
   * Colours that stay exactly as they are: all of them if there is room, otherwise those
   * that fill large areas. `bins` holds the rest.
   */
  #flat(room: number): { flat: [number, number, number][]; bins: Bin[] } {
    const split = (color: number): [number, number, number] => [color >> 16, (color >> 8) & 255, color & 255];
    if (this.#isComplete && this.#exact.size <= room) return { flat: [...this.#exact.keys()].map(split), bins: [] };
    let pixels = 0;
    for (const { count } of this.#cells.values()) pixels += count;
    const large = [...this.#exact].filter(([, count]) => count * 200 >= pixels).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const flat = large.slice(0, Math.floor(room / 2));
    const cells = new Map([...this.#cells].map(([key, cell]) => [key, { ...cell }]));
    for (const [color, count] of flat) {
      const [r, g, b] = split(color);
      const cell = cells.get(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3))!;
      cell.count -= count;
      cell.r -= r * count;
      cell.g -= g * count;
      cell.b -= b * count;
    }
    return { flat: flat.map(([color]) => split(color)), bins: [...cells.values()].filter(({ count }) => count > 0).map((cell): Bin => ({ ...cell, at: mean(cell) })) };
  }
}

const MOST_EXACT = 65_536;

const mean = (cell: Cell): [number, number, number] => [cell.r / cell.count, cell.g / cell.count, cell.b / cell.count];

function total(bins: readonly Bin[]): Cell {
  const sum: Cell = { count: 0, r: 0, g: 0, b: 0 };
  for (const bin of bins) {
    sum.count += bin.count;
    sum.r += bin.r;
    sum.g += bin.g;
    sum.b += bin.b;
  }
  return sum;
}

function makeBox(bins: Bin[]): Box {
  const middle = mean(total(bins));
  let spread = 0;
  for (const { at, count } of bins) {
    // Rare colours weigh a little more than their share, so thin accents are not swallowed.
    spread += Math.sqrt(count) * ((at[0] - middle[0]) ** 2 + (at[1] - middle[1]) ** 2 + (at[2] - middle[2]) ** 2);
  }
  return { bins, spread };
}

/** Keeps cutting the most uneven group where that lowers the error most. */
function split(bins: Bin[], count: number): [number, number, number][] {
  const boxes = [makeBox(bins)];
  while (boxes.length < count) {
    let worst = -1;
    for (const [i, box] of boxes.entries()) {
      if (box.bins.length > 1 && (worst < 0 || box.spread > boxes[worst]!.spread)) worst = i;
    }
    if (worst < 0) break;
    const { bins: group } = boxes[worst]!;
    let best = { gain: -1, axis: 0, cut: 1 };
    for (const axis of [0, 1, 2] as const) {
      const sorted = [...group].sort((a, b) => a.at[axis] - b.at[axis]);
      let [leftWeight, leftSum] = [0, 0];
      let [rightWeight, rightSum] = [0, 0];
      for (const { at, count: n } of sorted) {
        rightWeight += Math.sqrt(n);
        rightSum += at[axis] * Math.sqrt(n);
      }
      for (let i = 1; i < sorted.length; i++) {
        const { at, count: n } = sorted[i - 1]!;
        const weight = Math.sqrt(n);
        leftWeight += weight;
        leftSum += at[axis] * weight;
        rightWeight -= weight;
        rightSum -= at[axis] * weight;
        const gain = ((leftWeight * rightWeight) / (leftWeight + rightWeight)) * (leftSum / leftWeight - rightSum / rightWeight) ** 2;
        if (gain > best.gain) best = { gain, axis, cut: i };
      }
    }
    const sorted = [...group].sort((a, b) => a.at[best.axis]! - b.at[best.axis]!);
    boxes.splice(worst, 1, makeBox(sorted.slice(0, best.cut)), makeBox(sorted.slice(best.cut)));
  }
  return boxes.map((box) => mean(total(box.bins)));
}

/** A few rounds of moving every colour to the middle of what it stands for. */
function refine(centers: [number, number, number][], bins: readonly Bin[]): [number, number, number][] {
  let current = centers;
  for (let round = 0; round < 3; round++) {
    const sums = current.map((): Cell => ({ count: 0, r: 0, g: 0, b: 0 }));
    for (const bin of bins) {
      const sum = sums[closest(current, bin.at[0], bin.at[1], bin.at[2])]!;
      sum.count += bin.count;
      sum.r += bin.r;
      sum.g += bin.g;
      sum.b += bin.b;
    }
    current = current.map((center, i) => (sums[i]!.count > 0 ? mean(sums[i]!) : center));
  }
  return current;
}

function closest(palette: IuiPalette, r: number, g: number, b: number): number {
  let best = 0;
  let least = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const color = palette[i]!;
    const gap = (color[0] - r) ** 2 + (color[1] - g) ** 2 + (color[2] - b) ** 2;
    if (gap < least) {
      least = gap;
      best = i;
    }
  }
  return best;
}

export interface IuiMapOptions {
  /**
   * Strength of a fixed pattern that hides colour bands, 0 to 1. The pattern does not
   * move between frames, so it neither flickers nor bloats the file.
   */
  dither?: number;
  /** Index for see-through pixels. */
  transparent?: number;
}

/** Spread-out order of the numbers 0 to 63 on an 8 by 8 tile. */
const TILE = Array.from({ length: 64 }, (_, i) => {
  const [x, y] = [i % 8, i >> 3];
  let value = 0;
  for (let bit = 0; bit < 3; bit++) value |= ((((x ^ y) >> bit) & 1) << (5 - 2 * bit)) | (((y >> bit) & 1) << (4 - 2 * bit));
  return (value + 0.5) / 64 - 0.5;
});

/** Finds the best palette entry for every pixel. */
export function iuiMapToPalette({ width, data }: IuiPixels, palette: IuiPalette, options: IuiMapOptions = {}): Uint8Array {
  const { dither = 0, transparent = 0 } = options;
  const known = new Map<number, number>();
  const result = new Uint8Array(data.length / 4);
  const strength = Math.min(1, Math.max(0, dither)) * (255 / Math.cbrt(palette.length));
  for (let at = 0, i = 0; i < data.length; at++, i += 4) {
    if (data[i + 3]! < IUI_ALPHA_CUT) {
      result[at] = transparent;
      continue;
    }
    const shift = strength === 0 ? 0 : TILE[((Math.floor(at / width) & 7) << 3) | (at % width & 7)]! * strength;
    const r = Math.min(255, Math.max(0, Math.round(data[i]! + shift)));
    const g = Math.min(255, Math.max(0, Math.round(data[i + 1]! + shift)));
    const b = Math.min(255, Math.max(0, Math.round(data[i + 2]! + shift)));
    const key = (r << 16) | (g << 8) | b;
    let index = known.get(key);
    if (index === undefined) known.set(key, (index = closest(palette, r, g, b)));
    result[at] = index;
  }
  return result;
}
