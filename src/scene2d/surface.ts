import type { IuiBox, IuiMatrix, IuiPoint } from "../core/matrix.ts";
import type { IuiPath } from "../vector/path.ts";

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

export type IuiMaskMode = "alpha" | "inverse-alpha" | "luma" | "inverse-luma";

export interface IuiMask {
  mode: IuiMaskMode;
  draw(surface: IuiSurface): void;
}

export interface IuiGroupState {
  matrix?: IuiMatrix;
  opacity?: number;
  blend?: IuiBlend;
  clip?: { path: IuiPath; rule?: IuiFillRule } | null;
  mask?: IuiMask | null;
  /** The group holds overlapping parts, so it must fade as one picture instead of part by part. */
  isolate?: boolean;
}

/** What every output knows how to do. Shapes and players only ever talk to this. */
export interface IuiSurface {
  push(state: IuiGroupState): void;
  pop(): void;
  fill(path: IuiPath, paint: IuiPaint, rule?: IuiFillRule): void;
  stroke(path: IuiPath, stroke: IuiStroke): void;
  text(run: IuiTextRun): void;
  image(source: IuiImageSource, box: IuiBox): void;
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

/** Runs `body` inside a group and closes the group even if it throws. */
export function iuiWithGroup(surface: IuiSurface, state: IuiGroupState, body: () => void): void {
  surface.push(state);
  try {
    body();
  } finally {
    surface.pop();
  }
}
