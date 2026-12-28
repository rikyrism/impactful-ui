import type { IuiPoint } from "../core/matrix.ts";
import type { IuiCamera } from "./camera.ts";
import type { IuiGeometry } from "./geometry.ts";
import { type IuiMatrix4, iuiMatrix4Apply, iuiMatrix4Invert, iuiMatrix4Multiply } from "./matrix4.ts";
import { IuiMesh, type IuiSpaceGroup, type IuiSpaceNode, IuiSprite } from "./node.ts";
import { IuiSwarm } from "./swarm.ts";
import { cutIntoTriangles, faceNormal, normalMatrix } from "./triangles.ts";
import { type IuiVec3, iuiVec3Add, iuiVec3Cross, iuiVec3Dot, iuiVec3Length, iuiVec3Normalize, iuiVec3Scale, iuiVec3Subtract } from "./vector3.ts";

/** What a line of sight meets. */
export interface IuiSpaceHit {
  readonly node: IuiSpaceNode;
  /** Place in space. */
  readonly point: IuiVec3;
  /** Direction in which the surface looks there, toward the viewer. */
  readonly normal: IuiVec3;
  /** Distance from the camera. */
  readonly distance: number;
  /** Number of the face, or of the member in a swarm. `null` where there is none. */
  readonly face: number | null;
  readonly member: number | null;
  /** Place on the texture, 0 to 1 each way, if the solid has room for one. */
  readonly spot: IuiPoint | null;
}

interface Prepared {
  triangles: { face: number; corners: readonly [number, number, number]; normal: IuiVec3 }[];
  center: IuiVec3;
  radius: number;
}
const prepared = new WeakMap<IuiGeometry, Prepared>();

function prepare(geometry: IuiGeometry): Prepared {
  let known = prepared.get(geometry);
  if (known) return known;
  const { points, faces } = geometry;
  const triangles = faces.flatMap((face, index) => {
    const corners = face.map((i) => points[i]!);
    const normal = faceNormal(corners, 1);
    return cutIntoTriangles(corners, normal).map((triangle) => ({ face: index, corners: triangle, normal }));
  });
  const center = iuiVec3Scale(points.reduce(iuiVec3Add, { x: 0, y: 0, z: 0 }), 1 / Math.max(1, points.length));
  const radius = points.reduce((most, point) => Math.max(most, iuiVec3Length(iuiVec3Subtract(point, center))), 0);
  prepared.set(geometry, (known = { triangles, center, radius }));
  return known;
}

interface Found {
  /** Position along the line, the same measure in every coordinate system. */
  t: number;
  face: number;
  normal: IuiVec3;
  spot: IuiPoint | null;
}

/** Closest face in front of `from`. */
function meet(geometry: IuiGeometry, from: IuiVec3, way: IuiVec3, least: number): Found | null {
  const { triangles, center, radius } = prepare(geometry);
  const square = iuiVec3Dot(way, way);
  if (square === 0) return null;
  const nearest = iuiVec3Dot(iuiVec3Subtract(center, from), way) / square;
  if (iuiVec3Length(iuiVec3Subtract(iuiVec3Add(from, iuiVec3Scale(way, nearest)), center)) > radius * 1.0001) return null;
  let best: Found | null = null;
  for (const { face, corners, normal } of triangles) {
    const slope = iuiVec3Dot(normal, way);
    if (slope === 0 || (geometry.solid && slope > 0)) continue;
    const ring = geometry.faces[face]!;
    const [a, b, c] = corners.map((i) => geometry.points[ring[i]!]!) as [IuiVec3, IuiVec3, IuiVec3];
    const t = iuiVec3Dot(iuiVec3Subtract(a, from), normal) / slope;
    if (!(t >= least) || (best && t >= best.t)) continue;
    const at = iuiVec3Add(from, iuiVec3Scale(way, t));
    const [ab, ac, ap] = [iuiVec3Subtract(b, a), iuiVec3Subtract(c, a), iuiVec3Subtract(at, a)];
    const whole = iuiVec3Dot(iuiVec3Cross(ab, ac), normal);
    if (whole === 0) continue;
    const v = iuiVec3Dot(iuiVec3Cross(ap, ac), normal) / whole;
    const w = iuiVec3Dot(iuiVec3Cross(ab, ap), normal) / whole;
    if (v < -1e-9 || w < -1e-9 || v + w > 1 + 1e-9) continue;
    const spots = geometry.spots?.[face];
    const [p, q, r] = corners.map((i) => spots?.[i]);
    const spot = p && q && r ? { x: p.x + (q.x - p.x) * v + (r.x - p.x) * w, y: p.y + (q.y - p.y) * v + (r.y - p.y) * w } : null;
    best = { t, face, normal, spot };
  }
  return best;
}

/**
 * Finds what is seen at a place on screen, given relative to the middle of the view.
 * Works by arithmetic alone, so it gives the same answer for every output.
 */
export function iuiPickSpace(world: IuiSpaceGroup, camera: IuiCamera, at: IuiPoint, options: { sprites?: boolean } = {}): IuiSpaceHit | null {
  const { from, direction } = camera.ray(at);
  // Distance along the line at which things come close enough to the camera to vanish.
  const ahead = iuiVec3Dot(direction, camera.ray({ x: 0, y: 0 }).direction);
  const least = camera.flat ? -Infinity : camera.near / ahead;
  let best: (IuiSpaceHit & { layer: number }) | null = null;
  const offer = (layer: number, hit: IuiSpaceHit) => {
    // Of two at the same depth, the later one is painted on top.
    if (!best || layer > best.layer || (layer === best.layer && hit.distance <= best.distance)) best = { ...hit, layer };
  };
  world.walk((node, matrix, _opacity, layer) => {
    if (node instanceof IuiMesh) {
      const check = (placed: IuiMatrix4, member: number | null) => {
        const back = iuiMatrix4Invert(placed);
        if (!back) return;
        const start = iuiMatrix4Apply(back, from);
        const way = iuiVec3Subtract(iuiMatrix4Apply(back, iuiVec3Add(from, direction)), start);
        const found = meet(node.geometry, start, way, least);
        if (!found) return;
        const turn = normalMatrix(placed);
        const { x, y, z } = found.normal;
        const row = (i: number) => turn[i]! * x + turn[i + 3]! * y + turn[i + 6]! * z;
        const normal = iuiVec3Normalize({ x: row(0), y: row(1), z: row(2) });
        offer(layer, {
          node,
          member,
          face: found.face,
          spot: found.spot,
          distance: found.t,
          point: iuiVec3Add(from, iuiVec3Scale(direction, found.t)),
          normal: iuiVec3Dot(normal, direction) > 0 ? iuiVec3Scale(normal, -1) : normal,
        });
      };
      if (node instanceof IuiSwarm) {
        node.members.forEach((member, i) => {
          if (member.opacity > 0) check(iuiMatrix4Multiply(matrix, member.matrix), i);
        });
      } else check(matrix, null);
    } else if (node instanceof IuiSprite && options.sprites !== false) {
      const point = iuiMatrix4Apply(matrix, { x: 0, y: 0, z: 0 });
      const seen = camera.project(point);
      const size = seen && spriteSize(node, matrix, seen.scale);
      if (!seen || !size || !node.content.hits({ x: (at.x - seen.x) / size, y: (at.y - seen.y) / size })) return;
      offer(layer, { node, member: null, face: null, spot: null, point, distance: seen.depth / ahead, normal: iuiVec3Scale(direction, -1) });
    }
  });
  if (!best) return null;
  const { layer: _, ...hit } = best as IuiSpaceHit & { layer: number };
  return hit;
}

/** Enlargement of a sprite on screen. */
export function spriteSize(node: IuiSprite, world: IuiMatrix4, scale: number): number {
  return (node.sized ? scale : 1) * Math.hypot(world[0]!, world[1]!, world[2]!) * Math.sign(node.scaleX);
}

