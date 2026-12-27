import { type IuiVec3, iuiVec3Cross, iuiVec3Dot, iuiVec3Normalize } from "./vector3.ts";

/** Rotation without the jumps and locks that three angles have. */
export interface IuiQuat {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

export const IUI_QUAT_IDENTITY: IuiQuat = { x: 0, y: 0, z: 0, w: 1 };

/** Applies `inner` first and `outer` second. */
export function iuiQuatMultiply(outer: IuiQuat, inner: IuiQuat): IuiQuat {
  const [a, b] = [outer, inner];
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function iuiQuatNormalize(q: IuiQuat): IuiQuat {
  const length = Math.hypot(q.x, q.y, q.z, q.w);
  return length < 1e-12 ? IUI_QUAT_IDENTITY : { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length };
}

export function iuiQuatFromAxis(axis: IuiVec3, degrees: number): IuiQuat {
  const { x, y, z } = iuiVec3Normalize(axis);
  const half = (degrees * Math.PI) / 360;
  const sin = Math.sin(half);
  return { x: x * sin, y: y * sin, z: z * sin, w: Math.cos(half) };
}

/** Angles in degrees with the meaning of CSS `rotateX(x) rotateY(y) rotateZ(z)`. */
export function iuiQuatFromAngles(x: number, y: number, z: number): IuiQuat {
  return iuiQuatMultiply(
    iuiQuatMultiply(iuiQuatFromAxis({ x: 1, y: 0, z: 0 }, x), iuiQuatFromAxis({ x: 0, y: 1, z: 0 }, y)),
    iuiQuatFromAxis({ x: 0, y: 0, z: 1 }, z),
  );
}

/** Reverse of `iuiQuatFromAngles`. */
export function iuiQuatToAngles(q: IuiQuat): IuiVec3 {
  const { x, y, z, w } = iuiQuatNormalize(q);
  const degrees = 180 / Math.PI;
  const sinY = Math.min(1, Math.max(-1, 2 * (x * z + w * y)));
  if (Math.abs(sinY) > 0.999999) {
    // Looking straight along the turned axis, x and z do the same, so all goes to x.
    return { x: Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + z * z)) * degrees, y: Math.asin(sinY) * degrees, z: 0 };
  }
  return {
    x: Math.atan2(2 * (w * x - y * z), 1 - 2 * (x * x + y * y)) * degrees,
    y: Math.asin(sinY) * degrees,
    z: Math.atan2(2 * (w * z - x * y), 1 - 2 * (y * y + z * z)) * degrees,
  };
}

/** Shortest rotation that turns one direction into another. */
export function iuiQuatBetween(from: IuiVec3, to: IuiVec3): IuiQuat {
  const [a, b] = [iuiVec3Normalize(from), iuiVec3Normalize(to)];
  const dot = iuiVec3Dot(a, b);
  if (dot < -0.999999) {
    // Exactly opposite: any axis at a right angle will do.
    const side = Math.abs(a.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    return iuiQuatFromAxis(iuiVec3Cross(a, side), 180);
  }
  const { x, y, z } = iuiVec3Cross(a, b);
  return iuiQuatNormalize({ x, y, z, w: 1 + dot });
}

/** Turns evenly from one rotation to another along the short way. */
export function iuiQuatSlerp(a: IuiQuat, b: IuiQuat, t: number): IuiQuat {
  let dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const sign = dot < 0 ? -1 : 1;
  dot *= sign;
  let [p, q] = [1 - t, t];
  if (dot < 0.9995) {
    const angle = Math.acos(dot);
    [p, q] = [Math.sin((1 - t) * angle) / Math.sin(angle), Math.sin(t * angle) / Math.sin(angle)];
  }
  q *= sign;
  return iuiQuatNormalize({ x: a.x * p + b.x * q, y: a.y * p + b.y * q, z: a.z * p + b.z * q, w: a.w * p + b.w * q });
}
