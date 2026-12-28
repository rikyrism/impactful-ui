import { iuiClamp } from "../core/math.ts";
import type { IuiBox, IuiMatrix, IuiPoint } from "../core/matrix.ts";
import type { IuiImageSource, IuiSurface } from "../scene2d/surface.ts";
import { iuiWithGroup } from "../scene2d/surface.ts";
import { IuiPath, IuiPathBuilder } from "../vector/path.ts";
import type { IuiCamera } from "./camera.ts";
import { type IuiVec3, iuiVec3Lerp } from "./vector3.ts";

/** Corner as the camera sees it, with its place on the picture. */
export interface TexturedCorner {
  at: IuiVec3;
  spot: IuiPoint;
}

const mix = (a: TexturedCorner, b: TexturedCorner, t: number): TexturedCorner => ({
  at: iuiVec3Lerp(a.at, b.at, t),
  spot: { x: a.spot.x + (b.spot.x - a.spot.x) * t, y: a.spot.y + (b.spot.y - a.spot.y) * t },
});

function cutNear(corners: readonly TexturedCorner[], near: number): TexturedCorner[] {
  if (corners.every(({ at }) => -at.z >= near)) return [...corners];
  return corners.flatMap((a, i) => {
    const b = corners[(i + 1) % corners.length]!;
    const [da, db] = [-a.at.z - near, -b.at.z - near];
    const kept = da >= 0 ? [a] : [];
    if (da >= 0 === db >= 0) return kept;
    const cut = mix(a, b, da / (da - db));
    return [...kept, { ...cut, at: { ...cut.at, z: -near } }];
  });
}

/** Flat patch of the picture and the outline on screen in which it shows. */
interface Patch {
  matrix: IuiMatrix;
  outline: IuiPoint[];
}

/** Maps the unit square of the picture to the screen so that three corners fit. */
function fit(corners: readonly { screen: IuiPoint; spot: IuiPoint }[]): IuiMatrix | null {
  const [p, q, r] = corners as [{ screen: IuiPoint; spot: IuiPoint }, { screen: IuiPoint; spot: IuiPoint }, { screen: IuiPoint; spot: IuiPoint }];
  const [u1, v1, u2, v2] = [q.spot.x - p.spot.x, q.spot.y - p.spot.y, r.spot.x - p.spot.x, r.spot.y - p.spot.y];
  const size = u1 * v2 - u2 * v1;
  if (Math.abs(size) < 1e-12) return null;
  const solve = (axis: "x" | "y"): [number, number, number] => {
    const [d1, d2] = [q.screen[axis] - p.screen[axis], r.screen[axis] - p.screen[axis]];
    const du = (d1 * v2 - d2 * v1) / size;
    const dv = (d2 * u1 - d1 * u2) / size;
    return [du, dv, p.screen[axis] - du * p.spot.x - dv * p.spot.y];
  };
  const [[a, c, e], [b, d, f]] = [solve("x"), solve("y")];
  return [a, b, c, d, e, f];
}

/** Pixels by which a patch may miss the true picture. */
const TOLERANCE = 0.3;

/**
 * Splits triangles until each piece, drawn flat, is as good as true perspective.
 * Pieces that share one placement are drawn in one go.
 */
export function patchesOf(triangles: readonly (readonly TexturedCorner[])[], camera: IuiCamera): Patch[] {
  const patches: Patch[] = [];
  const add = (corners: readonly TexturedCorner[]) => {
    const seen = cutNear(corners, camera.near);
    if (seen.length < 3) return;
    const placed = seen.map(({ at, spot }) => ({ screen: camera.projectSeen(at)!, spot }));
    const matrix = fit(placed);
    if (matrix) patches.push({ matrix, outline: placed.map(({ screen }) => screen) });
  };
  for (const triangle of triangles) {
    const depths = triangle.map(({ at }) => Math.max(camera.near, -at.z));
    const [near, far] = [Math.min(...depths), Math.max(...depths)];
    let pieces = 1;
    if (!camera.flat && far > near) {
      const reach = Math.max(...triangle.map(({ at }, i) => Math.hypot(at.x - triangle[(i + 1) % 3]!.at.x, at.y - triangle[(i + 1) % 3]!.at.y, at.z - triangle[(i + 1) % 3]!.at.z)));
      const size = Math.min(4000, (reach * camera.perspective * camera.zoom) / near);
      pieces = iuiClamp(Math.ceil(Math.sqrt((size * (far / near - 1)) / (8 * TOLERANCE))), 1, 16);
    }
    if (pieces === 1) {
      add(triangle);
      continue;
    }
    const [a, b, c] = triangle as [TexturedCorner, TexturedCorner, TexturedCorner];
    const corner = (row: number, column: number) => (row === 0 ? a : mix(mix(a, b, row / pieces), mix(a, c, row / pieces), column / row));
    for (let row = 0; row < pieces; row++) {
      for (let column = 0; column <= row; column++) {
        add([corner(row, column), corner(row + 1, column), corner(row + 1, column + 1)]);
        if (column < row) add([corner(row, column), corner(row + 1, column + 1), corner(row, column + 1)]);
      }
    }
  }
  return patches;
}

const same = (a: IuiMatrix, b: IuiMatrix) => a.every((value, i) => Math.abs(value - b[i]!) < 1e-4 * (1 + Math.abs(value)));

/** Lets neighbours overlap a little, because soft edges would leave a gap between them. */
export function widen(points: readonly IuiPoint[], by: number): IuiPath {
  const middle = { x: points.reduce((sum, { x }) => sum + x, 0) / points.length, y: points.reduce((sum, { y }) => sum + y, 0) / points.length };
  const builder = new IuiPathBuilder();
  points.forEach(({ x, y }, i) => {
    const [dx, dy] = [x - middle.x, y - middle.y];
    const grow = 1 + by / (Math.hypot(dx, dy) || 1);
    const [px, py] = [middle.x + dx * grow, middle.y + dy * grow];
    if (i === 0) builder.moveTo(px, py);
    else builder.lineTo(px, py);
  });
  return builder.closePath().build();
}

/** The unit square, stretched by a hair, so that the soft rim of the picture lies outside the face. */
function frameOf([a, b, c, d]: IuiMatrix): IuiBox {
  const [x, y] = [0.6 / (Math.hypot(a, b) || 1), 0.6 / (Math.hypot(c, d) || 1)].map((by) => Math.min(by, 0.05)) as [number, number];
  return { x: -x, y: -y, width: 1 + 2 * x, height: 1 + 2 * y };
}

/** Draws a picture onto one face. */
export function paintTexture(surface: IuiSurface, source: IuiImageSource, patches: readonly Patch[], outline: IuiPath): void {
  const [first] = patches;
  if (!first) return;
  if (patches.every(({ matrix }) => same(matrix, first.matrix))) {
    surface.image(source, frameOf(first.matrix), { matrix: first.matrix, within: outline });
    return;
  }
  iuiWithGroup(surface, { clip: { path: outline } }, () => {
    for (const patch of patches) surface.image(source, frameOf(patch.matrix), { matrix: patch.matrix, within: widen(patch.outline, 0.8) });
  });
}

const clear = new WeakMap<object, boolean>();

/** Whether pixels let something through. Other kinds of pictures cannot be looked into and count as solid. */
export function hasClearParts(source: IuiImageSource): boolean {
  if (typeof source === "string" || !("data" in source) || !(source.data instanceof Uint8ClampedArray)) return false;
  const { data } = source;
  let known = clear.get(data);
  if (known === undefined) {
    known = false;
    for (let i = 3; i < data.length && !known; i += 4) known = data[i]! < 255;
    clear.set(data, known);
  }
  return known;
}
