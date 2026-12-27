import { IuiError } from "../core/errors.ts";
import type { IuiBox } from "../core/matrix.ts";
import type { IuiPath } from "../vector/path.ts";
import {
  type IuiFillRule,
  type IuiGroupState,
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
}

export class IuiCanvasSurface implements IuiSurface {
  #ctx: IuiContext2D;
  #factory: IuiCanvasFactory;
  #stack: Frame[] = [];
  #spare: IuiContext2D[] = [];

  /** Draws into a context as it is, on top of its present transform. */
  constructor(context: IuiContext2D, factory: IuiCanvasFactory = iuiCreateContext) {
    this.#ctx = context;
    this.#factory = factory;
  }

  push(state: IuiGroupState): void {
    const parent = this.#ctx;
    const { opacity = 1, blend = "normal", clip, matrix } = state;
    const buffer = iuiNeedsLayer(state) ? this.#borrow() : null;
    this.#stack.push({ state, parent, buffer });
    const ctx = buffer ?? parent;
    ctx.save();
    if (buffer) {
      buffer.setTransform(parent.getTransform());
      this.#ctx = buffer;
    } else {
      ctx.globalAlpha *= Math.min(1, Math.max(0, opacity));
      if (blend !== "normal") ctx.globalCompositeOperation = blend === "add" ? "lighter" : blend;
    }
    if (matrix) ctx.transform(...(matrix as [number, number, number, number, number, number]));
    if (clip) {
      ctx.beginPath();
      clip.path.trace(ctx);
      ctx.clip(clip.rule ?? "nonzero");
    }
  }

  pop(): void {
    const frame = this.#stack.pop();
    if (!frame) throw new IuiError("invalid-state", "pop() without a matching push()");
    const { state, parent, buffer } = frame;
    if (!buffer) {
      parent.restore();
      return;
    }
    const { opacity = 1, blend = "normal", mask } = state;
    if (mask) {
      const cover = this.#borrow();
      if (cover) {
        cover.save();
        cover.setTransform(buffer.getTransform());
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
    parent.resetTransform();
    parent.globalAlpha *= Math.min(1, Math.max(0, opacity));
    if (blend !== "normal") parent.globalCompositeOperation = blend === "add" ? "lighter" : blend;
    parent.drawImage(buffer.canvas, 0, 0);
    parent.restore();
    this.#spare.push(buffer);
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

  image(source: IuiImageSource, { x, y, width, height }: IuiBox): void {
    if (typeof source === "string" || !(width > 0 && height > 0)) return;
    if (iuiIsBlank(source)) return;
    const picture = "data" in source && source.data instanceof Uint8ClampedArray ? this.#pixels(source as ImageData) : source;
    if (picture) this.#ctx.drawImage(picture as CanvasImageSource, x, y, width, height);
  }

  #pixels({ width, height, data }: { width: number; height: number; data: Uint8ClampedArray }): CanvasImageSource | null {
    const ctx = this.#factory(width, height);
    if (!ctx) return null;
    const target = ctx.createImageData(width, height);
    target.data.set(data);
    ctx.putImageData(target, 0, 0);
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

  #borrow(): IuiContext2D | null {
    const { width, height } = this.#ctx.canvas;
    const ctx = this.#spare.pop() ?? this.#factory(width, height);
    if (!ctx) return null;
    ctx.resetTransform();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, width, height);
    return ctx;
  }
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
