import { type IuiColor, iuiFormatColor, iuiFromLinear, iuiParseColor, iuiToLinear } from "../core/color.ts";
import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { iuiDefineProps } from "../core/props.ts";
import { IuiNode, type IuiNodeOptions } from "../scene2d/node.ts";
import { iuiParseFilter } from "../scene2d/filter.ts";
import type { IuiPointerEvents } from "../scene2d/pointer.ts";
import { type IuiSurface, iuiWithGroup } from "../scene2d/surface.ts";
import { IuiPath, IuiPathBuilder } from "../vector/path.ts";
import { iuiEllipsePath, iuiRectPath } from "../vector/shapes.ts";
import { IuiCamera } from "./camera.ts";
import { iuiMatrix4Apply, iuiMatrix4Multiply } from "./matrix4.ts";
import { IuiMesh, IuiSpaceGroup, IuiSpaceLine, type IuiSpaceNode, IuiSprite } from "./node.ts";
import { IuiParticles, particleColor } from "./particles.ts";
import { type IuiSpaceHit, iuiPickSpace, spriteSize } from "./pick.ts";
import { SpacePointer } from "./space-pointer.ts";
import { IuiSwarm } from "./swarm.ts";
import { type TexturedCorner, hasClearParts, paintTexture, patchesOf, widen } from "./texture.ts";
import { cutIntoTriangles, determinant, faceNormal } from "./triangles.ts";
import { type IuiVec3, iuiVec3Dot, iuiVec3Lerp, iuiVec3Normalize } from "./vector3.ts";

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
  readonly #pointer: SpacePointer;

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
    this.#pointer = new SpacePointer(this.world, camera, true);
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

  /** Solid or sprite seen at a position in this view. */
  pickNode(point: IuiPoint): IuiSpaceNode | null {
    return this.pickSpot(point)?.node ?? null;
  }

  /** The same with everything known about the place: point in space, face, member of a swarm and more. */
  pickSpot({ x, y }: IuiPoint): IuiSpaceHit | null {
    if (x < 0 || y < 0 || x > this.width || y > this.height) return null;
    return iuiPickSpace(this.world, this.camera, { x: x - this.width / 2, y: y - this.height / 2 });
  }

  override emit<K extends keyof IuiPointerEvents>(type: K, event: IuiPointerEvents[K]): void {
    super.emit(type, event);
    if (event.stopped || (type !== "move" && type !== "down" && type !== "up" && type !== "leave" && type !== "cancel")) return;
    const at = this.toLocal(event);
    if (at) this.#pointer.handle(type, { x: at.x - this.width / 2, y: at.y - this.height / 2 }, event.input.source);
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
      if (node instanceof IuiSwarm) {
        for (const member of node.members) {
          const look = { opacity: opacity * member.opacity, layer, near, light, ambient, fill: member.fill ?? node.fill };
          if (look.opacity > 0) this.#mesh(node, iuiMatrix4Multiply(world, member.matrix), iuiMatrix4Multiply(seen, member.matrix), look, pieces);
        }
      } else if (node instanceof IuiMesh) this.#mesh(node, world, seen, { opacity, layer, near, light, ambient, fill: node.fill }, pieces);
      else if (node instanceof IuiParticles) {
        const grow = Math.cbrt(Math.abs(determinant(world)));
        for (const particle of node.particles) {
          const spot = camera.projectSeen(iuiMatrix4Apply(seen, particle));
          const radius = spot ? (particle.size * grow * spot.scale) / 2 : 0;
          if (!spot || !(radius > 0.05)) continue;
          const color = particleColor(particle.color);
          const paint = iuiFormatColor({ ...color, a: color.a * particle.opacity * opacity });
          pieces.push({ layer, depth: spot.depth, node, draw: (surface) => surface.fill(iuiEllipsePath(spot.x, spot.y, radius), paint) });
        }
      }
      else if (node instanceof IuiSpaceLine) {
        const { stroke: paint, strokeWidth: width } = node;
        const points = node.points.map((point) => iuiMatrix4Apply(seen, point));
        for (let i = 1; i < points.length; i++) {
          const part = clipNear([points[i - 1]!, points[i]!], near, false);
          if (part.length < 2) continue;
          const line = polygon(part.map((point) => camera.projectSeen(point)!), false);
          const draw = (surface: IuiSurface) => surface.stroke(line, { paint, width, cap: "round" });
          const depth = -(part[0]!.z + part[1]!.z) / 2;
          pieces.push({ layer, depth, node, draw: opacity < 1 ? faded(draw, opacity) : draw });
        }
      } else if (node instanceof IuiSprite) {
        const spot = camera.projectSeen(iuiMatrix4Apply(seen, { x: 0, y: 0, z: 0 }));
        if (!spot) return;
        const size = spriteSize(node, world, spot.scale);
        const draw = (surface: IuiSurface) =>
          iuiWithGroup(surface, { matrix: [size, 0, 0, size, spot.x, spot.y], opacity, isolate: true }, () => node.content.draw(surface));
        pieces.push({ layer, depth: spot.depth, node, draw });
      }
    });
    // Sorting keeps the order of equal entries, so pieces at the same depth never flicker.
    return pieces.sort((a, b) => a.layer - b.layer || b.depth - a.depth);
  }

  #mesh(
    node: IuiMesh,
    world: readonly number[],
    seen: readonly number[],
    look: { opacity: number; layer: number; near: number; light: IuiVec3; ambient: number; fill: string | null },
    pieces: Piece[],
  ): void {
    const { geometry, stroke, strokeWidth, lit, texture } = node;
    const { opacity, layer, near, light, ambient, fill } = look;
    const placed = geometry.points.map((point) => iuiMatrix4Apply(world, point));
    const viewed = geometry.points.map((point) => iuiMatrix4Apply(seen, point));
    // A mirrored placement turns faces inside out.
    const mirrored = determinant(world) < 0 ? -1 : 1;
    for (const [index, face] of geometry.faces.entries()) {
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
      const spots = texture ? geometry.spots?.[index] : undefined;
      let paint = fill;
      let brightness = 1;
      if (lit && (fill || spots)) {
        const normal = faceNormal(face.map((i) => placed[i]!), mirrored * (facing ? 1 : -1));
        brightness = iuiShade(normal, light, ambient);
      }
      const opaque = opacity >= 1 && (!fill || parsed(fill).a >= 1);
      // Below a texture, an opaque fill gets its shade together with the picture.
      const shadeLater = spots !== undefined && opaque;
      if (fill && lit && !shadeLater) paint = shaded(fill, brightness);
      const draw = (surface: IuiSurface) => {
        if (paint) {
          // Below a picture without clear parts, the fill must not peek out along the rim.
          surface.fill(texture && spots && opaque && flat.length <= 4 && !hasClearParts(texture) ? widen(flat, -0.5) : outline, paint);
          // Covers the hairline that smooth edges leave between neighbouring faces.
          if (!stroke && opaque && !spots) surface.stroke(outline, { paint, width: 0.6, join: "round" });
        }
        if (texture && spots) {
          const seenCorners = face.map((i, k): TexturedCorner => ({ at: viewed[i]!, spot: spots[k]! }));
          const flatCorners = face.map((i) => geometry.points[i]!);
          const patches = patchesOf(cutIntoTriangles(flatCorners, faceNormal(flatCorners, 1)).map((triangle) => triangle.map((i) => seenCorners[i]!)), this.camera);
          // Light works on linear values. This is what remains of it for colours as they are written.
          // Reaches into its neighbours for the same reason, which is safe as long as nothing has dents.
          const area = opaque && flat.length <= 4 ? widen(flat, 0.4) : outline;
          const share = Math.min(1, brightness) ** (1 / 2.2);
          if (share > 0.996) paintTexture(surface, texture, patches, area);
          else if (opaque && fill) {
            paintTexture(surface, texture, patches, area);
            surface.fill(area, `rgb(0 0 0 / ${1 - share})`);
          } else {
            iuiWithGroup(surface, { filters: iuiParseFilter(`brightness(${share})`) }, () => paintTexture(surface, texture, patches, area));
          }
        }
        if (stroke && strokeWidth > 0) surface.stroke(outline, { paint: stroke, width: strokeWidth, join: "round" });
      };
      pieces.push({ layer, depth, node, draw: opacity < 1 ? faded(draw, opacity) : draw });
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
