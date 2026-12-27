import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { IuiPath, type IuiSubpath } from "../vector/path.ts";
import {
  type IuiCornerRadius,
  iuiArcPath,
  iuiEllipsePath,
  iuiPolygonPath,
  iuiRectPath,
  iuiRoundCorners,
  iuiSmoothPath,
  iuiStarPath,
} from "../vector/shapes.ts";
import { iuiTrimPath } from "../vector/stroke.ts";
import { type IuiImpact, iuiDefineProps } from "../core/props.ts";
import { IuiNode, type IuiNodeOptions } from "./node.ts";
import type { IuiFillRule, IuiImageSource, IuiPaint, IuiStroke, IuiSurface } from "./surface.ts";

export interface IuiShapeOptions extends IuiNodeOptions {
  fill?: IuiPaint | null;
  fillRule?: IuiFillRule;
  stroke?: IuiPaint | null;
  strokeWidth?: number;
  cap?: IuiStroke["cap"];
  join?: IuiStroke["join"];
  miterLimit?: number;
  dash?: readonly number[] | null;
  dashOffset?: number;
  /** Visible stretch of the outline, as shares of its length. */
  trimStart?: number;
  trimEnd?: number;
  trimOffset?: number;
  /** Extra reach around the outline that still counts as a hit. */
  hitSlop?: number;
}

/** Anything with an outline. Subclasses only describe the outline. */
export abstract class IuiShape extends IuiNode {
  declare fill: IuiPaint | null;
  declare fillRule: IuiFillRule;
  declare stroke: IuiPaint | null;
  declare strokeWidth: number;
  declare cap: NonNullable<IuiStroke["cap"]>;
  declare join: NonNullable<IuiStroke["join"]>;
  declare miterLimit: number;
  declare dash: readonly number[] | null;
  declare dashOffset: number;
  declare trimStart: number;
  declare trimEnd: number;
  declare trimOffset: number;
  declare hitSlop: number;
  #outline: IuiPath | null = null;

  protected abstract build(): IuiPath;

  /** The full outline, before trimming. */
  get outline(): IuiPath {
    return (this.#outline ??= this.build());
  }

  override changed(impact: IuiImpact = "shape"): void {
    if (impact === "shape") this.#outline = null;
    super.changed(impact);
  }

  get layers(): number {
    return (this.fill ? 1 : 0) + (this.#strokes ? 1 : 0);
  }

  get #strokes(): boolean {
    return this.stroke !== null && this.strokeWidth > 0;
  }

  protected visibleOutline(): IuiPath {
    const { trimStart, trimEnd, trimOffset } = this;
    if (trimStart === 0 && trimEnd === 1) return this.outline;
    return iuiTrimPath(this.outline, { start: trimStart, end: trimEnd, offset: trimOffset });
  }

  localBounds(): IuiBox | null {
    const outline = this.visibleOutline();
    const box = outline.bounds();
    if (!box || !this.#strokes) return box;
    const half = this.strokeWidth / 2;
    const cornered = this.join === "miter" && outline.subpaths.some(hasCorner);
    const reach = half * Math.max(cornered ? this.miterLimit : 1, this.cap === "square" ? Math.SQRT2 : 1);
    return { x: box.x - reach, y: box.y - reach, width: box.width + 2 * reach, height: box.height + 2 * reach };
  }

  hits(point: IuiPoint): boolean {
    const outline = this.visibleOutline();
    if (this.fill && outline.contains(point, this.fillRule)) return true;
    const reach = (this.#strokes ? this.strokeWidth / 2 : 0) + this.hitSlop;
    if (reach <= 0) return false;
    return (outline.nearest(point)?.distance ?? Infinity) <= reach;
  }

  protected paint(surface: IuiSurface): void {
    const outline = this.visibleOutline();
    if (this.fill) surface.fill(outline, this.fill, this.fillRule);
    if (!this.stroke) return;
    const { strokeWidth: width, cap, join, miterLimit, dash, dashOffset } = this;
    surface.stroke(outline, { paint: this.stroke, width, cap, join, miterLimit, ...(dash ? { dash, dashOffset } : {}) });
  }
}

/** Direction in which a curve ends, or in which it begins when it is read backwards. */
function heading(...points: readonly IuiPoint[]): IuiPoint | null {
  const [tip, ...rest] = points;
  const from = rest.find((point) => Math.hypot(tip!.x - point.x, tip!.y - point.y) > 1e-9);
  if (!from) return null;
  const size = Math.hypot(tip!.x - from.x, tip!.y - from.y);
  return { x: (tip!.x - from.x) / size, y: (tip!.y - from.y) / size };
}

/** Whether two neighbouring curves meet at an angle, where a sharp join sticks out. */
function hasCorner({ curves, closed }: IuiSubpath): boolean {
  return curves.some((curve, i) => {
    const next = curves[i + 1] ?? (closed ? curves[0] : undefined);
    if (!next || next === curve) return false;
    const [into, back] = [heading(curve.p3, curve.p2, curve.p1, curve.p0), heading(next.p0, next.p1, next.p2, next.p3)];
    return into !== null && back !== null && Math.hypot(into.x + back.x, into.y + back.y) > 0.01;
  });
}

iuiDefineProps(IuiShape, "paint", {
  fill: null,
  fillRule: "nonzero",
  stroke: null,
  strokeWidth: 1,
  cap: "butt",
  join: "miter",
  miterLimit: 4,
  dash: null,
  dashOffset: 0,
  trimStart: 0,
  trimEnd: 1,
  trimOffset: 0,
  hitSlop: 0,
});

export class IuiRect extends IuiShape {
  declare width: number;
  declare height: number;
  declare radius: IuiCornerRadius;

  constructor(options: IuiShapeOptions & { width?: number; height?: number; radius?: IuiCornerRadius } = {}) {
    super();
    this.assign(options);
  }

  protected build(): IuiPath {
    const { width, height, radius } = this;
    return iuiRectPath({ x: Math.min(0, width), y: Math.min(0, height), width: Math.abs(width), height: Math.abs(height) }, radius);
  }
}
iuiDefineProps(IuiRect, "shape", { width: 0, height: 0 });
iuiDefineProps(IuiRect, "shape", { radius: undefined as unknown as IuiCornerRadius });

/** Circle or ellipse around its position. Setting `radius` makes it round. */
export class IuiEllipse extends IuiShape {
  declare radiusX: number;
  declare radiusY: number;

  constructor(options: IuiShapeOptions & { radius?: number; radiusX?: number; radiusY?: number } = {}) {
    super();
    this.assign(options);
  }

  get radius(): number {
    return this.radiusX;
  }

  set radius(value: number) {
    this.radiusX = value;
    this.radiusY = value;
  }

  protected build(): IuiPath {
    const { radiusX, radiusY } = this;
    return radiusX === 0 || radiusY === 0 ? new IuiPath() : iuiEllipsePath(0, 0, Math.abs(radiusX), Math.abs(radiusY));
  }
}
iuiDefineProps(IuiEllipse, "shape", { radiusX: 0, radiusY: 0 });

/** Open arc, pie slice when `closed`, or ring segment when it has an `innerRadius`. Angles in degrees, 0 pointing right. */
export class IuiArc extends IuiShape {
  declare radius: number;
  declare innerRadius: number;
  declare from: number;
  declare to: number;
  declare closed: boolean;

  constructor(
    options: IuiShapeOptions & { radius?: number; innerRadius?: number; from?: number; to?: number; closed?: boolean } = {},
  ) {
    super();
    this.assign(options);
  }

  protected build(): IuiPath {
    const { radius, innerRadius, from, to, closed } = this;
    if (radius <= 0 || from === to) return new IuiPath();
    return iuiArcPath(0, 0, radius, from, to, { closed: closed || innerRadius > 0, innerRadius: Math.min(Math.max(0, innerRadius), radius) });
  }
}
iuiDefineProps(IuiArc, "shape", { radius: 0, innerRadius: 0, from: 0, to: 360, closed: false });

/** Star, or a regular polygon when `innerRadius` is left out. */
export class IuiStar extends IuiShape {
  declare points: number;
  declare radius: number;
  declare innerRadius: number | null;
  declare cornerRadius: number;

  constructor(
    options: IuiShapeOptions & { points?: number; radius?: number; innerRadius?: number | null; cornerRadius?: number } = {},
  ) {
    super();
    this.assign(options);
  }

  protected build(): IuiPath {
    const { points, radius, innerRadius, cornerRadius } = this;
    return iuiRoundCorners(iuiStarPath(0, 0, radius, innerRadius ?? radius, Math.max(3, points)), cornerRadius);
  }
}
iuiDefineProps(IuiStar, "shape", { points: 5, radius: 0, cornerRadius: 0 });
iuiDefineProps(IuiStar, "shape", { innerRadius: null });

/** Line through points, straight or smooth. */
export class IuiLine extends IuiShape {
  declare points: readonly IuiPoint[];
  declare smooth: boolean;
  declare closed: boolean;
  declare cornerRadius: number;

  constructor(
    options: IuiShapeOptions & { points?: readonly IuiPoint[]; smooth?: boolean; closed?: boolean; cornerRadius?: number } = {},
  ) {
    super();
    this.assign(options);
  }

  protected build(): IuiPath {
    const { points, smooth, closed, cornerRadius } = this;
    if (smooth) return iuiSmoothPath(points, { closed });
    return iuiPolygonPath(points, { closed, radius: Math.max(0, cornerRadius) });
  }
}
iuiDefineProps(IuiLine, "shape", { points: Object.freeze([]) as readonly IuiPoint[], smooth: false, closed: false, cornerRadius: 0 });

/** Any outline, given as a path or as SVG path data. */
export class IuiPathShape extends IuiShape {
  declare path: IuiPath | string;

  constructor(options: IuiShapeOptions & { path?: IuiPath | string } = {}) {
    super();
    this.assign(options);
  }

  protected build(): IuiPath {
    return typeof this.path === "string" ? IuiPath.parse(this.path) : this.path;
  }
}
iuiDefineProps(IuiPathShape, "shape", { path: "" });

export class IuiImage extends IuiNode {
  declare source: IuiImageSource | null;
  declare width: number;
  declare height: number;

  constructor(options: IuiNodeOptions & { source?: IuiImageSource | null; width?: number; height?: number } = {}) {
    super();
    this.assign(options);
  }

  get layers(): number {
    return this.source ? 1 : 0;
  }

  localBounds(): IuiBox {
    return { x: 0, y: 0, width: this.width, height: this.height };
  }

  hits({ x, y }: IuiPoint): boolean {
    return x >= 0 && y >= 0 && x <= this.width && y <= this.height;
  }

  protected paint(surface: IuiSurface): void {
    if (this.source) surface.image(this.source, this.localBounds());
  }
}
iuiDefineProps(IuiImage, "shape", { source: null, width: 0, height: 0 });
