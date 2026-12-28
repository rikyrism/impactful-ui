import { IuiError } from "../core/errors.ts";
import type { IuiPoint } from "../core/matrix.ts";
import { IuiPath, iuiSubpathArea } from "../vector/path.ts";
import type { IuiVec3 } from "./vector3.ts";

/** Flat faces between shared corners. Seen from the front, corners run clockwise on screen. */
export interface IuiGeometry {
  readonly points: readonly IuiVec3[];
  readonly faces: readonly (readonly number[])[];
  /** For every corner of every face its place on a texture, 0 to 1 from the top left. */
  readonly spots?: readonly (readonly IuiPoint[])[];
  /** Closed solids never show their back faces. */
  readonly solid: boolean;
}

/** Corners of an upright part of the texture, clockwise from the top left. */
const tile = (left: number, top: number, right: number, bottom: number): IuiPoint[] => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
];

export function iuiPlaneGeometry(width: number, height: number, columns = 1, rows = 1): IuiGeometry {
  const points: IuiVec3[] = [];
  const faces: number[][] = [];
  const spots: IuiPoint[][] = [];
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      points.push({ x: (column / columns - 0.5) * width, y: (row / rows - 0.5) * height, z: 0 });
      if (row === rows || column === columns) continue;
      const at = row * (columns + 1) + column;
      faces.push([at, at + 1, at + columns + 2, at + columns + 1]);
      spots.push(tile(column / columns, row / rows, (column + 1) / columns, (row + 1) / rows));
    }
  }
  return { points, faces, spots, solid: false };
}

export function iuiBoxGeometry(width: number, height = width, depth = width): IuiGeometry {
  const [x, y, z] = [width / 2, height / 2, depth / 2];
  const points = [z, -z].flatMap((side) => [
    { x: -x, y: -y, z: side },
    { x, y: -y, z: side },
    { x, y, z: side },
    { x: -x, y, z: side },
  ]);
  const faces = [
    [0, 1, 2, 3],
    [5, 4, 7, 6],
    [1, 5, 6, 2],
    [4, 0, 3, 7],
    [4, 5, 1, 0],
    [3, 2, 6, 7],
  ];
  // Every side shows the whole texture.
  return { points, faces, spots: faces.map(() => tile(0, 0, 1, 1)), solid: true };
}

export function iuiSphereGeometry(radius: number, around = 24, down = 16): IuiGeometry {
  if (around < 3 || down < 2) throw new IuiError("invalid-argument", "a sphere needs at least 3 sections around and 2 down");
  const points: IuiVec3[] = [{ x: 0, y: -radius, z: 0 }];
  const faces: number[][] = [];
  const spots: IuiPoint[][] = [];
  for (let row = 1; row < down; row++) {
    const tilt = (row / down) * Math.PI;
    for (let i = 0; i < around; i++) {
      const turn = (i / around) * 2 * Math.PI;
      points.push({ x: Math.sin(tilt) * Math.sin(turn) * radius, y: -Math.cos(tilt) * radius, z: Math.sin(tilt) * Math.cos(turn) * radius });
    }
  }
  const south = points.push({ x: 0, y: radius, z: 0 }) - 1;
  const at = (row: number, i: number) => 1 + (row - 1) * around + (i % around);
  for (let i = 0; i < around; i++) {
    // The middle of the texture faces the viewer, as on a map of the world.
    const [left, right] = [(i / around + 0.5) % 1, ((i / around + 0.5) % 1) + 1 / around];
    const top = 1 / down;
    faces.push([0, at(1, i + 1), at(1, i)]);
    spots.push([{ x: (left + right) / 2, y: 0 }, { x: right, y: top }, { x: left, y: top }]);
    for (let row = 1; row < down - 1; row++) {
      faces.push([at(row, i), at(row, i + 1), at(row + 1, i + 1), at(row + 1, i)]);
      spots.push(tile(left, row / down, right, (row + 1) / down));
    }
    faces.push([at(down - 1, i), at(down - 1, i + 1), south]);
    spots.push([{ x: left, y: 1 - top }, { x: right, y: 1 - top }, { x: (left + right) / 2, y: 1 }]);
  }
  return { points, faces, spots, solid: true };
}

/** Ring lying in the screen plane. */
export function iuiTorusGeometry(radius: number, tube: number, around = 32, across = 12): IuiGeometry {
  const points: IuiVec3[] = [];
  const faces: number[][] = [];
  const spots: IuiPoint[][] = [];
  for (let i = 0; i < around; i++) {
    const turn = (i / around) * 2 * Math.PI;
    for (let j = 0; j < across; j++) {
      const roll = (j / across) * 2 * Math.PI;
      const reach = radius + Math.cos(roll) * tube;
      points.push({ x: Math.cos(turn) * reach, y: Math.sin(turn) * reach, z: Math.sin(roll) * tube });
      const at = (a: number, b: number) => (a % around) * across + (b % across);
      faces.push([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]);
      spots.push(tile(i / around, j / across, (i + 1) / around, (j + 1) / across));
    }
  }
  return { points, faces, spots, solid: true };
}

/** Surface over a grid: `height` gives the depth coordinate for each place. */
export function iuiSurfaceGeometry(
  place: (u: number, v: number) => IuiVec3,
  columns = 24,
  rows = 24,
): IuiGeometry {
  const points: IuiVec3[] = [];
  const { faces, spots = [] } = iuiPlaneGeometry(1, 1, columns, rows);
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) points.push(place(column / columns, row / rows));
  return { points, faces, spots, solid: false };
}

/** Gives an outline thickness. Holes are not supported and are refused. */
export function iuiExtrudeGeometry(path: IuiPath | string, depth: number, tolerance = 0.5): IuiGeometry {
  const outline = typeof path === "string" ? IuiPath.parse(path) : path;
  const points: IuiVec3[] = [];
  const faces: number[][] = [];
  const spots: IuiPoint[][] = [];
  const box = outline.bounds() ?? { x: 0, y: 0, width: 1, height: 1 };
  const spotOf = ({ x, y }: IuiPoint) => ({ x: (x - box.x) / (box.width || 1), y: (y - box.y) / (box.height || 1) });
  const directions = new Set(outline.subpaths.map((subpath) => Math.sign(iuiSubpathArea(subpath))));
  if (directions.size > 1) throw new IuiError("unsupported", "outlines with holes cannot be given thickness");
  for (const subpath of outline.subpaths) {
    const [flat] = new IuiPath([{ curves: subpath.curves, closed: true }]).flatten(tolerance);
    let ring = (flat ?? []).slice();
    const [first, last] = [ring[0], ring[ring.length - 1]];
    if (first && last && ring.length > 1 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) ring.pop();
    if (ring.length < 3) continue;
    if (iuiSubpathArea(subpath) < 0) ring = ring.reverse();
    const start = points.length;
    const count = ring.length;
    points.push(...ring.map(({ x, y }) => ({ x, y, z: depth / 2 })), ...ring.map(({ x, y }) => ({ x, y, z: -depth / 2 })));
    faces.push(ring.map((_, i) => start + i));
    faces.push(ring.map((_, i) => start + count + (count - 1 - i)));
    // The rim continues the colour that the picture has at its edge.
    spots.push(ring.map(spotOf), [...ring].reverse().map(spotOf));
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      faces.push([start + next, start + i, start + count + i, start + count + next]);
      const [here, there] = [spotOf(ring[i]!), spotOf(ring[next]!)];
      spots.push([there, here, here, there]);
    }
  }
  return { points, faces, spots, solid: true };
}
