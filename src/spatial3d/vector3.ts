/** Right, down and toward the viewer, as in CSS. */
export interface IuiVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const iuiVec3 = (x = 0, y = 0, z = 0): IuiVec3 => ({ x, y, z });
export const iuiVec3Add = (a: IuiVec3, b: IuiVec3): IuiVec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const iuiVec3Subtract = (a: IuiVec3, b: IuiVec3): IuiVec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const iuiVec3Scale = (a: IuiVec3, by: number): IuiVec3 => ({ x: a.x * by, y: a.y * by, z: a.z * by });
export const iuiVec3Dot = (a: IuiVec3, b: IuiVec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const iuiVec3Cross = (a: IuiVec3, b: IuiVec3): IuiVec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const iuiVec3Length = (a: IuiVec3): number => Math.hypot(a.x, a.y, a.z);
export const iuiVec3Lerp = (a: IuiVec3, b: IuiVec3, t: number): IuiVec3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});

/** Same direction with length one. A vector without length gives `fallback`. */
export function iuiVec3Normalize(a: IuiVec3, fallback: IuiVec3 = { x: 0, y: 0, z: 1 }): IuiVec3 {
  const length = iuiVec3Length(a);
  return length < 1e-12 ? fallback : iuiVec3Scale(a, 1 / length);
}
