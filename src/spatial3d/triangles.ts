import type { IuiGeometry } from "./geometry.ts";
import { type IuiVec3, iuiVec3Cross, iuiVec3Normalize, iuiVec3Subtract } from "./vector3.ts";

/** Works for any flat polygon, even if some corners lie on one line. */
export function faceNormal(corners: readonly IuiVec3[], sign: number): IuiVec3 {
  let sum = { x: 0, y: 0, z: 0 };
  for (let i = 1; i < corners.length - 1; i++) {
    const { x, y, z } = iuiVec3Cross(iuiVec3Subtract(corners[i]!, corners[0]!), iuiVec3Subtract(corners[i + 1]!, corners[0]!));
    sum = { x: sum.x + x * sign, y: sum.y + y * sign, z: sum.z + z * sign };
  }
  return iuiVec3Normalize(sum);
}

/** Turns face directions correctly even when a placement stretches or mirrors. Three columns. */
export function normalMatrix(m: readonly number[]): number[] {
  const column = (i: number) => ({ x: m[i * 4]!, y: m[i * 4 + 1]!, z: m[i * 4 + 2]! });
  const [a, b, c] = [column(0), column(1), column(2)];
  const sign = determinant(m) < 0 ? -1 : 1;
  return [iuiVec3Cross(b, c), iuiVec3Cross(c, a), iuiVec3Cross(a, b)].flatMap(({ x, y, z }) => [x * sign, y * sign, z * sign]);
}

export const determinant = (m: readonly number[]): number =>
  m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);

/** Eight numbers per corner: place, direction of the face and place on the texture. Faces may be any outline without holes. */
export function iuiTriangles({ points, faces, spots }: IuiGeometry): Float32Array {
  const data: number[] = [];
  faces.forEach((face, index) => {
    const corners = face.map((i) => points[i]!);
    const normal = faceNormal(corners, 1);
    for (const triangle of cutIntoTriangles(corners, normal)) {
      for (const i of triangle) {
        const { x, y, z } = corners[i]!;
        const spot = spots?.[index]?.[i];
        data.push(x, y, z, normal.x, normal.y, normal.z, spot?.x ?? 0, spot?.y ?? 0);
      }
    }
  });
  return new Float32Array(data);
}

/** Cuts off one corner after another. Works for outlines with dents, unlike a fan. */
export function cutIntoTriangles(corners: readonly IuiVec3[], normal: IuiVec3): [number, number, number][] {
  if (corners.length === 3) return [[0, 1, 2]];
  // Seen along the strongest axis of its direction, the face becomes a plain 2d outline.
  const [ax, ay, az] = [Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)];
  const flat = corners.map(({ x, y, z }) =>
    az >= ax && az >= ay ? { u: x * Math.sign(normal.z), v: y } : ax >= ay ? { u: y * Math.sign(normal.x), v: z } : { u: z * Math.sign(normal.y), v: x },
  );
  const area = (a: number, b: number, c: number) =>
    (flat[b]!.u - flat[a]!.u) * (flat[c]!.v - flat[a]!.v) - (flat[c]!.u - flat[a]!.u) * (flat[b]!.v - flat[a]!.v);
  const left = corners.map((_, i) => i);
  const triangles: [number, number, number][] = [];
  while (left.length > 3) {
    const count = left.length;
    let cut = left.findIndex((b, i) => {
      const [a, c] = [left[(i + count - 1) % count]!, left[(i + 1) % count]!];
      if (area(a, b, c) <= 0) return false;
      return !left.some((p) => p !== a && p !== b && p !== c && area(a, b, p) >= 0 && area(b, c, p) >= 0 && area(c, a, p) >= 0);
    });
    // Outlines that touch or cross themselves have no clean corner; any cut keeps things going.
    if (cut < 0) cut = 0;
    triangles.push([left[(cut + count - 1) % count]!, left[cut]!, left[(cut + 1) % count]!]);
    left.splice(cut, 1);
  }
  triangles.push([left[0]!, left[1]!, left[2]!]);
  return triangles;
}
