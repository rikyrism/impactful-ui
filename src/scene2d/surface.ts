import type { IuiBox, IuiMatrix, IuiPoint } from "../core/matrix.ts";
import type { IuiPath } from "../vector/path.ts";
import { type IuiFilter, iuiActiveFilters } from "./filter.ts";

export interface IuiGradientStop {
  /** Position from 0 to 1. */
  at: number;
  color: string;
}

export interface IuiLinearGradient {
  type: "linear";
  from: IuiPoint;
  to: IuiPoint;
  stops: readonly IuiGradientStop[];
}

export interface IuiRadialGradient {
  type: "radial";
  center: IuiPoint;
  radius: number;
  /** Brightest spot, the centre by default. */
  focus?: IuiPoint;
  stops: readonly IuiGradientStop[];
}

/** A CSS colour or a gradient in the coordinates of the shape. */
export type IuiPaint = string | IuiLinearGradient | IuiRadialGradient;

export type IuiFillRule = "nonzero" | "evenodd";

export const IUI_BLENDS = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "add",
] as const;
export type IuiBlend = (typeof IUI_BLENDS)[number];

export interface IuiStroke {
  paint: IuiPaint;
  width: number;
  cap?: "butt" | "round" | "square";
  join?: "miter" | "round" | "bevel";
  miterLimit?: number;
  dash?: readonly number[];
  dashOffset?: number;
}

export interface IuiFont {
  family: string;
  size: number;
  weight?: number;
  italic?: boolean;
}

/** One line of text, starting at its left end on the baseline. */
export interface IuiTextRun {
  text: string;
  x: number;
  y: number;
  width: number;
  font: IuiFont;
  paint: IuiPaint;
  letterSpacing?: number;
}

/** Raw pixels, or anything a canvas can draw. SVG output needs a string address. */
export type IuiImageSource =
  | { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray }
  | CanvasImageSource
  | string;

export interface IuiImagePiece {
  /** Placement of the box. */
  matrix: IuiMatrix;
  /** Outline in the coordinates around the box. */
  within: IuiPath;
}

export type IuiMaskMode = "alpha" | "inverse-alpha" | "luma" | "inverse-luma";

export interface IuiMask {
  mode: IuiMaskMode;
  draw(surface: IuiSurface): void;
}

/** Description of a node for screen readers and the keyboard. */
export interface IuiAccess {
  /** Whoever the description belongs to. */
  node: object;
  label: string;
  role: string;
  aria: Readonly<Record<string, string | number | boolean>>;
  focusable: boolean;
}

export interface IuiGroupState {
  matrix?: IuiMatrix;
  opacity?: number;
  blend?: IuiBlend;
  clip?: { path: IuiPath; rule?: IuiFillRule } | null;
  mask?: IuiMask | null;
  /** Effects on the finished picture of the group. Clip, mask and opacity follow after them. */
  filters?: readonly IuiFilter[];
  /** The group holds overlapping parts, so it must fade as one picture instead of part by part. */
  isolate?: boolean;
  /** Something inside is blended. A group that fades, clips or blends then keeps that blending to itself. */
  blends?: boolean;
  /** Outputs that can describe their content, such as SVG, write this down. */
  access?: IuiAccess | null;
}

/** What every output knows how to do. Shapes and players only ever talk to this. */
export interface IuiSurface {
  push(state: IuiGroupState): void;
  pop(): void;
  fill(path: IuiPath, paint: IuiPaint, rule?: IuiFillRule): void;
  stroke(path: IuiPath, stroke: IuiStroke): void;
  text(run: IuiTextRun): void;
  /** `piece` places the picture on its own and shows only what lies within an outline. */
  image(source: IuiImageSource, box: IuiBox, piece?: IuiImagePiece): void;
}

export function iuiCssFont({ family, size, weight = 400, italic = false }: IuiFont): string {
  return `${italic ? "italic " : ""}${weight} ${size}px ${family}`;
}

/** Stops sorted, limited to the range and never empty. */
export function iuiCleanStops(stops: readonly IuiGradientStop[]): IuiGradientStop[] {
  if (stops.length === 0) return [{ at: 0, color: "transparent" }];
  let floor = 0;
  return stops.map(({ at, color }) => {
    floor = Math.min(1, Math.max(floor, Number.isFinite(at) ? at : 0));
    return { at: floor, color };
  });
}

/** Pictures that failed to load, are still loading or have no size. Drawing one would throw. */
export function iuiIsBlank(source: IuiImageSource): boolean {
  if (typeof source === "string") return source === "";
  if ("naturalWidth" in source) return !source.complete || source.naturalWidth === 0;
  // The width of a video is only an attribute, and mostly zero.
  return !("videoWidth" in source) && "width" in source && (source.width === 0 || source.height === 0);
}

/** Whether a group needs a picture of its own before it is laid over the rest. */
export function iuiNeedsLayer({ opacity = 1, blend = "normal", clip, mask, isolate, blends, filters }: IuiGroupState): boolean {
  const changes = opacity < 1 || blend !== "normal";
  return mask != null || iuiActiveFilters(filters).length > 0 || (isolate === true && changes) || (blends === true && (changes || clip != null));
}

/**
 * Brings paints that outputs would understand differently into one form: a gradient without
 * extent becomes its last colour, and a focus outside its circle moves to just inside.
 */
export function iuiSettlePaint(paint: IuiPaint): IuiPaint {
  if (typeof paint === "string") return paint;
  const extent = paint.type === "linear" ? Math.hypot(paint.to.x - paint.from.x, paint.to.y - paint.from.y) : paint.radius;
  if (!(extent > 0)) return paint.stops[paint.stops.length - 1]?.color ?? "transparent";
  if (paint.type === "linear" || !paint.focus) return paint;
  const { center, focus, radius } = paint;
  const [dx, dy] = [focus.x - center.x, focus.y - center.y];
  const far = Math.hypot(dx, dy) / (radius * 0.99);
  return far <= 1 ? paint : { ...paint, focus: { x: center.x + dx / far, y: center.y + dy / far } };
}

/** Runs `body` inside a group and closes the group even if it throws. */
export function iuiWithGroup(surface: IuiSurface, state: IuiGroupState, body: () => void): void {
  surface.push(state);
  try {
    body();
  } finally {
    surface.pop();
  }
}
