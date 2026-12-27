import type { IuiQuat } from "./quaternion.ts";
import { type IuiVec3, iuiVec3Cross, iuiVec3Dot, iuiVec3Normalize, iuiVec3Subtract } from "./vector3.ts";

/** Sixteen numbers, column after column, in the order of CSS `matrix3d()`. */
export type IuiMatrix4 = readonly number[];

export const IUI_IDENTITY4: IuiMatrix4 = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Applies `inner` first and `outer` second. */
export function iuiMatrix4Multiply(outer: IuiMatrix4, inner: IuiMatrix4): IuiMatrix4 {
  const result = new Array<number>(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += outer[k * 4 + row]! * inner[column * 4 + k]!;
      result[column * 4 + row] = sum;
    }
  }
  return result;
}

export function iuiMatrix4Compose(position: IuiVec3, { x, y, z, w }: IuiQuat, scale: IuiVec3): IuiMatrix4 {
  const [sx, sy, sz] = [scale.x, scale.y, scale.z];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    position.x, position.y, position.z, 1,
  ];
}

/** Applies a matrix without perspective. */
export function iuiMatrix4Apply(m: IuiMatrix4, { x, y, z }: IuiVec3): IuiVec3 {
  return {
    x: m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    y: m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    z: m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  };
}

/** `null` when the matrix squashes space flat. */
export function iuiMatrix4Invert(m: IuiMatrix4): IuiMatrix4 | null {
  // Gauss-Jordan with row exchange. Rows hold the matrix on the left and the identity on the right.
  const rows = Array.from({ length: 4 }, (_, row) =>
    Array.from({ length: 8 }, (_, column) => (column < 4 ? m[column * 4 + row]! : column - 4 === row ? 1 : 0)),
  );
  const size = Math.max(...m.map(Math.abs));
  for (let step = 0; step < 4; step++) {
    let pivot = step;
    for (let row = step + 1; row < 4; row++) if (Math.abs(rows[row]![step]!) > Math.abs(rows[pivot]![step]!)) pivot = row;
    const lead = rows[pivot]!;
    if (!(Math.abs(lead[step]!) > 1e-13 * size)) return null;
    [rows[pivot], rows[step]] = [rows[step]!, lead];
    const divisor = lead[step]!;
    for (let column = 0; column < 8; column++) lead[column] = lead[column]! / divisor;
    for (const row of rows) {
      if (row === lead) continue;
      const factor = row[step]!;
      if (factor !== 0) for (let column = 0; column < 8; column++) row[column] = row[column]! - factor * lead[column]!;
    }
  }
  return Array.from({ length: 16 }, (_, i) => rows[i % 4]![4 + (i >> 2)]!);
}

/** Placement of an object at `eye` whose front (+z) looks away from `target`, as a camera needs it. */
export function iuiMatrix4LookFrom(eye: IuiVec3, target: IuiVec3, down: IuiVec3 = { x: 0, y: 1, z: 0 }): IuiMatrix4 {
  const z = iuiVec3Normalize(iuiVec3Subtract(eye, target));
  // Looking along "down" leaves the sideways axis open, so another reference takes over.
  const reference = Math.abs(iuiVec3Dot(z, iuiVec3Normalize(down))) > 0.999999 ? { x: 0, y: 0, z: 1 } : down;
  const x = iuiVec3Normalize(iuiVec3Cross(reference, z), { x: 1, y: 0, z: 0 });
  const y = iuiVec3Cross(z, x);
  return [x.x, x.y, x.z, 0, y.x, y.y, y.z, 0, z.x, z.y, z.z, 0, eye.x, eye.y, eye.z, 1];
}

/** Text for a CSS transform. Tiny numbers become zero, since some engines reject exponents. */
export function iuiMatrix4ToCss(matrix: IuiMatrix4): string {
  return `matrix3d(${matrix.map((value) => (Math.abs(value) < 1e-7 ? 0 : Number(value.toFixed(6)))).join(", ")})`;
}
