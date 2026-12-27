import { iuiToDegrees, iuiToRadians } from "./math.ts";

export interface IuiPoint {
  x: number;
  y: number;
}

export interface IuiBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Column order as in canvas and CSS `matrix()`: `[a, b, c, d, e, f]`. */
export type IuiMatrix = readonly [number, number, number, number, number, number];

export const IUI_IDENTITY: IuiMatrix = [1, 0, 0, 1, 0, 0];

/** Applies `inner` first and `outer` second. */
export function iuiMatrixMultiply(outer: IuiMatrix, inner: IuiMatrix): IuiMatrix {
  const [a, b, c, d, e, f] = outer;
  const [g, h, i, j, k, l] = inner;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

/** `null` when the matrix flattens the plane and cannot be undone. */
export function iuiMatrixInvert([a, b, c, d, e, f]: IuiMatrix): IuiMatrix | null {
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-14) return null;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function iuiMatrixApply([a, b, c, d, e, f]: IuiMatrix, { x, y }: IuiPoint): IuiPoint {
  return { x: a * x + c * y + e, y: b * x + d * y + f };
}

export interface IuiTransform {
  x: number;
  y: number;
  /** Degrees, clockwise on screen. */
  rotation: number;
  scaleX: number;
  scaleY: number;
  /** Degrees of horizontal slant. */
  skew: number;
  /** Point that rotation and scale leave in place, relative to the local origin. */
  originX: number;
  originY: number;
}

export function iuiMatrixCompose(transform: Partial<IuiTransform>): IuiMatrix {
  const { x = 0, y = 0, rotation = 0, scaleX = 1, scaleY = 1, skew = 0, originX = 0, originY = 0 } = transform;
  const turn = iuiToRadians(rotation);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const slant = Math.tan(iuiToRadians(skew));
  const a = cos * scaleX;
  const b = sin * scaleX;
  const c = (cos * slant - sin) * scaleY;
  const d = (sin * slant + cos) * scaleY;
  return [a, b, c, d, x + originX - a * originX - c * originY, y + originY - b * originX - d * originY];
}

/** Reads the parts back. A mirrored matrix comes out with a negative `scaleY`. */
export function iuiMatrixDecompose([a, b, c, d, e, f]: IuiMatrix): Omit<IuiTransform, "originX" | "originY"> {
  const scaleX = Math.hypot(a, b);
  if (scaleX < 1e-12) {
    const scaleY = Math.hypot(c, d);
    return { x: e, y: f, rotation: scaleY === 0 ? 0 : iuiToDegrees(Math.atan2(-c, d)), scaleX: 0, scaleY, skew: 0 };
  }
  const scaleY = (a * d - b * c) / scaleX;
  const along = (a * c + b * d) / scaleX;
  return {
    x: e,
    y: f,
    rotation: iuiToDegrees(Math.atan2(b, a)),
    scaleX,
    scaleY,
    skew: scaleY === 0 ? 0 : iuiToDegrees(Math.atan(along / scaleY)),
  };
}

/** Upright box around a transformed box. */
export function iuiMatrixApplyBox(matrix: IuiMatrix, box: IuiBox): IuiBox {
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  return iuiBoxAround([
    iuiMatrixApply(matrix, { x: box.x, y: box.y }),
    iuiMatrixApply(matrix, { x: right, y: box.y }),
    iuiMatrixApply(matrix, { x: right, y: bottom }),
    iuiMatrixApply(matrix, { x: box.x, y: bottom }),
  ])!;
}

export function iuiBoxAround(points: Iterable<IuiPoint>): IuiBox | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return left > right ? null : { x: left, y: top, width: right - left, height: bottom - top };
}

export function iuiBoxUnion(a: IuiBox | null, b: IuiBox | null): IuiBox | null {
  if (!a || !b) return a ?? b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** Boxes that only touch do not overlap. */
export function iuiBoxOverlaps(a: IuiBox, b: IuiBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
