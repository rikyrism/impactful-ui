import { type IuiColor, iuiFormatColor, iuiTryParseColor } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import type { IuiBox, IuiMatrix } from "../core/matrix.ts";
import { iuiSplitValue } from "../core/mix.ts";

export interface IuiShadow {
  x?: number;
  y?: number;
  /** Softness, twice the deviation of the blur as in CSS. */
  blur?: number;
  color?: string;
}

/**
 * One step of an effect, measured in the units of what it is applied to. A colour matrix
 * holds three rows of red, green, blue, alpha and a constant.
 */
export type IuiFilter =
  /** `radiusY` makes it differ from top to bottom. */
  | { type: "blur"; radius: number; radiusY?: number }
  | { type: "shadow"; x: number; y: number; blur: number; color: string }
  /** Three rows of five factors: red, green, blue, alpha and a fixed share. `css` says the same in CSS, if that is possible. */
  | { type: "color"; matrix: readonly number[]; css?: string };

const LIGHT = [0.2126, 0.7152, 0.0722] as const;

/** Mixes every colour with its own grey: 0 is grey, 1 leaves it, above is more vivid. */
const vivid = (s: number): number[] => LIGHT.flatMap((_, row) => [...LIGHT.map((share, i) => share * (1 - s) + (i === row ? s : 0)), 0, 0]);

const scaled = (factor: number, shift = 0): number[] => [0, 1, 2].flatMap((row) => [0, 1, 2, 3].map((i) => (i === row ? factor : 0)).concat(shift));

const SEPIA = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];

function turned(degrees: number): number[] {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [r, g, b] = [0.213, 0.715, 0.072];
  return [
    r + cos * (1 - r) - sin * r, g - cos * g - sin * g, b - cos * b + sin * (1 - b), 0, 0,
    r - cos * r + sin * 0.143, g + cos * (1 - g) + sin * 0.14, b - cos * b - sin * 0.283, 0, 0,
    r - cos * r - sin * (1 - r), g - cos * g + sin * g, b + cos * (1 - b) + sin * b, 0, 0,
  ];
}

const share = (amount: number) => Math.min(1, Math.max(0, amount));

const COLORS: Record<string, (amount: number) => number[]> = {
  brightness: (n) => scaled(Math.max(0, n)),
  contrast: (n) => scaled(Math.max(0, n), 0.5 - Math.max(0, n) / 2),
  saturate: (n) => vivid(Math.max(0, n)),
  grayscale: (n) => vivid(1 - share(n)),
  invert: (n) => scaled(1 - 2 * share(n), share(n)),
  sepia: (n) => [0, 1, 2].flatMap((row) => [...[0, 1, 2].map((i) => SEPIA[row * 3 + i]! * share(n) + (i === row ? 1 - share(n) : 0)), 0, 0]),
  "hue-rotate": turned,
};

function readShadow(text: string): IuiFilter {
  const lengths: number[] = [];
  let color = "rgb(0 0 0 / 0.35)";
  for (const part of iuiSplitValue(text)) {
    if (part.kind === "color") color = iuiFormatColor(part.color);
    else if (part.kind === "number" && (part.unit === "" || part.unit === "px")) lengths.push(part.value);
    else if (part.kind === "number" || part.text.trim() !== "") throw new IuiError("parse-failed", `"${text}" is not a shadow`);
  }
  if (lengths.length < 2 || lengths.length > 3) throw new IuiError("parse-failed", `a shadow needs two distances and an optional blur, received "${text}"`);
  return { type: "shadow", x: lengths[0]!, y: lengths[1]!, blur: Math.max(0, lengths[2] ?? 0), color };
}

/** Reads a shadow written like in CSS, such as `"0 4px 12px #0004"`, or given piece by piece. */
export function iuiReadShadow(shadow: IuiShadow | string): IuiFilter {
  if (typeof shadow === "string") return readShadow(shadow);
  const { x = 0, y = 0, blur = 0, color = "rgb(0 0 0 / 0.35)" } = shadow;
  return { type: "shadow", x, y, blur: Math.max(0, blur), color };
}

/** Reads the CSS notation for filters, for example `"blur(4px) saturate(1.4) drop-shadow(0 2px 6px #0004)"`. */
export function iuiParseFilter(text: string): IuiFilter[] {
  const clean = text.trim();
  if (clean === "" || clean === "none") return [];
  const filters: IuiFilter[] = [];
  let at = 0;
  while (at < clean.length) {
    const name = /^\s*([a-z-]+)\(/i.exec(clean.slice(at));
    if (!name) throw new IuiError("parse-failed", `"${text}" is not a filter`);
    let end = at + name[0].length;
    const from = end;
    for (let depth = 1; depth > 0; end++) {
      if (end >= clean.length) throw new IuiError("parse-failed", `"${text}" lacks a closing bracket`);
      if (clean[end] === "(") depth++;
      else if (clean[end] === ")") depth--;
    }
    const [kind, body] = [name[1]!.toLowerCase(), clean.slice(from, end - 1).trim()];
    at = end;
    if (kind === "drop-shadow") {
      filters.push(readShadow(body));
      continue;
    }
    const number = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|%|deg|turn|rad)?$/i.exec(body);
    if (!number && body !== "") throw new IuiError("parse-failed", `"${body}" is no amount for ${kind}()`);
    const unit = number?.[2]?.toLowerCase();
    const value = number ? Number(number[1]) * (unit === "%" ? 0.01 : unit === "turn" ? 360 : unit === "rad" ? 180 / Math.PI : 1) : kind === "blur" || kind === "hue-rotate" ? 0 : 1;
    if (kind === "blur") filters.push({ type: "blur", radius: Math.max(0, value) });
    else if (COLORS[kind]) filters.push({ type: "color", matrix: COLORS[kind](value), css: `${kind}(${value}${kind === "hue-rotate" ? "deg" : ""})` });
    else throw new IuiError("unsupported", `there is no filter named "${kind}"`);
  }
  return filters;
}

/** Leaves out steps that change nothing, so that nothing is spent on them. */
export function iuiActiveFilters(filters: readonly IuiFilter[] | undefined): readonly IuiFilter[] {
  if (!filters || filters.length === 0) return [];
  return filters.filter((filter) => filter.type === "color" || (filter.type === "blur" ? filter.radius > 0 || (filter.radiusY ?? 0) > 0 : (iuiTryParseColor(filter.color)?.a ?? 1) > 0));
}

/** The same steps in the pixels of a surface. Blurs may differ by direction once content is stretched. */
export type IuiPixelFilter =
  | { type: "blur"; x: number; y: number }
  | { type: "shadow"; dx: number; dy: number; x: number; y: number; color: string }
  | { type: "color"; matrix: readonly number[]; css?: string };

export function iuiFiltersInPixels(filters: readonly IuiFilter[], [a, b, c, d]: IuiMatrix): IuiPixelFilter[] {
  const [wide, high] = [Math.hypot(a, c), Math.hypot(b, d)];
  return filters.map((filter): IuiPixelFilter => {
    if (filter.type === "color") return filter;
    if (filter.type === "blur") {
      const { radius, radiusY = radius } = filter;
      return { type: "blur", x: Math.hypot(a * radius, c * radiusY), y: Math.hypot(b * radius, d * radiusY) };
    }
    const { x, y, blur, color } = filter;
    return { type: "shadow", dx: a * x + c * y, dy: b * x + d * y, x: (blur / 2) * wide, y: (blur / 2) * high, color };
  });
}

/** How far filters reach beyond what they are applied to, in pixels. */
export function iuiFilterReach(filters: readonly IuiPixelFilter[]): number {
  let reach = 0;
  for (const filter of filters) {
    if (filter.type === "blur") reach += 3 * Math.max(filter.x, filter.y);
    else if (filter.type === "shadow") reach += 3 * Math.max(filter.x, filter.y) + Math.max(Math.abs(filter.dx), Math.abs(filter.dy));
  }
  return Math.ceil(reach);
}

/** Weights of a soft blur, or `null` when nothing would change. */
function kernel(deviation: number): Float32Array | null {
  if (!(deviation > 0.05)) return null;
  const radius = Math.max(1, Math.ceil(deviation * 3));
  const weights = Float32Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * deviation ** 2)));
  const sum = weights.reduce((total, weight) => total + weight, 0);
  return weights.map((weight) => weight / sum);
}

/** Runs along rows or columns. Pixels beyond the border count like the last one, so full pictures stay full. */
function blurLines(from: Float32Array, to: Float32Array, lines: number, length: number, lineStep: number, step: number, deviation: number): boolean {
  if (deviation > 6) {
    // Three plain averages are as good as a true bell curve here, and take the same time for any width.
    const size = Math.max(1, Math.floor((deviation * 3 * Math.sqrt(2 * Math.PI)) / 4 + 0.5));
    const reach = [[(size - 1) >> 1, size >> 1], [size >> 1, (size - 1) >> 1], [size >> 1, size >> 1]] as const;
    const [line, next] = [new Float32Array(length), new Float32Array(length)];
    for (let n = 0; n < lines; n++) {
      for (let k = 0; k < 4; k++) {
        const base = n * lineStep + k;
        for (let i = 0; i < length; i++) line[i] = from[base + i * step]!;
        let [read, write] = [line, next];
        for (const [before, after] of reach) {
          let sum = 0;
          for (let i = -before; i <= after; i++) sum += read[Math.min(length - 1, Math.max(0, i))]!;
          for (let i = 0; i < length; i++) {
            write[i] = sum / (before + after + 1);
            sum += read[Math.min(length - 1, i + after + 1)]! - read[Math.max(0, i - before)]!;
          }
          [read, write] = [write, read];
        }
        for (let i = 0; i < length; i++) to[base + i * step] = Math.max(0, read[i]!);
      }
    }
    return true;
  }
  const weights = kernel(deviation);
  if (!weights) return false;
  const radius = weights.length >> 1;
  for (let n = 0; n < lines; n++) {
    for (let i = 0; i < length; i++) {
      let [r, g, b, a] = [0, 0, 0, 0];
      for (let w = -radius; w <= radius; w++) {
        const at = n * lineStep + Math.min(length - 1, Math.max(0, i + w)) * step;
        const weight = weights[w + radius]!;
        r += from[at]! * weight;
        g += from[at + 1]! * weight;
        b += from[at + 2]! * weight;
        a += from[at + 3]! * weight;
      }
      const at = n * lineStep + i * step;
      to[at] = r;
      to[at + 1] = g;
      to[at + 2] = b;
      to[at + 3] = a;
    }
  }
  return true;
}

function blurred(pixels: Float32Array, width: number, height: number, x: number, y: number): Float32Array {
  let current: Float32Array = pixels;
  const across = new Float32Array(pixels.length);
  if (blurLines(current, across, height, width, width * 4, 4, x)) current = across;
  const down = new Float32Array(pixels.length);
  if (blurLines(current, down, width, height, 4, width * 4, y)) current = down;
  return current;
}

/** Applies filters to premultiplied colours between 0 and 1. Returns a new picture. */
export function iuiFilterPixels(pixels: Float32Array, width: number, height: number, filters: readonly IuiPixelFilter[]): Float32Array {
  const box = filledArea(pixels, width, height, iuiFilterReach(filters) + 1);
  if (!box) return pixels.slice();
  if (box.width * box.height > width * height * 0.8) return runFilters(pixels, width, height, filters);
  // Most content is small, and blurring emptiness takes just as long.
  const part = new Float32Array(box.width * box.height * 4);
  const line = box.width * 4;
  const start = (row: number) => ((box.y + row) * width + box.x) * 4;
  for (let row = 0; row < box.height; row++) part.set(pixels.subarray(start(row), start(row) + line), row * line);
  const done = runFilters(part, box.width, box.height, filters);
  const result = new Float32Array(pixels.length);
  for (let row = 0; row < box.height; row++) result.set(done.subarray(row * line, (row + 1) * line), start(row));
  return result;
}

function filledArea(pixels: Float32Array, width: number, height: number, room: number): IuiBox | null {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3]! <= 0) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (right < 0) return null;
  const [x, y] = [Math.max(0, left - room), Math.max(0, top - room)];
  return { x, y, width: Math.min(width, right + room + 1) - x, height: Math.min(height, bottom + room + 1) - y };
}

function runFilters(pixels: Float32Array, width: number, height: number, filters: readonly IuiPixelFilter[]): Float32Array {
  let current: Float32Array = pixels.slice();
  for (const filter of filters) {
    if (filter.type === "blur") current = blurred(current, width, height, filter.x, filter.y);
    else if (filter.type === "color") {
      const m = filter.matrix;
      for (let i = 0; i < current.length; i += 4) {
        const a = current[i + 3]!;
        if (a <= 0) continue;
        const [r, g, b] = [current[i]! / a, current[i + 1]! / a, current[i + 2]! / a];
        for (let k = 0; k < 3; k++) current[i + k] = share(m[k * 5]! * r + m[k * 5 + 1]! * g + m[k * 5 + 2]! * b + m[k * 5 + 4]!) * a;
      }
    } else current = shadowed(current, width, height, filter);
  }
  return current;
}

function shadowed(pixels: Float32Array, width: number, height: number, { dx, dy, x, y, color }: IuiPixelFilter & { type: "shadow" }): Float32Array {
  const tint: IuiColor | null = iuiTryParseColor(color);
  if (!tint) throw new IuiError("parse-failed", `"${color}" is not a colour`);
  const soft = blurred(pixels, width, height, x, y);
  const result = new Float32Array(pixels.length);
  const [left, top] = [Math.floor(dx), Math.floor(dy)];
  const [fx, fy] = [dx - left, dy - top];
  const cover = (column: number, row: number) => (column < 0 || row < 0 || column >= width || row >= height ? 0 : soft[(row * width + column) * 4 + 3]!);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const i = (row * width + column) * 4;
      const [sx, sy] = [column - left, row - top];
      const alpha =
        tint.a *
        (cover(sx, sy) * (1 - fx) * (1 - fy) + cover(sx - 1, sy) * fx * (1 - fy) + cover(sx, sy - 1) * (1 - fx) * fy + cover(sx - 1, sy - 1) * fx * fy);
      const rest = 1 - pixels[i + 3]!;
      result[i] = pixels[i]! + tint.r * alpha * rest;
      result[i + 1] = pixels[i + 1]! + tint.g * alpha * rest;
      result[i + 2] = pixels[i + 2]! + tint.b * alpha * rest;
      result[i + 3] = pixels[i + 3]! + alpha * rest;
    }
  }
  return result;
}
