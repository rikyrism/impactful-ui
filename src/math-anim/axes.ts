import { IuiError } from "../core/errors.ts";
import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { type IuiImpact, iuiDefineProps } from "../core/props.ts";
import { IuiGroup, type IuiNodeOptions } from "../scene2d/node.ts";
import { IuiShape, type IuiShapeOptions } from "../scene2d/shapes.ts";
import { type IuiSurface, iuiWithGroup } from "../scene2d/surface.ts";
import { type IuiTextMeasure, iuiMeasureText } from "../scene2d/text.ts";
import { type IuiPath, iuiLineCurve, IuiPath as Path } from "../vector/path.ts";
import { iuiFormatNumber, iuiFormatPower } from "./format.ts";
import { type IuiCurveOptions, type IuiPlane, iuiPlanePoint, iuiPlotFunction, iuiPlotImplicit, iuiPlotParametric } from "./plot.ts";
import { type IuiScale, iuiLinearScale, iuiLogScale, iuiNiceStep, iuiStepDecimals, iuiTicks } from "./scale.ts";

export interface IuiAxesOptions extends IuiNodeOptions {
  width?: number;
  height?: number;
  xFrom?: number;
  xTo?: number;
  yFrom?: number;
  yTo?: number;
  xLog?: boolean;
  yLog?: boolean;
  /** Distance between ticks. A readable one is chosen when left out. */
  xStep?: number | null;
  yStep?: number | null;
  color?: string;
  strokeWidth?: number;
  grid?: string | null;
  labels?: boolean;
  labelSize?: number;
  font?: string;
  formatX?: ((value: number) => string) | null;
  formatY?: ((value: number) => string) | null;
  measure?: IuiTextMeasure;
}

const segment = (x0: number, y0: number, x1: number, y1: number) => ({ closed: false, curves: [iuiLineCurve({ x: x0, y: y0 }, { x: x1, y: y1 })] });

/**
 * Coordinate system that can be zoomed and moved by animating its limits. Curves added
 * with `plot` and its siblings follow along.
 */
export class IuiAxes extends IuiGroup {
  declare width: number;
  declare height: number;
  declare xFrom: number;
  declare xTo: number;
  declare yFrom: number;
  declare yTo: number;
  declare xLog: boolean;
  declare yLog: boolean;
  declare xStep: number | null;
  declare yStep: number | null;
  declare color: string;
  declare strokeWidth: number;
  declare grid: string | null;
  declare labels: boolean;
  declare labelSize: number;
  declare font: string;
  declare formatX: ((value: number) => string) | null;
  declare formatY: ((value: number) => string) | null;
  declare measure: IuiTextMeasure;
  #plane: IuiPlane | null = null;

  constructor(options: IuiAxesOptions = {}) {
    super();
    this.assign(options);
  }

  get plane(): IuiPlane {
    if (this.#plane) return this.#plane;
    const { width, height, xFrom, xTo, yFrom, yTo } = this;
    const scale = (log: boolean) => (log ? iuiLogScale : iuiLinearScale);
    this.#plane = { x: scale(this.xLog)([xFrom, xTo], [0, width]), y: scale(this.yLog)([yFrom, yTo], [height, 0]) };
    return this.#plane;
  }

  /** Position of a point given in axis units. */
  place(x: number, y: number): IuiPoint {
    const point = iuiPlanePoint(this.plane, { x, y });
    if (!point) throw new IuiError("invalid-argument", `(${x}, ${y}) has no place on these axes`);
    return point;
  }

  /** Axis units at a local position. */
  read({ x, y }: IuiPoint): IuiPoint {
    return { x: this.plane.x.toDomain(x), y: this.plane.y.toDomain(y) };
  }

  /** Adds the graph of `y = f(x)`. */
  plot(f: (x: number) => number, options: IuiShapeOptions & IuiCurveOptions & { from?: number; to?: number } = {}): IuiAxesCurve {
    const { from, to, tolerance, samples, ...look } = options;
    const how = Object.fromEntries(Object.entries({ from, to, tolerance, samples }).filter(([, value]) => value !== undefined));
    return this.curve((plane) => iuiPlotFunction(plane, f, how), look);
  }

  plotParametric(f: (t: number) => IuiPoint, from: number, to: number, look: IuiShapeOptions = {}): IuiAxesCurve {
    return this.curve((plane) => iuiPlotParametric(plane, f, from, to), look);
  }

  plotImplicit(f: (x: number, y: number) => number, look: IuiShapeOptions = {}): IuiAxesCurve {
    return this.curve((plane) => iuiPlotImplicit(plane, f), look);
  }

  /** Adds any outline worked out from the axes. It is redone whenever they change. */
  curve(build: (plane: IuiPlane) => IuiPath, look: IuiShapeOptions = {}): IuiAxesCurve {
    const curve = new IuiAxesCurve(this, build, { stroke: this.color, strokeWidth: 2, join: "round", cap: "round", ...look });
    this.add(curve);
    return curve;
  }

  override changed(impact: IuiImpact = "shape"): void {
    if (impact === "shape") {
      this.#plane = null;
      for (const child of this.children) if (child instanceof IuiAxesCurve) child.changed("shape");
    }
    super.changed(impact);
  }

  override get layers(): number {
    return super.layers + 2;
  }

  override localBounds(): IuiBox {
    const pad = this.labels ? this.labelSize * 1.8 : this.strokeWidth;
    const own = { x: -pad * 1.6, y: -pad, width: this.width + pad * 3.2, height: this.height + pad * 2 };
    const box = super.localBounds();
    if (!box) return own;
    const [x, y] = [Math.min(own.x, box.x), Math.min(own.y, box.y)];
    return {
      x,
      y,
      width: Math.max(own.x + own.width, box.x + box.width) - x,
      height: Math.max(own.y + own.height, box.y + box.height) - y,
    };
  }

  #ticks(scale: IuiScale, step: number | null, log: boolean, size: number): { values: number[]; format: (value: number) => string } {
    if (log) return { values: scale.ticks(Math.max(2, size / 50)), format: (value) => iuiFormatPower(value) };
    const [from, to] = scale.domain;
    const chosen = step ?? iuiNiceStep(to - from, Math.max(2, size / 60));
    const decimals = iuiStepDecimals(chosen);
    return { values: iuiTicks(from, to, chosen), format: (value) => iuiFormatNumber(value, { decimals }) };
  }

  protected override paint(surface: IuiSurface): void {
    const { width, height, plane, color, strokeWidth, labelSize: size } = this;
    const x = this.#ticks(plane.x, this.xStep, this.xLog, width);
    const y = this.#ticks(plane.y, this.yStep, this.yLog, height);
    // Axes cross at zero, or at the edge closest to it.
    const across = (scale: IuiScale, log: boolean) => {
      const [low, high] = [Math.min(...scale.domain), Math.max(...scale.domain)];
      return scale.toRange(log ? low : Math.min(high, Math.max(low, 0)))!;
    };
    const [atX, atY] = [across(plane.x, this.xLog), across(plane.y, this.yLog)];
    if (this.grid) {
      const lines = [
        ...x.values.map((value) => plane.x.toRange(value)!).filter((at) => Math.abs(at - atX) > 0.5).map((at) => segment(at, 0, at, height)),
        ...y.values.map((value) => plane.y.toRange(value)!).filter((at) => Math.abs(at - atY) > 0.5).map((at) => segment(0, at, width, at)),
      ];
      surface.stroke(new Path(lines), { paint: this.grid, width: strokeWidth });
    }
    const tick = Math.max(3, strokeWidth * 3);
    const marks = [
      segment(0, atY, width, atY),
      segment(atX, 0, atX, height),
      ...x.values.map((value) => plane.x.toRange(value)!).map((at) => segment(at, atY - tick, at, atY + tick)),
      ...y.values.map((value) => plane.y.toRange(value)!).map((at) => segment(atX - tick, at, atX + tick, at)),
    ];
    surface.stroke(new Path(marks), { paint: color, width: strokeWidth });
    if (this.labels) {
      const font = { family: this.font, size };
      const write = (text: string, px: number, py: number, share: number) => {
        // The minus hangs outside, so that digits line up under their tick.
        const hang = share === 0.5 && text.startsWith("−") ? this.measure("−", font) / 2 : 0;
        const wide = this.measure(text, font);
        surface.text({ text, x: px - wide * share - hang, y: py, width: wide, font, paint: color });
      };
      const inside = (at: number, limit: number) => at > 0.5 && at < limit - 0.5;
      for (const value of x.values) {
        if (value === 0 && inside(atX, width) && inside(atY, height)) continue;
        write((this.formatX ?? x.format)(value), plane.x.toRange(value)!, atY + tick + size, 0.5);
      }
      for (const value of y.values) {
        if (value === 0 && inside(atX, width) && inside(atY, height)) continue;
        write((this.formatY ?? y.format)(value), atX - tick - size * 0.35, plane.y.toRange(value)! + size * 0.36, 1);
      }
    }
    super.paint(surface);
  }
}
iuiDefineProps(IuiAxes, "shape", {
  width: 320,
  height: 200,
  xFrom: 0,
  xTo: 10,
  yFrom: 0,
  yTo: 10,
  xLog: false,
  yLog: false,
});
iuiDefineProps(IuiAxes, "paint", {
  xStep: null,
  yStep: null,
  color: "#334155",
  strokeWidth: 1,
  grid: null,
  labels: true,
  labelSize: 12,
  font: "system-ui, sans-serif",
  formatX: null,
  formatY: null,
  measure: iuiMeasureText,
});

/** Outline that depends on a coordinate system and stays within its frame. */
export class IuiAxesCurve extends IuiShape {
  readonly axes: IuiAxes;
  #build: (plane: IuiPlane) => IuiPath;

  constructor(axes: IuiAxes, build: (plane: IuiPlane) => IuiPath, options: IuiShapeOptions = {}) {
    super();
    this.axes = axes;
    this.#build = build;
    this.assign(options);
  }

  protected build(): IuiPath {
    return this.#build(this.axes.plane);
  }

  protected override paint(surface: IuiSurface): void {
    const { width, height } = this.axes;
    const edge = this.strokeWidth;
    const frame = new Path([
      {
        closed: true,
        curves: [
          iuiLineCurve({ x: -edge, y: -edge }, { x: width + edge, y: -edge }),
          iuiLineCurve({ x: width + edge, y: -edge }, { x: width + edge, y: height + edge }),
          iuiLineCurve({ x: width + edge, y: height + edge }, { x: -edge, y: height + edge }),
        ],
      },
    ]);
    iuiWithGroup(surface, { clip: { path: frame } }, () => super.paint(surface));
  }
}
