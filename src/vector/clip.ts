import { iuiParseColor } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import { iuiClamp } from "../core/math.ts";
import { IUI_IDENTITY, type IuiMatrix, iuiMatrixMultiply } from "../core/matrix.ts";
import {
  type IuiBlend,
  type IuiFont,
  type IuiImageSource,
  type IuiMask,
  type IuiMaskMode,
  type IuiSurface,
  iuiWithGroup,
} from "../scene2d/surface.ts";
import { IUI_JOINED_LETTERS, type IuiTextMeasure, iuiGraphemes, iuiLayoutText, iuiMeasureText } from "../scene2d/text.ts";
import { type EffectState, compileEffects } from "./clip-effects.ts";
import { type ClipLetter, type ClipTextLook, compileLetters } from "./clip-letters.ts";
import { iuiOffsetPath } from "./combine.ts";
import { compileOutlines, compilePlacement, compileShapes, toCssColor } from "./clip-shapes.ts";
import {
  type ClipContext,
  type Json,
  type Track,
  compileNumber,
  compileOutline,
  isRecord,
  list,
  num,
  record,
  text,
} from "./clip-values.ts";
import { IuiPath } from "./path.ts";
import { iuiRectPath } from "./shapes.ts";

export interface IuiClipMarker {
  name: string;
  /** Start in ms. */
  time: number;
  duration: number;
}

export interface IuiClipImage {
  id: string;
  /** Address as written in the file, relative to it. */
  address: string;
  width: number;
  height: number;
}

export interface IuiClipOptions {
  /** Replacement values for the theme slots of the file: numbers, lists of numbers or CSS colours. */
  slots?: Record<string, number | readonly number[] | string>;
  /** Pictures by asset id. Pictures inside the file work without this. */
  images?: Record<string, IuiImageSource>;
  measure?: IuiTextMeasure;
}

/** Blend modes by the number the file format gives them. The ones missing here cannot be drawn. */
const MOST_NESTINGS = 2000;
const BLENDS = new Map<number, IuiBlend>(
  "normal multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion".split(" ").map((name, code) => [code, name as IuiBlend]),
).set(16, "add");
const MATTES: Record<number, IuiMaskMode> = { 1: "alpha", 2: "inverse-alpha", 3: "luma", 4: "inverse-luma" };

type Paint = (surface: IuiSurface, frame: number) => void;

interface Layer {
  id: number | null;
  parent: number | null;
  from: number;
  to: number;
  hidden: boolean;
  blend: IuiBlend;
  matte: { mode: IuiMaskMode; source: number | null } | null;
  isMatte: boolean;
  placement: ReturnType<typeof compilePlacement>;
  masks: { mode: string; inverted: boolean; path: Track<IuiPath>; opacity: Track<number> }[];
  effects: Track<EffectState> | null;
  /** `null` for layers that only move others. */
  paint: Paint | null;
}

/**
 * Animated drawing read from the JSON format that design tools export. Holds no playback
 * state: any moment can be drawn at any time, onto any surface.
 */
export class IuiVectorClip {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** Length in ms. */
  readonly duration: number;
  readonly markers: readonly IuiClipMarker[];
  /** What will look different from the design, in plain words. */
  readonly warnings: readonly string[];
  /** Pictures the file refers to but does not contain. */
  readonly images: readonly IuiClipImage[];
  #first: number;
  #last: number;
  #paint: Paint;

  constructor(source: unknown, options: IuiClipOptions = {}) {
    if (!isRecord(source) || !Array.isArray(source.layers)) throw new IuiError("parse-failed", "this is not an animation file: it has no layers");
    const [width, height, fps] = [num(source.w), num(source.h), num(source.fr)];
    const [first, last] = [num(source.ip), num(source.op)];
    if (!(width > 0 && height > 0 && fps > 0 && last > first)) {
      throw new IuiError("parse-failed", "the animation file needs a size, a frame rate and a length above zero");
    }
    this.width = width;
    this.height = height;
    this.fps = fps;
    this.duration = ((last - first) * 1000) / fps;
    this.#first = first;
    this.#last = last;
    this.markers = list(source.markers).map((raw) => {
      const marker = record(raw);
      return {
        name: markerName(text(marker.cm)),
        time: ((num(marker.tm) - first) * 1000) / fps,
        duration: (num(marker.dr) * 1000) / fps,
      };
    });
    const compiler = new Compiler(source, fps, options);
    this.#paint = compiler.composition(source.layers, []);
    this.warnings = [...compiler.warnings];
    this.images = compiler.missing;
  }

  marker(name: string): IuiClipMarker {
    const found = this.markers.find((marker) => marker.name === name);
    if (!found) throw new IuiError("invalid-argument", `the clip has no marker "${name}"`);
    return found;
  }

  /** Paints the picture at a time in ms. Times outside the clip show its first or last frame. */
  draw(surface: IuiSurface, time: number): void {
    // Layers end just before their last frame number, so the very end would otherwise be blank.
    const frame = Math.min(this.#first + Math.max(0, (time * this.fps) / 1000), this.#last - 1e-3);
    const clip = { path: iuiRectPath({ x: 0, y: 0, width: this.width, height: this.height }) };
    iuiWithGroup(surface, { clip }, () => this.#paint(surface, frame));
  }
}

function markerName(comment: string): string {
  const trimmed = comment.trim();
  if (trimmed.startsWith("{")) {
    try {
      const { name } = JSON.parse(trimmed) as { name?: unknown };
      if (typeof name === "string") return name;
    } catch {
      // Not data after all, so the text itself is the name.
    }
  }
  return /^name\s*:\s*(.+)$/m.exec(trimmed)?.[1]?.trim() ?? trimmed;
}

const olderThan = (version: string, limit: readonly number[]): boolean => {
  const parts = version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  if (version === "") return false;
  for (const [i, wanted] of limit.entries()) if ((parts[i] ?? 0) !== wanted) return (parts[i] ?? 0) < wanted;
  return false;
};

class Compiler implements ClipContext {
  readonly slots: Json = {};
  readonly byteColors: boolean;
  readonly warnings = new Set<string>();
  readonly missing: IuiClipImage[] = [];
  #assets = new Map<string, Json>();
  #fonts = new Map<string, Json>();
  #letters = new Map<string, { width: number; outline: Track<IuiPath> }>();
  #fps: number;
  #nestings = 0;
  #options: IuiClipOptions;

  constructor(source: Json, fps: number, options: IuiClipOptions) {
    this.#fps = fps;
    this.#options = options;
    this.byteColors = olderThan(text(source.v), [4, 1, 9]);
    for (const [name, slot] of Object.entries(record(source.slots))) this.slots[name] = record(slot).p;
    for (const [name, value] of Object.entries(options.slots ?? {})) this.slots[name] = this.#slotValue(value);
    for (const asset of list(source.assets).map(record)) this.#assets.set(String(asset.id), asset);
    for (const font of list(record(source.fonts).list).map(record)) this.#fonts.set(text(font.fName), font);
    for (const letter of list(source.chars).map(record)) {
      const shapes = list(record(letter.data).shapes);
      this.#letters.set(`${text(letter.fFamily)}|${text(letter.style)}|${text(letter.ch)}`, {
        width: num(letter.w),
        outline: compileOutlines(shapes, this),
      });
    }
  }

  warn(message: string): void {
    this.warnings.add(message);
  }

  #slotValue(value: number | readonly number[] | string): unknown {
    if (typeof value !== "string") return value;
    const { r, g, b } = iuiParseColor(value);
    return this.byteColors ? [r * 255, g * 255, b * 255] : [r, g, b];
  }

  /** `open` lists the compositions being built, so one that contains itself ends there. */
  composition(raws: readonly unknown[], open: readonly string[]): Paint {
    const layers = raws.map((raw) => this.#layer(record(raw), open));
    const byId = new Map(layers.filter((layer) => layer.id !== null).map((layer) => [layer.id, layer]));
    const matrixOf = (layer: Layer, frame: number): IuiMatrix => {
      let matrix = layer.placement(frame).matrix;
      const seen = new Set([layer]);
      for (let up = byId.get(layer.parent); up && !seen.has(up); up = byId.get(up.parent)) {
        seen.add(up);
        matrix = iuiMatrixMultiply(up.placement(frame).matrix, matrix);
      }
      return matrix;
    };
    const paintLayer = (index: number, surface: IuiSurface, frame: number, depth = 0): void => {
      const layer = layers[index]!;
      if (!layer.paint || frame < layer.from || frame >= layer.to) return;
      const effects = layer.effects?.(frame);
      const opacity = layer.placement(frame).opacity * (effects?.opacity ?? 1);
      if (opacity <= 0) return;
      const { matte, masks, paint } = layer;
      let mask: IuiMask | null = null;
      if (matte && depth < 8) {
        const source = matte.source === null ? index - 1 : layers.findIndex((other) => other.id === matte.source);
        if (source >= 0) mask = { mode: matte.mode, draw: (target) => paintLayer(source, target, frame, depth + 1) };
      }
      iuiWithGroup(surface, { opacity, blend: layer.blend, mask, isolate: true }, () => {
        const matrix = matrixOf(layer, frame);
        const filters = effects?.filters ?? [];
        const active = masks.filter(({ mode }) => mode !== "n");
        const [only] = active;
        if (active.length === 1 && only && only.mode === "a" && !only.inverted && only.opacity(frame) >= 100) {
          iuiWithGroup(surface, { matrix, filters, clip: { path: only.path(frame) } }, () => paint(surface, frame));
          return;
        }
        iuiWithGroup(surface, { matrix, filters, mask: active.length > 0 ? foldMasks(active, frame) : null }, () => paint(surface, frame));
      });
    };
    return (surface, frame) => {
      // The first layer in the file lies on top.
      for (let i = layers.length - 1; i >= 0; i--) {
        if (!layers[i]!.hidden && !layers[i]!.isMatte) paintLayer(i, surface, frame);
      }
    };
  }

  #layer(raw: Json, open: readonly string[]): Layer {
    const blend = BLENDS.get(num(raw.bm));
    if (!blend) this.warn("a blend mode of this file is not supported and shows as normal");
    if (raw.ddd === 1) this.warn("3d layers are shown flat");
    const matte = MATTES[num(raw.tt)];
    return {
      id: typeof raw.ind === "number" ? raw.ind : null,
      parent: typeof raw.parent === "number" ? raw.parent : null,
      from: num(raw.ip, -Infinity),
      to: num(raw.op, Infinity),
      hidden: raw.hd === true,
      blend: blend ?? "normal",
      matte: matte ? { mode: matte, source: typeof raw.tp === "number" ? raw.tp : null } : null,
      isMatte: num(raw.td) > 0,
      effects: compileEffects(list(raw.ef), this),
      placement: compilePlacement(record(raw.ks), num(raw.ao) === 1, this),
      masks: list(raw.masksProperties).map((entry) => {
        const mask = record(entry);
        return {
          mode: text(mask.mode, "a"),
          inverted: mask.inv === true,
          path: this.#grown(compileOutline(mask.pt, mask.cl !== false, this), compileNumber(mask.x, 0, this)),
          opacity: compileNumber(mask.o, 100, this),
        };
      }),
      paint: this.#content(raw, open),
    };
  }

  /** Outline of a mask that is moved outward or inward by a distance. */
  #grown(path: Track<IuiPath>, by: Track<number>): Track<IuiPath> {
    let last: { path: IuiPath; by: number; grown: IuiPath } | null = null;
    return (frame) => {
      const [now, distance] = [path(frame), by(frame)];
      if (distance === 0) return now;
      if (last?.path !== now || last.by !== distance) last = { path: now, by: distance, grown: iuiOffsetPath(now, distance, { join: "round" }) };
      return last.grown;
    };
  }

  #content(raw: Json, open: readonly string[]): Paint | null {
    switch (raw.ty) {
      case 0:
        return this.#nested(raw, open);
      case 1: {
        const path = iuiRectPath({ x: 0, y: 0, width: num(raw.sw), height: num(raw.sh) });
        const { r, g, b, a } = iuiParseColor(text(raw.sc, "#000"));
        const color = toCssColor([r, g, b], a);
        return (surface) => surface.fill(path, color);
      }
      case 2:
        return this.#image(raw);
      case 4: {
        const shapes = compileShapes(list(raw.shapes), this);
        return shapes;
      }
      case 5:
        return this.#text(record(raw.t), list(raw.masksProperties));
      case 3:
        return null;
      default:
        this.warn(`layers of kind ${String(raw.ty)} are not supported and stay invisible`);
        return null;
    }
  }

  #nested(raw: Json, open: readonly string[]): Paint | null {
    const id = String(raw.refId);
    const asset = this.#assets.get(id);
    if (!asset || !Array.isArray(asset.layers)) {
      this.warn(`composition "${id}" is missing from the file`);
      return null;
    }
    if (open.includes(id)) {
      this.warn(`composition "${id}" contains itself, which was cut off`);
      return null;
    }
    // A small file can use compositions within compositions to ask for millions of layers.
    if (++this.#nestings > MOST_NESTINGS) {
      this.warn(`compositions are used more than ${MOST_NESTINGS} times, the rest stays invisible`);
      return null;
    }
    const paint = this.composition(asset.layers, [...open, id]);
    const blends = asset.layers.some((layer) => num(record(layer).bm) !== 0);
    const ends = asset.layers.map((layer) => num(record(layer).op)).filter((end) => end > 0);
    const end = ends.reduce((latest, end) => Math.max(latest, end), 0) || Infinity;
    const [start, stretch] = [num(raw.st), num(raw.sr, 1) || 1];
    const remap = isRecord(raw.tm) ? compileNumber(raw.tm, 0, this) : null;
    const [width, height] = [num(raw.w, num(asset.w)), num(raw.h, num(asset.h))];
    const clip = width > 0 && height > 0 ? { path: iuiRectPath({ x: 0, y: 0, width, height }) } : null;
    return (surface, frame) => {
      const inner = remap ? Math.min(remap(frame) * this.#fps, end - 1e-3) : (frame - start) / stretch;
      iuiWithGroup(surface, { clip, blends }, () => paint(surface, inner));
    };
  }

  #image(raw: Json): Paint | null {
    const id = String(raw.refId);
    const asset = this.#assets.get(id);
    if (!asset) {
      this.warn(`picture "${id}" is missing from the file`);
      return null;
    }
    const box = { x: 0, y: 0, width: num(asset.w), height: num(asset.h) };
    const embedded = text(asset.p).startsWith("data:") ? text(asset.p) : null;
    const source = this.#options.images?.[id] ?? embedded;
    if (source === null) {
      const address = text(asset.u) + text(asset.p);
      if (!this.missing.some((image) => image.id === id)) this.missing.push({ id, address, width: box.width, height: box.height });
      return null;
    }
    return (surface) => surface.image(source, box);
  }

  #text(raw: Json, masks: readonly unknown[]): Paint | null {
    const line = record(raw.p);
    const track = isRecord(masks[num(line.m, -1)]) ? record(masks[num(line.m)]) : null;
    const route = track && {
      path: compileOutline(track.pt, track.cl !== false, this),
      first: compileNumber(line.f, 0, this),
      last: compileNumber(line.l, 0, this),
      reversed: compileNumber(line.r, 0, this),
      upright: compileNumber(line.p, 1, this),
      stretched: compileNumber(line.a, 0, this),
    };
    const paintLetters = route || list(raw.a).length > 0 ? compileLetters(raw, route, this) : null;
    const data = record(raw.d);
    const versions = Array.isArray(data.k)
      ? data.k.map((key) => ({ at: num(record(key).t), content: record(record(key).s) }))
      : [{ at: 0, content: isRecord(data.k) ? data.k : data }];
    const paints = versions.sort((a, b) => a.at - b.at).map(({ at, content }) => ({ at, paint: this.#textBlock(content, paintLetters) }));
    if (paints.length === 0) return null;
    return (surface, frame) => (paints.findLast(({ at }) => at <= frame) ?? paints[0]!).paint(surface, frame);
  }

  #textBlock(raw: Json, paintLetters: ReturnType<typeof compileLetters> | null): Paint {
    const size = Math.max(0, num(raw.s, 16));
    const entry = this.#fonts.get(text(raw.f)) ?? {};
    const style = text(entry.fStyle);
    const font: IuiFont = {
      family: text(entry.fFamily, text(raw.f, "sans-serif")),
      size,
      weight: num(Number(entry.fWeight), 0) || weightOf(style),
      italic: /italic|oblique/i.test(style),
    };
    let content = text(raw.t).replace(/\u0003/g, "\n");
    if (num(raw.ca) > 0) content = content.toUpperCase();
    const spacing = (num(raw.tr) * size) / 1000;
    const step = num(raw.lh, size * 1.2);
    const [boxWidth] = list(raw.sz);
    const [boxX, boxY] = list(raw.ps);
    const inBox = typeof boxWidth === "number";
    const letterOf = (letter: string) => this.#letters.get(`${text(entry.fFamily)}|${style}|${letter}`);
    const asOutlines = this.#letters.size > 0 && iuiGraphemes(content).every((letter) => letterOf(letter) || /\s/.test(letter));
    const measure: IuiTextMeasure = asOutlines
      ? (part) => iuiGraphemes(part).reduce((sum, letter) => sum + ((letterOf(letter)?.width ?? 0) * size) / 100, 0)
      : (this.#options.measure ?? iuiMeasureText);
    const color = (value: unknown) => toCssColor(list(value).map((channel) => num(channel) / (this.byteColors ? 255 : 1)), 1);
    const fill = Array.isArray(raw.fc) ? color(raw.fc) : null;
    const stroke = Array.isArray(raw.sc) && num(raw.sw) > 0 ? { paint: color(raw.sc), width: num(raw.sw) } : null;
    if (stroke && !asOutlines) this.warn("outlined text needs a file exported with letter shapes; only its fill is shown");
    const lines = iuiLayoutText(content, font, { letterSpacing: spacing, measure, ...(inBox ? { maxWidth: num(boxWidth) } : {}) });
    const share = [0, 1, 0.5, 0, 1, 0.5, 0][num(raw.j)] ?? 0;
    const place = lines.map(({ text: line, width }, i) => ({
      line,
      width,
      x: inBox ? num(boxX) + (num(boxWidth) - width) * share : -width * share,
      y: (inBox ? num(boxY) + size * 0.8 : 0) + i * step - num(raw.ls),
    }));
    if (paintLetters) {
      const strokeFirst = raw.of !== true;
      const letters: ClipLetter[] = [];
      let word = 0;
      place.forEach(({ line, x, y }, index) => {
        const parts = !asOutlines && IUI_JOINED_LETTERS.test(line) ? (line.match(/\s+|\S+/g) ?? []) : iuiGraphemes(line);
        let before = "";
        parts.forEach((part, i) => {
          const from = measure(before, font) + i * spacing;
          before += part;
          const isSpace = /^\s+$/.test(part);
          if (isSpace && letters.length > 0 && !letters[letters.length - 1]!.isSpace) word++;
          const shape = asOutlines ? letterOf(part)?.outline(0).transform([size / 100, 0, 0, size / 100, 0, 0]) : undefined;
          const width = measure(part, font);
          letters.push({
            x: x + from,
            y,
            width,
            isSpace,
            line: index,
            word,
            paint: (surface, fillColor, strokeStyle) => {
              if (!asOutlines) return void (fillColor && surface.text({ text: part, x: 0, y: 0, width, font, paint: fillColor }));
              if (!shape) return;
              const steps = [() => fillColor && surface.fill(shape, fillColor), () => strokeStyle && surface.stroke(shape, strokeStyle)];
              for (const step of strokeFirst ? steps.reverse() : steps) step();
            },
          });
        });
        if (letters.length > 0 && !letters[letters.length - 1]!.isSpace) word++;
      });
      const channels = (value: unknown) => list(value).map((channel) => num(channel) / (this.byteColors ? 255 : 1));
      const look: ClipTextLook = { size, share, fill: Array.isArray(raw.fc) ? channels(raw.fc) : null, stroke: Array.isArray(raw.sc) ? { color: channels(raw.sc), width: num(raw.sw) } : null };
      return (surface, frame) => paintLetters(surface, frame, letters, look);
    }
    if (!asOutlines) {
      return (surface) => {
        if (!fill) return;
        for (const { line, width, x, y } of place) surface.text({ text: line, x, y, width, font, paint: fill, letterSpacing: spacing });
      };
    }
    const outline = new IuiPath(
      place.flatMap(({ line, x, y }) => {
        let at = x;
        return iuiGraphemes(line).flatMap((letter) => {
          const shape = letterOf(letter);
          const placed = shape?.outline(0).transform([size / 100, 0, 0, size / 100, at, y]).subpaths ?? [];
          at += ((shape?.width ?? 0) * size) / 100 + spacing;
          return placed;
        });
      }),
    );
    return (surface) => {
      const parts = [() => fill && surface.fill(outline, fill), () => stroke && surface.stroke(outline, stroke)];
      for (const part of raw.of === true ? parts : parts.reverse()) part();
    };
  }
}

function weightOf(style: string): number {
  const names: [RegExp, number][] = [
    [/thin|hairline/i, 100],
    [/extra ?light|ultra ?light/i, 200],
    [/light/i, 300],
    [/medium/i, 500],
    [/semi ?bold|demi/i, 600],
    [/extra ?bold|ultra ?bold/i, 800],
    [/bold/i, 700],
    [/black|heavy/i, 900],
  ];
  return names.find(([pattern]) => pattern.test(style))?.[1] ?? 400;
}

const EVERYWHERE = iuiRectPath({ x: -1e4, y: -1e4, width: 2e4, height: 2e4 });

/** Combines masks in order. White shows and black hides, so cutting away is just painting black. */
function foldMasks(masks: Layer["masks"], frame: number): IuiMask {
  const paint = (surface: IuiSurface, count: number): void => {
    if (count === 0) {
      // Without anything added before, cutting and intersecting start from the whole layer.
      const whole = masks[0]!.mode === "s" || masks[0]!.mode === "i" || masks[0]!.mode === "d";
      surface.fill(EVERYWHERE, whole ? "#fff" : "#000");
      return;
    }
    const { mode, inverted, path, opacity } = masks[count - 1]!;
    const strength = iuiClamp(opacity(frame) / 100, 0, 1);
    const area = inverted ? EVERYWHERE.concat(path(frame)) : path(frame);
    const rule = inverted ? "evenodd" : "nonzero";
    if (mode === "i" || mode === "d") {
      const draw = (target: IuiSurface) => target.fill(area, toCssColor([1, 1, 1], strength), rule);
      iuiWithGroup(surface, { mask: { mode: "alpha", draw } }, () => paint(surface, count - 1));
      return;
    }
    paint(surface, count - 1);
    if (mode === "f") {
      iuiWithGroup(surface, { blend: "difference", isolate: true }, () => surface.fill(area, toCssColor([1, 1, 1], strength), rule));
    } else {
      const shade = mode === "s" ? 0 : 1;
      surface.fill(area, toCssColor([shade, shade, shade], strength), rule);
    }
  };
  return { mode: "luma", draw: (surface) => iuiWithGroup(surface, { matrix: IUI_IDENTITY }, () => paint(surface, masks.length)) };
}
