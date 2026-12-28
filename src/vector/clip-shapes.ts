import {
  IUI_IDENTITY,
  type IuiMatrix,
  type IuiPoint,
  iuiMatrixInvert,
  iuiMatrixMultiply,
} from "../core/matrix.ts";
import { iuiClamp } from "../core/math.ts";
import { type IuiGradientStop, type IuiPaint, type IuiStroke, type IuiSurface, iuiWithGroup } from "../scene2d/surface.ts";
import {
  type ClipContext,
  type Json,
  type Track,
  compileColor,
  compileNumber,
  compileNumbers,
  compileOutline,
  compilePosition,
  list,
  num,
  record,
} from "./clip-values.ts";
import { type IuiCurve, IuiPath, IuiPathBuilder, iuiCurvePoint, iuiCurveSlope, iuiLineCurve } from "./path.ts";
import { iuiCombinePaths, iuiOffsetPath } from "./combine.ts";
import { iuiRoundCorners } from "./shapes.ts";
import { iuiTrimPath } from "./stroke.ts";

export interface Placement {
  matrix: IuiMatrix;
  opacity: number;
}

const turn = (degrees: number): IuiMatrix => {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return [cos, sin, -sin, cos, 0, 0];
};

const chain = (...matrices: IuiMatrix[]): IuiMatrix => matrices.reduce(iuiMatrixMultiply);

export interface PlacementTrack {
  (frame: number): Placement;
  /** Placement repeated `steps` times, as used by copies of a shape. */
  steps(frame: number, steps: number): IuiMatrix;
}

export function compilePlacement(raw: Json, orient: boolean, context: ClipContext): PlacementTrack {
  const anchor = compilePosition(raw.a, context).at;
  const position = compilePosition(raw.p, context);
  const scale = compileNumbers(raw.s, [100, 100], context);
  const rotation = compileNumber(raw.r ?? raw.rz, 0, context);
  const opacity = compileNumber(raw.o, 100, context);
  const skew = compileNumber(raw.sk, 0, context);
  const skewAxis = compileNumber(raw.sa, 0, context);
  if (raw.rx !== undefined || raw.ry !== undefined || raw.or !== undefined) {
    context.warn("3d layers are shown flat");
  }
  const steps = (frame: number, count: number): IuiMatrix => {
    const [a, p] = [anchor(frame), position.at(frame)];
    const [sx, sy] = scale(frame) as [number, number];
    const grow = (value: number) => (count === 1 ? value / 100 : Math.sign(value) ** Math.round(count) * Math.abs(value / 100) ** count);
    const lean = skew(frame);
    const parts: IuiMatrix[] = [[1, 0, 0, 1, a.x * (count === 1 ? 0 : 1) + p.x * count, a.y * (count === 1 ? 0 : 1) + p.y * count]];
    parts.push(turn(rotation(frame) * count + (orient ? position.angle(frame) : 0)));
    if (lean !== 0) {
      const axis = skewAxis(frame);
      parts.push(turn(-axis), [1, 0, -Math.tan((lean * Math.PI) / 180), 1, 0, 0], turn(axis));
    }
    parts.push([grow(sx), 0, 0, grow(sy), 0, 0], [1, 0, 0, 1, -a.x, -a.y]);
    return chain(...parts);
  };
  const track = (frame: number): Placement => ({ matrix: steps(frame, 1), opacity: iuiClamp(opacity(frame) / 100, 0, 1) });
  return Object.assign(track, { steps });
}

/** An outline on its way through a group. Operators replace the path in place. */
interface Outline {
  path: IuiPath;
}
interface Placed {
  outline: Outline;
  matrix: IuiMatrix;
}
type Mark = (surface: IuiSurface) => void;

/** What the items of a group seen so far amount to. */
interface Content {
  outlines: Placed[];
  /** Topmost first. */
  marks: Mark[];
}

type Step = (content: Content, frame: number) => void;

const joined = (outlines: readonly Placed[]): IuiPath =>
  new IuiPath(outlines.flatMap(({ outline, matrix }) => (matrix === IUI_IDENTITY ? outline.path : outline.path.transform(matrix)).subpaths));

const distinct = ({ outlines }: Content): Outline[] => [...new Set(outlines.map((placed) => placed.outline))];

export function toCssColor([r = 0, g = 0, b = 0]: readonly number[], alpha: number): string {
  const byte = (value: number) => Math.round(iuiClamp(value, 0, 1) * 255);
  return `rgba(${byte(r)}, ${byte(g)}, ${byte(b)}, ${Math.round(iuiClamp(alpha, 0, 1) * 1e4) / 1e4})`;
}

/** Colour and alpha stops sit at different places, so both are worked out at every place of either. */
function readStops(data: readonly number[], colorCount: number, opacity: number): IuiGradientStop[] {
  const colors: number[][] = [];
  const alphas: number[][] = [];
  for (let i = 0; i < colorCount; i++) if (i * 4 + 3 < data.length) colors.push(data.slice(i * 4, i * 4 + 4) as number[]);
  for (let i = colorCount * 4; i + 1 < data.length; i += 2) alphas.push([data[i]!, data[i + 1]!]);
  if (colors.length === 0) return [];
  const sample = (stops: number[][], at: number): number[] => {
    const next = stops.findIndex((stop) => stop[0]! >= at);
    if (next === 0) return stops[0]!.slice(1);
    if (next < 0) return stops[stops.length - 1]!.slice(1);
    const [a, b] = [stops[next - 1]!, stops[next]!];
    const t = b[0] === a[0] ? 1 : (at - a[0]!) / (b[0]! - a[0]!);
    return a.slice(1).map((from, i) => from + (b[i + 1]! - from) * t);
  };
  const places = [...new Set([...colors, ...alphas].map((stop) => stop[0]!))].sort((a, b) => a - b);
  return places.map((at) => ({
    at,
    color: toCssColor(sample(colors, at), opacity * (alphas.length > 0 ? sample(alphas, at)[0]! : 1)),
  }));
}

function compilePaint(raw: Json, context: ClipContext): Track<IuiPaint | null> {
  const opacity = compileNumber(raw.o, 100, context);
  if (raw.ty === "fl" || raw.ty === "st") {
    const color = compileColor(raw.c, context);
    return (frame) => {
      const alpha = opacity(frame) / 100;
      return alpha > 0 ? toCssColor(color(frame), alpha) : null;
    };
  }
  const [start, end] = [compilePosition(raw.s, context).at, compilePosition(raw.e, context).at];
  const [highlight, highlightAngle] = [compileNumber(raw.h, 0, context), compileNumber(raw.a, 0, context)];
  const gradient = record(raw.g);
  const data = compileNumbers(gradient.k, [], context);
  return (frame) => {
    const alpha = opacity(frame) / 100;
    if (alpha <= 0) return null;
    const [from, to] = [start(frame), end(frame)];
    const stops = readStops(data(frame), num(gradient.p), alpha);
    if (raw.t !== 2) return { type: "linear", from, to, stops };
    const radius = Math.hypot(to.x - from.x, to.y - from.y);
    const reach = radius * iuiClamp(highlight(frame) / 100, -0.99, 0.99);
    const angle = Math.atan2(to.y - from.y, to.x - from.x) + (highlightAngle(frame) * Math.PI) / 180;
    const focus = { x: from.x + Math.cos(angle) * reach, y: from.y + Math.sin(angle) * reach };
    return { type: "radial", center: from, radius, focus, stops };
  };
}

function compileStroke(raw: Json, context: ClipContext): Track<Omit<IuiStroke, "paint"> | null> {
  const width = compileNumber(raw.w, 1, context);
  const pattern = list(raw.d).map((part) => ({ kind: record(part).n, size: compileNumber(record(part).v, 0, context) }));
  const cap = ({ 2: "round", 3: "square" } as const)[raw.lc as 2 | 3] ?? "butt";
  const join = ({ 2: "round", 3: "bevel" } as const)[raw.lj as 2 | 3] ?? "miter";
  const miterLimit = num(raw.ml, 4);
  return (frame) => {
    const size = width(frame);
    if (size <= 0) return null;
    const dash = pattern.filter((part) => part.kind !== "o").map((part) => Math.max(0, part.size(frame)));
    const dashOffset = pattern.find((part) => part.kind === "o")?.size(frame) ?? 0;
    return { width: size, cap, join, miterLimit, ...(dash.some((n) => n > 0) ? { dash, dashOffset } : {}) };
  };
}

/** Builds an outline from corners with handles, in the order the format prescribes, since trimming starts there. */
function fromCorners(corners: { at: IuiPoint; into: IuiPoint; out: IuiPoint }[], backwards: boolean): IuiPath {
  const first = corners[0]!.at;
  const builder = new IuiPathBuilder().moveTo(first.x, first.y);
  for (let i = 1; i <= corners.length; i++) {
    const [a, b] = [corners[i - 1]!, corners[i % corners.length]!];
    // Written as a real line, so that corners between straight sides can be rounded later.
    if (a.out.x === 0 && a.out.y === 0 && b.into.x === 0 && b.into.y === 0) builder.lineTo(b.at.x, b.at.y);
    else builder.bezierCurveTo(a.at.x + a.out.x, a.at.y + a.out.y, b.at.x + b.into.x, b.at.y + b.into.y, b.at.x, b.at.y);
  }
  const path = builder.closePath().build();
  return backwards ? path.reverse() : path;
}

const ROUND = 0.5522847498;
const NONE = { x: 0, y: 0 };

function compileGeometry(raw: Json, context: ClipContext): Track<IuiPath> | null {
  const backwards = raw.d === 3;
  const center = raw.ty === "sh" ? null : compilePosition(raw.p, context).at;
  switch (raw.ty) {
    case "sh":
      return compileOutline(raw.ks, raw.closed === true, context);
    case "el": {
      const size = compileNumbers(raw.s, [0, 0], context);
      return (frame) => {
        const { x, y } = center!(frame);
        const [rx, ry] = size(frame).map((n) => Math.abs(n) / 2) as [number, number];
        if (rx === 0 || ry === 0) return new IuiPath();
        const corner = (dx: number, dy: number) => {
          const handle = { x: -dy * rx * ROUND, y: dx * ry * ROUND };
          return { at: { x: x + dx * rx, y: y + dy * ry }, into: { x: -handle.x, y: -handle.y }, out: handle };
        };
        return fromCorners([corner(0, -1), corner(1, 0), corner(0, 1), corner(-1, 0)], backwards);
      };
    }
    case "rc": {
      const size = compileNumbers(raw.s, [0, 0], context);
      const rounding = compileNumber(raw.r, 0, context);
      return (frame) => {
        const { x, y } = center!(frame);
        const [w, h] = size(frame).map((n) => Math.abs(n) / 2) as [number, number];
        if (w === 0 || h === 0) return new IuiPath();
        const r = iuiClamp(rounding(frame), 0, Math.min(w, h));
        const corners = ([[1, -1], [1, 1], [-1, 1], [-1, -1]] as const).flatMap(([sx, sy]) => {
          const at = { x: x + sx * w, y: y + sy * h };
          if (r === 0) return [{ at, into: NONE, out: NONE }];
          // Clockwise, the right-hand corners are entered from above or from the right side's end.
          const along = sx * sy < 0 ? { x: 0, y: -sy } : { x: -sx, y: 0 };
          const before = sx * sy < 0 ? { x: -sx, y: 0 } : { x: 0, y: -sy };
          const bend = r * ROUND;
          return [
            { at: { x: at.x + before.x * r, y: at.y + before.y * r }, into: NONE, out: { x: -before.x * bend, y: -before.y * bend } },
            { at: { x: at.x + along.x * r, y: at.y + along.y * r }, into: { x: -along.x * bend, y: -along.y * bend }, out: NONE },
          ];
        });
        // With rounding the outline starts on the right side, just below the first corner.
        if (r > 0) corners.push(corners.shift()!);
        return fromCorners(corners, backwards);
      };
    }
    case "sr": {
      const track = (key: string, fallback = 0) => compileNumber(raw[key], fallback, context);
      const [points, spin, outer, outerRound, inner, innerRound] = [
        track("pt", 5),
        track("r"),
        track("or"),
        track("os"),
        track("ir"),
        track("is"),
      ];
      const isStar = raw.sy !== 2;
      return (frame) => {
        const { x, y } = center!(frame);
        const tips = Math.floor(points(frame));
        if (tips < 2) return new IuiPath();
        const count = isStar ? tips * 2 : tips;
        const corners = Array.from({ length: count }, (_, i) => {
          const isInner = isStar && i % 2 === 1;
          const radius = (isInner ? inner : outer)(frame);
          const round = (isInner ? innerRound : outerRound)(frame) / 100;
          const angle = ((spin(frame) - 90 + (i * 360) / count) * Math.PI) / 180;
          const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
          const reach = ((2 * Math.PI * radius) / (4 * count)) * round;
          return {
            at: { x: x + cos * radius, y: y + sin * radius },
            into: { x: sin * reach, y: -cos * reach },
            out: { x: -sin * reach, y: cos * reach },
          };
        });
        return fromCorners(corners, backwards);
      };
    }
    default:
      return null;
  }
}

/** Cuts all outlines as if they were one long line. */
function trimTogether(outlines: Outline[], start: number, end: number, offset: number): void {
  const total = outlines.reduce((sum, { path }) => sum + path.length, 0);
  if (total === 0) return;
  let [a, b] = [iuiClamp(Math.min(start, end), 0, 1), iuiClamp(Math.max(start, end), 0, 1)];
  if (b - a >= 1 - 1e-6) return;
  const shift = ((offset % 1) + 1) % 1;
  [a, b] = [(a + shift) * total, (b + shift) * total];
  let begin = 0;
  for (const outline of outlines) {
    const { path } = outline;
    const { length } = path;
    const parts = [0, total].flatMap((lap) => {
      const from = Math.max(0, a - lap - begin);
      const to = Math.min(length, b - lap - begin);
      if (to - from <= 1e-6 * total) return [];
      return (to - from >= length - 1e-6 ? path : iuiTrimPath(path, { start: from / length, end: to / length })).subpaths;
    });
    begin += length;
    outline.path = new IuiPath(parts);
  }
}

const reshape = (path: IuiPath, change: (curves: readonly IuiCurve[]) => IuiCurve[]): IuiPath =>
  new IuiPath(path.subpaths.map(({ curves, closed }) => ({ closed, curves: change(curves) })));

/** Pulls corners toward the middle and pushes the curves outward, or the other way round. */
function bloat(path: IuiPath, amount: number): IuiPath {
  return reshape(path, (curves) => {
    const middle = curves.reduce((sum, { p0 }) => ({ x: sum.x + p0.x / curves.length, y: sum.y + p0.y / curves.length }), NONE);
    const toward = (p: IuiPoint, t: number) => ({ x: p.x + (middle.x - p.x) * t, y: p.y + (middle.y - p.y) * t });
    return curves.map(({ p0, p1, p2, p3 }) => ({
      p0: toward(p0, amount),
      p1: toward(p1, -amount),
      p2: toward(p2, -amount),
      p3: toward(p3, amount),
    }));
  });
}

function zigzag(path: IuiPath, size: number, ridges: number, smooth: boolean): IuiPath {
  return new IuiPath(
    path.subpaths.map(({ curves, closed }) => {
      const points: { at: IuiPoint; along: IuiPoint }[] = [];
      let side = 1;
      const push = (curve: IuiCurve, t: number) => {
        const [spot, slope] = [iuiCurvePoint(curve, t), iuiCurveSlope(curve, iuiClamp(t, 1e-4, 1 - 1e-4))];
        const long = Math.hypot(slope.x, slope.y) || 1;
        const along = { x: slope.x / long, y: slope.y / long };
        points.push({ at: { x: spot.x - along.y * size * side, y: spot.y + along.x * size * side }, along });
        side = -side;
      };
      for (const curve of curves) for (let i = 0; i <= ridges; i++) push(curve, i / (ridges + 1));
      if (!closed) push(curves[curves.length - 1]!, 1);
      const count = points.length;
      const pieces = Array.from({ length: closed ? count : count - 1 }, (_, i): IuiCurve => {
        const [a, b] = [points[i]!, points[(i + 1) % count]!];
        const reach = smooth ? Math.hypot(b.at.x - a.at.x, b.at.y - a.at.y) / 3 : 0;
        if (reach === 0) return iuiLineCurve(a.at, b.at);
        return {
          p0: a.at,
          p1: { x: a.at.x + a.along.x * reach, y: a.at.y + a.along.y * reach },
          p2: { x: b.at.x - b.along.x * reach, y: b.at.y - b.along.y * reach },
          p3: b.at,
        };
      });
      return { closed, curves: pieces };
    }),
  );
}

/** More copies than this are certainly a mistake and would hang the page. */
const MAX_COPIES = 1000;

function compileItem(raw: Json, context: ClipContext): Step | null {
  if (raw.hd === true) return null;
  const geometry = compileGeometry(raw, context);
  if (geometry) {
    return (content, frame) => {
      const path = geometry(frame);
      if (!path.isEmpty) content.outlines.push({ outline: { path }, matrix: IUI_IDENTITY });
    };
  }
  switch (raw.ty) {
    case "gr":
      return compileGroup(list(raw.it), context);
    case "fl":
    case "gf": {
      const paint = compilePaint(raw, context);
      const rule = raw.r === 2 ? "evenodd" : "nonzero";
      return ({ outlines, marks }, frame) => {
        const [color, targets] = [paint(frame), [...outlines]];
        if (color) marks.push((surface) => surface.fill(joined(targets), color, rule));
      };
    }
    case "st":
    case "gs": {
      const [paint, stroke] = [compilePaint(raw, context), compileStroke(raw, context)];
      return ({ outlines, marks }, frame) => {
        const [color, style, targets] = [paint(frame), stroke(frame), [...outlines]];
        if (color && style) marks.push((surface) => surface.stroke(joined(targets), { ...style, paint: color }));
      };
    }
    case "tm": {
      const [start, end, offset] = [compileNumber(raw.s, 0, context), compileNumber(raw.e, 100, context), compileNumber(raw.o, 0, context)];
      return (content, frame) => {
        const range = { start: start(frame) / 100, end: end(frame) / 100, offset: offset(frame) / 360 };
        const outlines = distinct(content);
        if (raw.m === 2 && outlines.length > 1) trimTogether(outlines, range.start, range.end, range.offset);
        else for (const outline of outlines) outline.path = iuiTrimPath(outline.path, { ...range, each: true });
      };
    }
    case "rd": {
      const radius = compileNumber(raw.r, 0, context);
      return (content, frame) => {
        const size = Math.max(0, radius(frame));
        if (size > 0) for (const outline of distinct(content)) outline.path = iuiRoundCorners(outline.path, size);
      };
    }
    case "pb": {
      const amount = compileNumber(raw.a, 0, context);
      return (content, frame) => {
        for (const outline of distinct(content)) outline.path = bloat(outline.path, amount(frame) / 100);
      };
    }
    case "zz": {
      const [size, ridges, kind] = [compileNumber(raw.s, 0, context), compileNumber(raw.r, 0, context), compileNumber(raw.pt, 1, context)];
      return (content, frame) => {
        const count = iuiClamp(Math.round(ridges(frame)), 0, 500);
        for (const outline of distinct(content)) outline.path = zigzag(outline.path, size(frame), count, kind(frame) === 2);
      };
    }
    case "rp":
      return compileRepeater(raw, context);
    case "mm":
      return compileMerge(num(raw.mm, 1));
    case "op": {
      const [amount, limit] = [compileNumber(raw.a, 0, context), compileNumber(raw.ml, 4, context)];
      const join = raw.lj === 2 ? "round" : raw.lj === 3 ? "bevel" : "miter";
      return (content, frame) => {
        const by = amount(frame);
        if (by !== 0) for (const outline of distinct(content)) outline.path = iuiOffsetPath(outline.path, by, { join, miterLimit: limit(frame) });
      };
    }
    case "tr":
    case "no":
      return null;
    default:
      context.warn(`shape item "${String(raw.ty)}" is not supported and was skipped`);
      return null;
  }
}

/** Makes one outline of all the ones before it. */
function compileMerge(mode: number): Step | null {
  const kind = ({ 2: "union", 3: "subtract", 4: "intersect", 5: "exclude" } as const)[mode];
  if (!kind) return null;
  return (content) => {
    if (content.outlines.length === 0) return;
    // The lowest shape is the one from which the others are taken away.
    const paths = content.outlines.map(({ outline, matrix }) => outline.path.transform(matrix)).reverse();
    content.outlines = [{ outline: { path: iuiCombinePaths(kind, paths) }, matrix: IUI_IDENTITY }];
  };
}

function compileRepeater(raw: Json, context: ClipContext): Step {
  const [copies, offset] = [compileNumber(raw.c, 1, context), compileNumber(raw.o, 0, context)];
  const transform = record(raw.tr);
  const placement = compilePlacement({ ...transform, o: undefined }, false, context);
  const [fadeFrom, fadeTo] = [compileNumber(transform.so, 100, context), compileNumber(transform.eo, 100, context)];
  return (content, frame) => {
    const count = iuiClamp(Math.ceil(copies(frame) - 1e-6), 0, MAX_COPIES);
    const shift = offset(frame);
    const [from, to] = [fadeFrom(frame) / 100, fadeTo(frame) / 100];
    const { outlines, marks } = content;
    const all = Array.from({ length: count }, (_, i) => ({
      matrix: placement.steps(frame, i + shift),
      opacity: iuiClamp(from + (to - from) * (count > 1 ? i / (count - 1) : 0), 0, 1),
    }));
    content.outlines = all.flatMap(({ matrix }) =>
      outlines.map((placed) => ({ outline: placed.outline, matrix: iuiMatrixMultiply(matrix, placed.matrix) })),
    );
    if (marks.length === 0) return;
    const drawn = all.map((copy) => groupMark(copy, marks));
    content.marks = raw.m === 2 ? drawn.reverse() : drawn;
  };
}

function groupMark(placement: Placement, marks: readonly Mark[]): Mark {
  return (surface) => {
    if (placement.opacity <= 0 || !iuiMatrixInvert(placement.matrix)) return;
    iuiWithGroup(surface, { ...placement, isolate: marks.length > 1 }, () => paintMarks(marks, surface));
  };
}

/** The first mark in the list lies on top, so painting runs backwards. */
function paintMarks(marks: readonly Mark[], surface: IuiSurface): void {
  for (let i = marks.length - 1; i >= 0; i--) marks[i]!(surface);
}

function compileGroup(items: readonly unknown[], context: ClipContext): Step {
  const raws = items.map(record);
  const steps = raws.map((raw) => compileItem(raw, context)).filter((step) => step !== null);
  const own = raws.find((raw) => raw.ty === "tr");
  const placement = own ? compilePlacement(own, false, context) : null;
  return (outer, frame) => {
    const inner: Content = { outlines: [], marks: [] };
    for (const step of steps) step(inner, frame);
    const placed = placement?.(frame) ?? { matrix: IUI_IDENTITY, opacity: 1 };
    // Later items of the outer group still act on these outlines.
    outer.outlines.push(
      ...inner.outlines.map(({ outline, matrix }) => ({ outline, matrix: iuiMatrixMultiply(placed.matrix, matrix) })),
    );
    if (inner.marks.length > 0) outer.marks.push(groupMark(placed, inner.marks));
  };
}

/** Turns a shape list into a function that paints it at a given frame. */
export function compileShapes(items: readonly unknown[], context: ClipContext): (surface: IuiSurface, frame: number) => void {
  const root = compileGroup(items, context);
  return (surface, frame) => {
    const content: Content = { outlines: [], marks: [] };
    root(content, frame);
    paintMarks(content.marks, surface);
  };
}

/** Only the outlines, for letters that get their colour from the text. */
export function compileOutlines(items: readonly unknown[], context: ClipContext): Track<IuiPath> {
  const root = compileGroup(items, context);
  return (frame) => {
    const content: Content = { outlines: [], marks: [] };
    root(content, frame);
    return joined(content.outlines);
  };
}
