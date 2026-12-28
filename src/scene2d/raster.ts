import { type IuiColor, iuiTryParseColor } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import {
  IUI_IDENTITY,
  type IuiBox,
  type IuiMatrix,
  type IuiPoint,
  iuiMatrixApply,
  iuiMatrixInvert,
  iuiMatrixMultiply,
} from "../core/matrix.ts";
import type { IuiPath } from "../vector/path.ts";
import { iuiActiveFilters, iuiFilterPixels, iuiFiltersInPixels } from "./filter.ts";
import {
  type IuiBlend,
  type IuiFillRule,
  type IuiFont,
  type IuiGroupState,
  type IuiImagePiece,
  type IuiImageSource,
  type IuiPaint,
  type IuiStroke,
  type IuiSurface,
  type IuiTextRun,
  iuiCleanStops,
  iuiNeedsLayer,
  iuiSettlePaint,
} from "./surface.ts";

export interface IuiPixels {
  width: number;
  height: number;
  /** Red, green, blue, alpha per pixel; colour is not multiplied by alpha. */
  data: Uint8ClampedArray;
}

export interface IuiRasterOptions {
  background?: string;
  /** Pixels per unit. */
  scale?: number;
  /** Supplies letter outlines, since no fonts exist outside a browser. Baseline at y = 0. */
  glyphs?: (text: string, font: IuiFont) => IuiPath | null;
}

/** Vertical sub-lines per pixel row. Coverage along a row is exact. */
const SUBLINES = 5;
/** Largest gap in pixels between a curve and the straight pieces that stand in for it. */
const FLATNESS = 0.02;

interface Layer {
  color: Float32Array;
}

interface Frame {
  state: IuiGroupState;
  matrix: IuiMatrix;
  alpha: number;
  clip: Float32Array | null;
  layer: Layer;
  blend: IuiBlend;
  /** Clip that has to wait until the filters are done. */
  cut?: Float32Array | null;
}

/**
 * Draws with plain arithmetic, without a browser or native code. The same scene gives
 * the same bytes on every machine, which makes it suited to servers, tests and export.
 */
export class IuiRasterSurface implements IuiSurface {
  readonly width: number;
  readonly height: number;
  /** Kinds of content that had to be left out, such as text without outlines. */
  readonly skipped = new Set<string>();
  #glyphs: IuiRasterOptions["glyphs"];
  #layer: Layer;
  #matrix: IuiMatrix;
  #alpha = 1;
  #clip: Float32Array | null = null;
  #blend: IuiBlend = "normal";
  #stack: Frame[] = [];

  constructor(width: number, height: number, options: IuiRasterOptions = {}) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw new IuiError("invalid-argument", "a raster surface needs a whole width and height of at least one pixel");
    }
    this.width = width;
    this.height = height;
    this.#glyphs = options.glyphs;
    this.#layer = this.#newLayer();
    const scale = options.scale ?? 1;
    this.#matrix = scale === 1 ? IUI_IDENTITY : [scale, 0, 0, scale, 0, 0];
    if (options.background) {
      const [r, g, b, a] = premultiplied(readColor(options.background));
      const { color } = this.#layer;
      for (let i = 0; i < color.length; i += 4) {
        color[i] = r;
        color[i + 1] = g;
        color[i + 2] = b;
        color[i + 3] = a;
      }
    }
  }

  push(state: IuiGroupState): void {
    this.#stack.push({
      state,
      matrix: this.#matrix,
      alpha: this.#alpha,
      clip: this.#clip,
      layer: this.#layer,
      blend: this.#blend,
    });
    const { matrix, opacity = 1, blend = "normal", clip } = state;
    if (matrix) this.#matrix = iuiMatrixMultiply(this.#matrix, matrix);
    if (iuiNeedsLayer(state)) {
      this.#layer = this.#newLayer();
      this.#alpha = 1;
      this.#blend = "normal";
    } else {
      this.#alpha *= Math.min(1, Math.max(0, opacity));
      if (blend !== "normal") this.#blend = blend;
    }
    if (clip) {
      const cover = new Float32Array(this.width * this.height);
      const outer = this.#clip;
      this.#scan(clip.path.transform(this.#matrix).flatten(FLATNESS), clip.rule ?? "nonzero", (at, coverage) => {
        cover[at] = coverage * (outer ? outer[at]! : 1);
      });
      this.#clip = cover;
    }
    if (iuiActiveFilters(state.filters).length > 0) {
      // Filters see the whole content. What clips it is laid over the result.
      this.#stack[this.#stack.length - 1]!.cut = this.#clip;
      this.#clip = null;
    }
  }

  pop(): void {
    const frame = this.#stack.pop();
    if (!frame) throw new IuiError("invalid-state", "pop() without a matching push()");
    const { state } = frame;
    const content = this.#layer;
    if (content !== frame.layer) {
      const filters = iuiActiveFilters(state.filters);
      if (filters.length > 0) content.color = iuiFilterPixels(content.color, this.width, this.height, iuiFiltersInPixels(filters, this.#matrix));
      const { cut } = frame;
      if (cut) for (let i = 0; i < content.color.length; i++) content.color[i]! *= cut[i >> 2]!;
      if (state.mask) {
        const cover = this.#newLayer();
        this.#layer = cover;
        this.#alpha = 1;
        this.#blend = "normal";
        state.mask.draw(this);
        const { mode } = state.mask;
        for (let i = 0; i < cover.color.length; i += 4) {
          let share = cover.color[i + 3]!;
          if (mode.endsWith("luma")) {
            share = 0.2126 * cover.color[i]! + 0.7152 * cover.color[i + 1]! + 0.0722 * cover.color[i + 2]!;
          }
          if (mode.startsWith("inverse")) share = 1 - share;
          for (let k = 0; k < 4; k++) content.color[i + k]! *= share;
        }
      }
      const alpha = frame.alpha * Math.min(1, Math.max(0, state.opacity ?? 1));
      const blend = state.blend && state.blend !== "normal" ? state.blend : frame.blend;
      const { color } = content;
      for (let i = 0; i < color.length; i += 4) {
        if (color[i + 3]! <= 0) continue;
        compose(frame.layer.color, i, color[i]! * alpha, color[i + 1]! * alpha, color[i + 2]! * alpha, color[i + 3]! * alpha, blend);
      }
    }
    this.#layer = frame.layer;
    this.#matrix = frame.matrix;
    this.#alpha = frame.alpha;
    this.#clip = frame.clip;
    this.#blend = frame.blend;
  }

  fill(path: IuiPath, paint: IuiPaint, rule: IuiFillRule = "nonzero"): void {
    if (path.isEmpty) return;
    this.#paint(path.transform(this.#matrix).flatten(FLATNESS), paint, rule);
  }

  stroke(path: IuiPath, stroke: IuiStroke): void {
    if (path.isEmpty || !(stroke.width > 0)) return;
    const zoom = Math.sqrt(Math.abs(this.#matrix[0] * this.#matrix[3] - this.#matrix[1] * this.#matrix[2])) || 1;
    const outline = iuiStrokeOutline(path, stroke, FLATNESS / zoom);
    const place = (point: IuiPoint) => iuiMatrixApply(this.#matrix, point);
    const mirrored = this.#matrix[0] * this.#matrix[3] - this.#matrix[1] * this.#matrix[2] < 0;
    this.#paint(
      outline.map((ring) => (mirrored ? ring.map(place).reverse() : ring.map(place))),
      stroke.paint,
      "nonzero",
    );
  }

  text(run: IuiTextRun): void {
    if (run.text.trim() === "") return;
    const outline = this.#glyphs?.(run.text, run.font);
    if (!outline) {
      this.skipped.add("text");
      return;
    }
    if (run.letterSpacing) this.skipped.add("letter spacing");
    this.fill(outline.transform([1, 0, 0, 1, run.x, run.y]), run.paint);
  }

  image(source: IuiImageSource, box: IuiBox, piece?: IuiImagePiece): void {
    if (typeof source === "string" || !("data" in source) || !(source.data instanceof Uint8ClampedArray)) {
      this.skipped.add("image");
      return;
    }
    const { width, height, data } = source;
    if (!(width > 0 && height > 0 && box.width > 0 && box.height > 0)) return;
    const placed = piece ? iuiMatrixMultiply(this.#matrix, piece.matrix) : this.#matrix;
    const back = iuiMatrixInvert(iuiMatrixMultiply(placed, [box.width / width, 0, 0, box.height / height, box.x, box.y]));
    if (!back) return;
    const [right, bottom] = [box.x + box.width, box.y + box.height];
    const corners = ([[box.x, box.y], [right, box.y], [right, bottom], [box.x, bottom]] as const).map(([x, y]) => iuiMatrixApply(this.#matrix, { x, y }));
    const rings = piece ? piece.within.transform(this.#matrix).flatten(FLATNESS) : [corners];
    const texel = new Float32Array(4);
    this.#scan(rings, "nonzero", (at, coverage) => {
      const spot = iuiMatrixApply(back, { x: (at % this.width) + 0.5, y: Math.floor(at / this.width) + 0.5 });
      sample(data, width, height, spot.x - 0.5, spot.y - 0.5, texel);
      this.#put(at, coverage, texel[0]!, texel[1]!, texel[2]!, texel[3]!);
    });
  }

  /** The picture so far. */
  pixels(): IuiPixels {
    const { color } = this.#layer;
    const data = new Uint8ClampedArray(color.length);
    for (let i = 0; i < color.length; i += 4) {
      const a = Math.min(1, color[i + 3]!);
      if (a <= 0) continue;
      data[i] = Math.round((color[i]! / a) * 255);
      data[i + 1] = Math.round((color[i + 1]! / a) * 255);
      data[i + 2] = Math.round((color[i + 2]! / a) * 255);
      data[i + 3] = Math.round(a * 255);
    }
    return { width: this.width, height: this.height, data };
  }

  #newLayer(): Layer {
    return { color: new Float32Array(this.width * this.height * 4) };
  }

  #paint(rings: IuiPoint[][], given: IuiPaint, rule: IuiFillRule): void {
    const paint = iuiSettlePaint(given);
    if (typeof paint === "string") {
      const [r, g, b, a] = premultiplied(readColor(paint));
      if (a > 0) this.#scan(rings, rule, (at, coverage) => this.#put(at, coverage, r, g, b, a));
      return;
    }
    const back = iuiMatrixInvert(this.#matrix);
    if (!back) return;
    const ramp = gradientRamp(paint.stops);
    const share = gradientShare(paint);
    this.#scan(rings, rule, (at, coverage) => {
      const t = share(iuiMatrixApply(back, { x: (at % this.width) + 0.5, y: Math.floor(at / this.width) + 0.5 }));
      const i = Math.round(Math.min(1, Math.max(0, t)) * 1023) * 4;
      this.#put(at, coverage, ramp[i]!, ramp[i + 1]!, ramp[i + 2]!, ramp[i + 3]!);
    });
  }

  #put(at: number, coverage: number, r: number, g: number, b: number, a: number): void {
    const share = coverage * this.#alpha * (this.#clip ? this.#clip[at]! : 1);
    if (share > 0 && a > 0) compose(this.#layer.color, at * 4, r * share, g * share, b * share, a * share, this.#blend);
  }

  /** Reports every touched pixel with the share of it that lies inside the rings. */
  #scan(rings: readonly (readonly IuiPoint[])[], rule: IuiFillRule, visit: (at: number, coverage: number) => void): void {
    const { width, height } = this;
    const edges: { top: number; bottom: number; x: number; slope: number; wind: number }[] = [];
    let low = Infinity;
    let high = -Infinity;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!;
        const b = ring[(i + 1) % ring.length]!;
        if (a.y === b.y || !Number.isFinite(a.x + a.y + b.x + b.y)) continue;
        const [upper, lower, wind] = a.y < b.y ? [a, b, 1] : [b, a, -1];
        const slope = (lower.x - upper.x) / (lower.y - upper.y);
        edges.push({ top: upper.y, bottom: lower.y, x: upper.x - upper.y * slope, slope, wind });
        low = Math.min(low, upper.y);
        high = Math.max(high, lower.y);
      }
    }
    if (edges.length === 0) return;
    edges.sort((a, b) => a.top - b.top);
    const cover = new Float32Array(width + 1);
    let active: typeof edges = [];
    let next = 0;
    const first = Math.max(0, Math.floor(low));
    const last = Math.min(height, Math.ceil(high));
    for (let row = first; row < last; row++) {
      let left = width;
      let right = -1;
      for (let sub = 0; sub < SUBLINES; sub++) {
        const y = row + (sub + 0.5) / SUBLINES;
        while (next < edges.length && edges[next]!.top <= y) active.push(edges[next++]!);
        active = active.filter((edge) => edge.bottom > y);
        if (active.length < 2) continue;
        const hits = active.map((edge) => ({ x: edge.x + edge.slope * y, wind: edge.wind })).sort((a, b) => a.x - b.x);
        let winding = 0;
        for (let i = 0; i < hits.length - 1; i++) {
          winding += rule === "evenodd" ? 1 : hits[i]!.wind;
          if (rule === "evenodd" ? winding % 2 === 0 : winding === 0) continue;
          const x0 = Math.max(0, hits[i]!.x);
          const x1 = Math.min(width, hits[i + 1]!.x);
          if (x1 <= x0) continue;
          const p0 = Math.floor(x0);
          const p1 = Math.min(width - 1, Math.floor(x1));
          left = Math.min(left, p0);
          right = Math.max(right, p1);
          if (p0 === p1) cover[p0]! += x1 - x0;
          else {
            cover[p0]! += p0 + 1 - x0;
            for (let p = p0 + 1; p < p1; p++) cover[p]! += 1;
            cover[p1]! += x1 - p1;
          }
        }
      }
      for (let x = left; x <= right; x++) {
        const share = cover[x]! / SUBLINES;
        cover[x] = 0;
        if (share > 1e-4) visit(row * width + x, Math.min(1, share));
      }
    }
  }
}

function readColor(text: string): IuiColor {
  const color = iuiTryParseColor(text);
  if (!color) throw new IuiError("parse-failed", `"${text}" is not a colour the raster surface can read`);
  return color;
}

const premultiplied = ({ r, g, b, a }: IuiColor): [number, number, number, number] => [r * a, g * a, b * a, a];

function gradientRamp(stops: readonly { at: number; color: string }[]): Float32Array {
  const clean = iuiCleanStops(stops).map(({ at, color }) => {
    const { r, g, b, a } = readColor(color);
    return { at, color: [r, g, b, a] };
  });
  const ramp = new Float32Array(1024 * 4);
  let i = 0;
  for (let n = 0; n < 1024; n++) {
    const t = n / 1023;
    while (i < clean.length - 1 && clean[i + 1]!.at <= t) i++;
    const a = clean[i]!;
    const b = clean[Math.min(i + 1, clean.length - 1)]!;
    const mix = b.at === a.at ? 0 : Math.min(1, Math.max(0, (t - a.at) / (b.at - a.at)));
    // Mixed first and multiplied by alpha afterwards, the way browsers do it.
    const alpha = a.color[3]! + (b.color[3]! - a.color[3]!) * mix;
    for (let k = 0; k < 3; k++) ramp[n * 4 + k] = (a.color[k]! + (b.color[k]! - a.color[k]!) * mix) * alpha;
    ramp[n * 4 + 3] = alpha;
  }
  return ramp;
}

function gradientShare(paint: Exclude<IuiPaint, string>): (point: IuiPoint) => number {
  if (paint.type === "linear") {
    const [dx, dy] = [paint.to.x - paint.from.x, paint.to.y - paint.from.y];
    const square = dx * dx + dy * dy;
    return ({ x, y }) => ((x - paint.from.x) * dx + (y - paint.from.y) * dy) / square;
  }
  const { center, radius } = paint;
  const focus = paint.focus ?? center;
  const [fx, fy] = [focus.x - center.x, focus.y - center.y];
  const room = radius * radius - fx * fx - fy * fy;
  return ({ x, y }) => {
    const [px, py] = [x - focus.x, y - focus.y];
    const square = px * px + py * py;
    if (square === 0) return 0;
    // Distance from the focus to the rim in this direction.
    const along = px * fx + py * fy;
    return square / (Math.sqrt(along * along + square * room) - along);
  };
}

function sample(data: Uint8ClampedArray, width: number, height: number, x: number, y: number, out: Float32Array): void {
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - x0, y - y0];
  out.fill(0);
  for (const [dx, dy, weight] of [
    [0, 0, (1 - fx) * (1 - fy)],
    [1, 0, fx * (1 - fy)],
    [0, 1, (1 - fx) * fy],
    [1, 1, fx * fy],
  ] as const) {
    if (weight === 0) continue;
    const i = (Math.min(height - 1, Math.max(0, y0 + dy)) * width + Math.min(width - 1, Math.max(0, x0 + dx))) * 4;
    const alpha = data[i + 3]! / 255;
    for (let k = 0; k < 3; k++) out[k]! += (data[i + k]! / 255) * alpha * weight;
    out[3]! += alpha * weight;
  }
}

const BLENDS: Partial<Record<IuiBlend, (under: number, over: number) => number>> = {
  multiply: (u, o) => u * o,
  screen: (u, o) => u + o - u * o,
  overlay: (u, o) => (u <= 0.5 ? 2 * u * o : 1 - 2 * (1 - u) * (1 - o)),
  darken: Math.min,
  lighten: Math.max,
  "color-dodge": (u, o) => (u === 0 ? 0 : o >= 1 ? 1 : Math.min(1, u / (1 - o))),
  "color-burn": (u, o) => (u >= 1 ? 1 : o <= 0 ? 0 : 1 - Math.min(1, (1 - u) / o)),
  "hard-light": (u, o) => (o <= 0.5 ? 2 * u * o : 1 - 2 * (1 - u) * (1 - o)),
  "soft-light": (u, o) => {
    if (o <= 0.5) return u - (1 - 2 * o) * u * (1 - u);
    const lifted = u <= 0.25 ? ((16 * u - 12) * u + 4) * u : Math.sqrt(u);
    return u + (2 * o - 1) * (lifted - u);
  },
  difference: (u, o) => Math.abs(u - o),
  exclusion: (u, o) => u + o - 2 * u * o,
};

/** Lays a premultiplied colour over a premultiplied pixel. */
function compose(color: Float32Array, i: number, r: number, g: number, b: number, a: number, blend: IuiBlend): void {
  const under = color[i + 3]!;
  if (blend === "add") {
    color[i] = Math.min(1, color[i]! + r);
    color[i + 1] = Math.min(1, color[i + 1]! + g);
    color[i + 2] = Math.min(1, color[i + 2]! + b);
    color[i + 3] = Math.min(1, under + a);
    return;
  }
  const mix = under > 0 && a > 0 ? BLENDS[blend] : undefined;
  const rest = 1 - a;
  for (let k = 0; k < 3; k++) {
    const over = k === 0 ? r : k === 1 ? g : b;
    const below = color[i + k]!;
    color[i + k] = mix
      ? below * rest + over * (1 - under) + a * under * mix(Math.min(1, below / under), Math.min(1, over / a))
      : over + below * rest;
  }
  color[i + 3] = a + under * rest;
}

interface Line {
  points: IuiPoint[];
  closed: boolean;
  /** Direction, for dashes so short that they are a single point. */
  heading?: IuiPoint;
}

/** Cuts lines into dashes, carrying the pattern on through corners. */
function dashLines(lines: Line[], pattern: readonly number[], offset: number): Line[] {
  const dashes = pattern.map((length) => Math.max(0, length));
  if (dashes.length % 2 === 1) dashes.push(...dashes);
  const period = dashes.reduce((sum, length) => sum + length, 0);
  if (!(period > 0)) return lines;
  const result: Line[] = [];
  for (const { points, closed } of lines) {
    const begin = result.length;
    let left = ((offset % period) + period) % period;
    let slot = 0;
    // A dash without length still counts when the line begins on it, since its caps are drawn.
    while (left > dashes[slot]! || (left === dashes[slot]! && left > 0)) {
      left -= dashes[slot]!;
      slot = (slot + 1) % dashes.length;
    }
    let remaining = dashes[slot]! - left;
    const startsOn = slot % 2 === 0;
    const route = closed ? [...points, points[0]!] : points;
    let current: IuiPoint[] = slot % 2 === 0 ? [route[0]!] : [];
    for (let i = 1; i < route.length; i++) {
      let from = route[i - 1]!;
      const to = route[i]!;
      let size = Math.hypot(to.x - from.x, to.y - from.y);
      const heading = size > 0 ? { x: (to.x - from.x) / size, y: (to.y - from.y) / size } : { x: 1, y: 0 };
      while (size > remaining) {
        const share = remaining / size;
        from = { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
        size -= remaining;
        if (slot % 2 === 0) {
          current.push(from);
          result.push({ points: current, closed: false, heading });
          current = [];
        } else current = [from];
        slot = (slot + 1) % dashes.length;
        remaining = dashes[slot]!;
      }
      remaining -= size;
      if (slot % 2 === 0) current.push(to);
    }
    if (current.length <= 1) continue;
    const first = result[begin];
    // On a closed path the dash that runs into the start is the one that began there.
    if (!closed || !startsOn) result.push({ points: current, closed: false });
    else if (first) first.points = [...current, ...first.points.slice(1)];
    else result.push({ points, closed: true });
  }
  return result;
}

/** Rings that cover a stroked line when filled with the nonzero rule. All of them turn the same way. */
export function iuiStrokeOutline(path: IuiPath, stroke: IuiStroke, tolerance = FLATNESS): IuiPoint[][] {
  const half = stroke.width / 2;
  const { cap = "butt", join = "miter", miterLimit = 4 } = stroke;
  const rings: IuiPoint[][] = [];
  const add = (ring: IuiPoint[]) => {
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
      area += a.x * b.y - a.y * b.x;
    }
    if (area !== 0) rings.push(area > 0 ? ring : ring.reverse());
  };
  const facets = Math.max(8, Math.ceil(Math.PI / Math.acos(Math.max(0.5, 1 - tolerance / Math.max(half, tolerance)))));
  const disc = ({ x, y }: IuiPoint) =>
    add(
      Array.from({ length: facets }, (_, i) => {
        const angle = (2 * Math.PI * i) / facets;
        return { x: x + half * Math.cos(angle), y: y + half * Math.sin(angle) };
      }),
    );

  let lines = path.flatten(tolerance).map((points, i): Line => {
    const { closed } = path.subpaths[i]!;
    const clean = points.filter((p, k) => k === 0 || Math.hypot(p.x - points[k - 1]!.x, p.y - points[k - 1]!.y) > 1e-9);
    const first = clean[0]!;
    const last = clean[clean.length - 1]!;
    if (closed && clean.length > 1 && Math.hypot(first.x - last.x, first.y - last.y) <= 1e-9) clean.pop();
    return { points: clean, closed: closed && clean.length > 1 };
  });
  if (stroke.dash?.some((length) => length > 0)) lines = dashLines(lines, stroke.dash, stroke.dashOffset ?? 0);

  for (const { points: raw, closed, heading = { x: 1, y: 0 } } of lines) {
    const points = raw.filter((p, k) => k === 0 || Math.hypot(p.x - raw[k - 1]!.x, p.y - raw[k - 1]!.y) > 1e-9);
    if (points.length < 2) {
      const spot = points[0];
      if (spot && cap === "round") disc(spot);
      else if (spot && cap === "square") {
        const [dx, dy] = [heading.x * half, heading.y * half];
        add([
          { x: spot.x - dx + dy, y: spot.y - dy - dx },
          { x: spot.x + dx + dy, y: spot.y + dy - dx },
          { x: spot.x + dx - dy, y: spot.y + dy + dx },
          { x: spot.x - dx - dy, y: spot.y - dy + dx },
        ]);
      }
      continue;
    }
    const count = closed ? points.length : points.length - 1;
    const headings = Array.from({ length: count }, (_, i) => {
      const [a, b] = [points[i]!, points[(i + 1) % points.length]!];
      const size = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: (b.x - a.x) / size, y: (b.y - a.y) / size };
    });
    for (let i = 0; i < count; i++) {
      let [a, b] = [points[i]!, points[(i + 1) % points.length]!];
      const { x: dx, y: dy } = headings[i]!;
      if (cap === "square" && !closed) {
        if (i === 0) a = { x: a.x - dx * half, y: a.y - dy * half };
        if (i === count - 1) b = { x: b.x + dx * half, y: b.y + dy * half };
      }
      const [nx, ny] = [-dy * half, dx * half];
      add([
        { x: a.x + nx, y: a.y + ny },
        { x: b.x + nx, y: b.y + ny },
        { x: b.x - nx, y: b.y - ny },
        { x: a.x - nx, y: a.y - ny },
      ]);
    }
    if (cap === "round" && !closed) {
      disc(points[0]!);
      disc(points[points.length - 1]!);
    }
    for (let i = closed ? 0 : 1; i < count; i++) {
      const [into, out] = [headings[(i - 1 + count) % count]!, headings[i]!];
      const corner = points[i]!;
      const cross = into.x * out.y - into.y * out.x;
      const dot = into.x * out.x + into.y * out.y;
      if (Math.abs(cross) < 1e-6 && dot > 0) continue;
      if (join === "round") {
        disc(corner);
        continue;
      }
      const side = cross > 0 ? -1 : 1;
      const p = { x: corner.x - into.y * half * side, y: corner.y + into.x * half * side };
      const q = { x: corner.x - out.y * half * side, y: corner.y + out.x * half * side };
      // Reach of the spike relative to the half width.
      const spike = 1 / Math.sqrt(Math.max(1e-12, (1 + dot) / 2));
      if (join === "miter" && spike <= miterLimit) {
        const middle = { x: p.x + q.x - 2 * corner.x, y: p.y + q.y - 2 * corner.y };
        const size = Math.hypot(middle.x, middle.y);
        if (size > 1e-9) {
          const tip = { x: corner.x + (middle.x / size) * half * spike, y: corner.y + (middle.y / size) * half * spike };
          add([corner, p, tip, q]);
          continue;
        }
      }
      add([corner, p, q]);
    }
  }
  return rings;
}
