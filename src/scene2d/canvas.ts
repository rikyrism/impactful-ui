import { IuiError } from "../core/errors.ts";
import { type IuiBox, iuiMatrixMultiply } from "../core/matrix.ts";
import type { IuiPath } from "../vector/path.ts";
import { type IuiPixelFilter, iuiActiveFilters, iuiFilterPixels, iuiFilterReach, iuiFiltersInPixels } from "./filter.ts";
import {
  type IuiFillRule,
  type IuiGroupState,
  type IuiImagePiece,
  type IuiImageSource,
  type IuiPaint,
  type IuiStroke,
  type IuiSurface,
  type IuiTextRun,
  iuiCleanStops,
  iuiCssFont,
  iuiIsBlank,
  iuiNeedsLayer,
  iuiSettlePaint,
} from "./surface.ts";

export type IuiContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Makes spare canvases for groups that need their own picture. */
export type IuiCanvasFactory = (width: number, height: number) => IuiContext2D | null;

export function iuiCreateContext(width: number, height: number): IuiContext2D | null {
  if (typeof OffscreenCanvas === "function") return new OffscreenCanvas(width, height).getContext("2d");
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d");
}

interface Frame {
  state: IuiGroupState;
  parent: IuiContext2D;
  buffer: IuiContext2D | null;
  filters: IuiPixelFilter[];
  /** Extra room around the buffer, for content that filters pull in from outside. */
  room: number;
}

/** Longest reach beyond the picture that filters are given, in pixels. */
const MOST_ROOM = 400;

export class IuiCanvasSurface implements IuiSurface {
  #ctx: IuiContext2D;
  #pictures: ((address: string) => CanvasImageSource | null) | undefined;
  #last: { source: object; picture: CanvasImageSource } | null = null;
  #factory: IuiCanvasFactory;
  #stack: Frame[] = [];
  #spare: IuiContext2D[] = [];

  /** Draws into a context as it is, on top of its present transform. */
  /** `pictures` supplies images that are given by address, or `null` while they load. */
  constructor(context: IuiContext2D, factory: IuiCanvasFactory = iuiCreateContext, pictures?: (address: string) => CanvasImageSource | null) {
    this.#ctx = context;
    this.#factory = factory;
    this.#pictures = pictures;
  }

  push(state: IuiGroupState): void {
    const parent = this.#ctx;
    const { opacity = 1, blend = "normal", clip, matrix } = state;
    let filters: IuiPixelFilter[] = [];
    const active = iuiActiveFilters(state.filters);
    if (active.length > 0) {
      const { a, b, c, d } = parent.getTransform();
      filters = iuiFiltersInPixels(active, matrix ? iuiMatrixMultiply([a, b, c, d, 0, 0], matrix) : [a, b, c, d, 0, 0]);
    }
    const room = Math.min(MOST_ROOM, iuiFilterReach(filters));
    const buffer = iuiNeedsLayer(state) ? this.#borrow(room) : null;
    this.#stack.push({ state, parent, buffer, filters, room });
    const ctx = buffer ?? parent;
    ctx.save();
    if (buffer) {
      const { a, b, c, d, e, f } = parent.getTransform();
      buffer.setTransform(a, b, c, d, e + room, f + room);
      this.#ctx = buffer;
    } else {
      ctx.globalAlpha *= Math.min(1, Math.max(0, opacity));
      if (blend !== "normal") ctx.globalCompositeOperation = blend === "add" ? "lighter" : blend;
    }
    if (matrix) ctx.transform(...(matrix as [number, number, number, number, number, number]));
    // Filters need the whole content, so its clip is laid over the result.
    if (clip && filters.length === 0) cutTo(ctx, clip);
  }

  pop(): void {
    const frame = this.#stack.pop();
    if (!frame) throw new IuiError("invalid-state", "pop() without a matching push()");
    const { state, parent, filters, room } = frame;
    let { buffer } = frame;
    if (!buffer) {
      parent.restore();
      return;
    }
    const { opacity = 1, blend = "normal", mask, clip } = state;
    const place = buffer.getTransform();
    if (filters.length > 0) {
      buffer.restore();
      buffer = this.#filtered(buffer, filters);
      buffer.save();
      buffer.setTransform(place);
    }
    if (mask) {
      this.#ctx = buffer;
      const cover = this.#borrow();
      if (cover) {
        cover.save();
        cover.setTransform(place);
        this.#ctx = cover;
        mask.draw(this);
        cover.restore();
        if (mask.mode.endsWith("luma")) lumaToAlpha(cover);
        buffer.save();
        buffer.resetTransform();
        buffer.globalCompositeOperation = mask.mode.startsWith("inverse") ? "destination-out" : "destination-in";
        buffer.drawImage(cover.canvas, 0, 0);
        buffer.restore();
        this.#spare.push(cover);
      }
    }
    buffer.restore();
    this.#ctx = parent;
    parent.save();
    if (clip && filters.length > 0) {
      if (state.matrix) parent.transform(...(state.matrix as [number, number, number, number, number, number]));
      cutTo(parent, clip);
    }
    parent.resetTransform();
    parent.globalAlpha *= Math.min(1, Math.max(0, opacity));
    if (blend !== "normal") parent.globalCompositeOperation = blend === "add" ? "lighter" : blend;
    parent.drawImage(buffer.canvas, -room, -room);
    parent.restore();
    this.#spare.push(buffer);
  }

  /** Runs the filters one after the other, each from one buffer into the next. */
  #filtered(content: IuiContext2D, filters: readonly IuiPixelFilter[]): IuiContext2D {
    let current = content;
    for (const filter of filters) {
      this.#ctx = current;
      const next = this.#borrow();
      if (!next) return current;
      next.save();
      if (filter.type === "shadow") {
        next.shadowColor = filter.color;
        next.shadowBlur = filter.x + filter.y;
        next.shadowOffsetX = filter.dx;
        next.shadowOffsetY = filter.dy;
        next.drawImage(current.canvas, 0, 0);
      } else if ("filter" in next && (filter.type === "color" ? filter.css !== undefined : Math.abs(filter.x - filter.y) < 0.02 * filter.x)) {
        next.filter = filter.type === "color" ? filter.css! : `blur(${filter.x}px)`;
        next.drawImage(current.canvas, 0, 0);
      } else filterByHand(current, next, filter);
      next.restore();
      this.#spare.push(current);
      current = next;
    }
    return current;
  }

  fill(path: IuiPath, paint: IuiPaint, rule: IuiFillRule = "nonzero"): void {
    if (path.isEmpty) return;
    const ctx = this.#ctx;
    ctx.fillStyle = this.#style(paint);
    ctx.beginPath();
    path.trace(ctx);
    ctx.fill(rule);
  }

  stroke(path: IuiPath, stroke: IuiStroke): void {
    // A canvas ignores a width of zero and would silently reuse the previous one.
    if (path.isEmpty || !(stroke.width > 0)) return;
    const ctx = this.#ctx;
    ctx.strokeStyle = this.#style(stroke.paint);
    ctx.lineWidth = stroke.width;
    ctx.lineCap = stroke.cap ?? "butt";
    ctx.lineJoin = stroke.join ?? "miter";
    ctx.miterLimit = stroke.miterLimit ?? 4;
    const dash = stroke.dash ?? [];
    ctx.setLineDash(dash.some((length) => length > 0) ? dash.map((length) => Math.max(0, length)) : []);
    ctx.lineDashOffset = stroke.dashOffset ?? 0;
    ctx.beginPath();
    path.trace(ctx);
    ctx.stroke();
  }

  text(run: IuiTextRun): void {
    if (run.text === "") return;
    const ctx = this.#ctx;
    ctx.font = iuiCssFont(run.font);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    if ("letterSpacing" in ctx) ctx.letterSpacing = `${run.letterSpacing ?? 0}px`;
    ctx.fillStyle = this.#style(run.paint);
    ctx.fillText(run.text, run.x, run.y);
  }

  image(given: IuiImageSource, { x, y, width, height }: IuiBox, piece?: IuiImagePiece): void {
    const source = typeof given === "string" ? this.#pictures?.(given) : given;
    if (!source || !(width > 0 && height > 0) || iuiIsBlank(source)) return;
    const picture = "data" in source && source.data instanceof Uint8ClampedArray ? this.#pixels(source as ImageData) : source;
    if (!picture) return;
    const ctx = this.#ctx;
    if (!piece) return void ctx.drawImage(picture as CanvasImageSource, x, y, width, height);
    ctx.save();
    cutTo(ctx, { path: piece.within });
    ctx.transform(...piece.matrix);
    ctx.drawImage(picture as CanvasImageSource, x, y, width, height);
    ctx.restore();
  }

  #pixels(source: { width: number; height: number; data: Uint8ClampedArray }): CanvasImageSource | null {
    // One picture may be drawn in hundreds of pieces.
    if (this.#last?.source === source) return this.#last.picture;
    const { width, height, data } = source;
    const ctx = this.#factory(width, height);
    if (!ctx) return null;
    const target = ctx.createImageData(width, height);
    target.data.set(data);
    ctx.putImageData(target, 0, 0);
    this.#last = { source, picture: ctx.canvas };
    return ctx.canvas;
  }

  #style(given: IuiPaint): string | CanvasGradient {
    const paint = iuiSettlePaint(given);
    if (typeof paint === "string") return paint;
    const gradient =
      paint.type === "linear"
        ? this.#ctx.createLinearGradient(paint.from.x, paint.from.y, paint.to.x, paint.to.y)
        : this.#ctx.createRadialGradient(
            paint.focus?.x ?? paint.center.x,
            paint.focus?.y ?? paint.center.y,
            0,
            paint.center.x,
            paint.center.y,
            paint.radius,
          );
    for (const { at, color } of iuiCleanStops(paint.stops)) gradient.addColorStop(at, color);
    return gradient;
  }

  /** Empty canvas of the present size, with `room` added on every side. */
  #borrow(room = 0): IuiContext2D | null {
    const width = this.#ctx.canvas.width + 2 * room;
    const height = this.#ctx.canvas.height + 2 * room;
    const known = this.#spare.findIndex(({ canvas }) => canvas.width === width && canvas.height === height);
    const ctx = known >= 0 ? this.#spare.splice(known, 1)[0]! : this.#factory(width, height);
    if (!ctx) return null;
    ctx.resetTransform();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, width, height);
    return ctx;
  }
}

function cutTo(ctx: IuiContext2D, clip: NonNullable<IuiGroupState["clip"]>): void {
  ctx.beginPath();
  clip.path.trace(ctx);
  ctx.clip(clip.rule ?? "nonzero");
}

/** Not every browser has filters on a canvas. */
function filterByHand(from: IuiContext2D, to: IuiContext2D, filter: IuiPixelFilter): void {
  const { width, height } = from.canvas;
  let image: ImageData;
  try {
    image = from.getImageData(0, 0, width, height);
  } catch {
    // Pictures from other sites cannot be read, so they are shown as they are.
    to.drawImage(from.canvas, 0, 0);
    return;
  }
  const { data } = image;
  const pixels = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]! / 255;
    for (let k = 0; k < 3; k++) pixels[i + k] = (data[i + k]! / 255) * alpha;
    pixels[i + 3] = alpha;
  }
  const done = iuiFilterPixels(pixels, width, height, [filter]);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = done[i + 3]!;
    for (let k = 0; k < 3; k++) data[i + k] = alpha > 0 ? (done[i + k]! / alpha) * 255 : 0;
    data[i + 3] = alpha * 255;
  }
  to.putImageData(image, 0, 0);
}

function lumaToAlpha(ctx: IuiContext2D): void {
  const { width, height } = ctx.canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    data[i + 3] = ((0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!) * data[i + 3]!) / 255;
  }
  ctx.putImageData(image, 0, 0);
}
