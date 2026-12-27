import { type IuiColor, iuiFormatColor, iuiFromLinear, iuiParseColor, iuiToLinear } from "../core/color.ts";
import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { iuiDefineProps } from "../core/props.ts";
import { IuiNode, type IuiNodeOptions } from "../scene2d/node.ts";
import { type IuiSurface, iuiWithGroup } from "../scene2d/surface.ts";
import { IuiPath, IuiPathBuilder } from "../vector/path.ts";
import { iuiRectPath } from "../vector/shapes.ts";
import { IuiCamera } from "./camera.ts";
import { iuiMatrix4Apply, iuiMatrix4Multiply } from "./matrix4.ts";
import { IuiMesh, IuiSpaceGroup, IuiSpaceLine, type IuiSpaceNode, IuiSprite } from "./node.ts";
import { type IuiVec3, iuiVec3Cross, iuiVec3Dot, iuiVec3Lerp, iuiVec3Normalize, iuiVec3Subtract } from "./vector3.ts";

/** Brightness of a face: `ambient` everywhere plus the rest by its angle to the light. */
export function iuiShade(normal: IuiVec3, light: IuiVec3, ambient: number): number {
  return ambient + (1 - ambient) * Math.max(0, iuiVec3Dot(normal, light));
}

const colors = new Map<string, IuiColor>();

function parsed(text: string): IuiColor {
  let color = colors.get(text);
  if (!color) {
    if (colors.size > 500) colors.clear();
    colors.set(text, (color = iuiParseColor(text)));
  }
  return color;
}

function shaded(text: string, brightness: number): string {
  const color = parsed(text);
  const [r, g, b] = iuiToLinear(color);
  return iuiFormatColor(iuiFromLinear([r * brightness, g * brightness, b * brightness], color.a));
}

/** Cuts off what lies behind the camera, which would otherwise show up mirrored. */
function clipNear(points: readonly IuiVec3[], near: number, closed: boolean): IuiVec3[] {
  const result: IuiVec3[] = [];
  for (let i = 0; i < points.length; i++) {
    const [a, b] = [points[i]!, points[(i + 1) % points.length]!];
    const [da, db] = [-a.z - near, -b.z - near];
    if (da >= 0) result.push(a);
    if ((closed || i < points.length - 1) && da >= 0 !== db >= 0) {
      const cut = iuiVec3Lerp(a, b, da / (da - db));
      // Set exactly, because rounding could leave it a hair behind the limit.
      result.push({ ...cut, z: -near });
    }
  }
  return result;
}

interface Piece {
  layer: number;
  depth: number;
  node: IuiSpaceNode;
  outline: IuiPath | null;
  draw(surface: IuiSurface): void;
}

const polygon = (points: readonly IuiPoint[], closed: boolean): IuiPath => {
  const builder = new IuiPathBuilder().moveTo(points[0]!.x, points[0]!.y);
  for (const { x, y } of points.slice(1)) builder.lineTo(x, y);
  return (closed ? builder.closePath() : builder).build();
};

export interface IuiSpaceViewOptions extends IuiNodeOptions {
  width?: number;
  height?: number;
  camera?: IuiCamera;
  /** Direction toward the light. */
  light?: IuiVec3;
  /** Share of light that reaches every side, 0 to 1. */
  ambient?: number;
  children?: readonly IuiSpaceNode[];
}

/**
 * Window into space that lives in a normal scene, so 3d content works on canvas, in SVG,
 * in exports and without a browser. Faces are painted from far to near. That is exact for
 * separate solids; faces that cut through each other need the WebGL output.
 */
export class IuiSpaceView extends IuiNode {
  declare width: number;
  declare height: number;
  declare light: IuiVec3;
  declare ambient: number;
  readonly camera: IuiCamera;
  readonly world: IuiSpaceGroup;

  constructor(options: IuiSpaceViewOptions = {}) {
    super();
    const { camera = new IuiCamera(), children = [], ...rest } = options;
    const notify = () => this.changed("paint");
    this.camera = camera;
    camera.onChange(notify);
    this.world = new (class extends IuiSpaceGroup {
      protected override onDescendantChange(): void {
        notify();
      }
    })();
    this.assign(rest);
    this.world.add(...children);
  }

  get layers(): number {
    return this.world.children.length > 0 ? 2 : 0;
  }

  localBounds(): IuiBox {
    return { x: 0, y: 0, width: this.width, height: this.height };
  }

  hits(point: IuiPoint): boolean {
    return this.pickNode(point) !== null;
  }

  /** Mesh seen at a position in this view. */
  pickNode({ x, y }: IuiPoint): IuiSpaceNode | null {
    if (x < 0 || y < 0 || x > this.width || y > this.height) return null;
    const at = { x: x - this.width / 2, y: y - this.height / 2 };
    return this.#pieces().findLast((piece) => piece.outline?.contains(at))?.node ?? null;
  }

  protected paint(surface: IuiSurface): void {
    const { width, height } = this;
    iuiWithGroup(surface, { clip: { path: iuiRectPath({ x: 0, y: 0, width, height }) } }, () => {
      iuiWithGroup(surface, { matrix: [1, 0, 0, 1, width / 2, height / 2] }, () => {
        for (const piece of this.#pieces()) piece.draw(surface);
      });
    });
  }

  /** Everything to paint, farthest first. */
  #pieces(): Piece[] {
    const { camera, ambient } = this;
    const { viewMatrix, near } = camera;
    const light = iuiVec3Normalize(this.light);
    const pieces: Piece[] = [];
    this.world.walk((node, world, opacity, layer) => {
      const seen = iuiMatrix4Multiply(viewMatrix, world);
      if (node instanceof IuiMesh) this.#mesh(node, world, seen, { opacity, layer, near, light, ambient }, pieces);
      else if (node instanceof IuiSpaceLine) {
        const { stroke: paint, strokeWidth: width } = node;
        const points = node.points.map((point) => iuiMatrix4Apply(seen, point));
        for (let i = 1; i < points.length; i++) {
          const part = clipNear([points[i - 1]!, points[i]!], near, false);
          if (part.length < 2) continue;
          const line = polygon(part.map((point) => camera.projectSeen(point)!), false);
          const draw = (surface: IuiSurface) => surface.stroke(line, { paint, width, cap: "round" });
          const depth = -(part[0]!.z + part[1]!.z) / 2;
          pieces.push({ layer, depth, node, outline: null, draw: opacity < 1 ? faded(draw, opacity) : draw });
        }
      } else if (node instanceof IuiSprite) {
        const spot = camera.projectSeen(iuiMatrix4Apply(seen, { x: 0, y: 0, z: 0 }));
        if (!spot) return;
        const [o, unit] = [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }].map((point) => iuiMatrix4Apply(world, point)) as [IuiVec3, IuiVec3];
        const stretch = Math.hypot(unit.x - o.x, unit.y - o.y, unit.z - o.z) * Math.sign(node.scaleX);
        const size = (node.sized ? spot.scale : 1) * stretch;
        const draw = (surface: IuiSurface) =>
          iuiWithGroup(surface, { matrix: [size, 0, 0, size, spot.x, spot.y], opacity, isolate: true }, () => node.content.draw(surface));
        pieces.push({ layer, depth: spot.depth, node, outline: null, draw });
      }
    });
    // Sorting keeps the order of equal entries, so pieces at the same depth never flicker.
    return pieces.sort((a, b) => a.layer - b.layer || b.depth - a.depth);
  }

  #mesh(
    node: IuiMesh,
    world: readonly number[],
    seen: readonly number[],
    look: { opacity: number; layer: number; near: number; light: IuiVec3; ambient: number },
    pieces: Piece[],
  ): void {
    const { geometry, fill, stroke, strokeWidth, lit } = node;
    const { opacity, layer, near, light, ambient } = look;
    const placed = geometry.points.map((point) => iuiMatrix4Apply(world, point));
    const viewed = geometry.points.map((point) => iuiMatrix4Apply(seen, point));
    // A mirrored placement turns faces inside out.
    const mirrored = determinant(world) < 0 ? -1 : 1;
    for (const face of geometry.faces) {
      const corners = clipNear(face.map((i) => viewed[i]!), near, true);
      if (corners.length < 3) continue;
      const flat = corners.map((corner) => this.camera.projectSeen(corner)!);
      let turning = 0;
      for (let i = 0; i < flat.length; i++) {
        const [a, b] = [flat[i]!, flat[(i + 1) % flat.length]!];
        turning += a.x * b.y - b.x * a.y;
      }
      const facing = turning * mirrored > 0;
      if (Math.abs(turning) < 1e-9 || (geometry.solid && !facing)) continue;
      const outline = polygon(flat, true);
      const depth = corners.reduce((sum, corner) => sum - corner.z, 0) / corners.length;
      let paint = fill;
      if (fill && lit) {
        const normal = faceNormal(face.map((i) => placed[i]!), mirrored * (facing ? 1 : -1));
        paint = shaded(fill, iuiShade(normal, light, ambient));
      }
      const opaque = opacity >= 1 && (!fill || parsed(fill).a >= 1);
      const draw = (surface: IuiSurface) => {
        if (paint) {
          surface.fill(outline, paint);
          // Covers the hairline that smooth edges leave between neighbouring faces.
          if (!stroke && opaque) surface.stroke(outline, { paint, width: 0.6, join: "round" });
        }
        if (stroke && strokeWidth > 0) surface.stroke(outline, { paint: stroke, width: strokeWidth, join: "round" });
      };
      pieces.push({ layer, depth, node, outline, draw: opacity < 1 ? faded(draw, opacity) : draw });
    }
  }
}
iuiDefineProps(IuiSpaceView, "shape", {
  width: 300,
  height: 150,
  light: Object.freeze({ x: -0.4, y: -0.8, z: 1 }) as IuiVec3,
  ambient: 0.35,
});

const faded =
  (draw: (surface: IuiSurface) => void, opacity: number) =>
  (surface: IuiSurface): void =>
    iuiWithGroup(surface, { opacity, isolate: true }, () => draw(surface));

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
