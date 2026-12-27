import type { IuiPoint } from "../core/matrix.ts";
import { type IuiReactive, IUI_VALUES, iuiAssignProps, iuiDefineProps } from "../core/props.ts";
import { type IuiMatrix4, iuiMatrix4Apply, iuiMatrix4Invert, iuiMatrix4LookFrom } from "./matrix4.ts";
import { type IuiVec3, iuiVec3Normalize, iuiVec3Subtract } from "./vector3.ts";

export interface IuiCameraOptions {
  /** Strength of perspective in px. Small values exaggerate depth. */
  perspective?: number;
  x?: number;
  y?: number;
  /** Defaults to `perspective`, where things at depth zero keep their size. */
  z?: number;
  targetX?: number;
  targetY?: number;
  targetZ?: number;
  /** Without perspective, distance does not change size. */
  flat?: boolean;
  zoom?: number;
}

export interface IuiProjected extends IuiPoint {
  /** Distance in front of the camera. */
  depth: number;
  /** Size of one unit on screen. */
  scale: number;
}

/** Looks at a target from a position. The middle of the view is the origin of space. */
export class IuiCamera implements IuiReactive {
  declare perspective: number;
  declare x: number;
  declare y: number;
  declare z: number;
  declare targetX: number;
  declare targetY: number;
  declare targetZ: number;
  declare flat: boolean;
  declare zoom: number;
  readonly [IUI_VALUES]: Record<string, unknown> = {};
  #watchers = new Set<() => void>();
  #world: IuiMatrix4 | null = null;
  #view: IuiMatrix4 | null = null;

  constructor(options: IuiCameraOptions = {}) {
    iuiAssignProps(this, { z: options.perspective ?? 800, ...options });
  }

  changed(): void {
    this.#world = null;
    this.#view = null;
    for (const run of [...this.#watchers]) run();
  }

  /** Calls `run` after every change. Several views may look through one camera. */
  onChange(run: () => void): () => void {
    this.#watchers.add(run);
    return () => void this.#watchers.delete(run);
  }

  get position(): IuiVec3 {
    return { x: this.x, y: this.y, z: this.z };
  }

  get target(): IuiVec3 {
    return { x: this.targetX, y: this.targetY, z: this.targetZ };
  }

  /** Placement of the camera in space. */
  get worldMatrix(): IuiMatrix4 {
    return (this.#world ??= iuiMatrix4LookFrom(this.position, this.target));
  }

  /** Maps space to what the camera sees: it sits at zero and looks toward negative z. */
  get viewMatrix(): IuiMatrix4 {
    return (this.#view ??= iuiMatrix4Invert(this.worldMatrix)!);
  }

  /** Closest distance that is still drawn. */
  get near(): number {
    return this.flat ? -Infinity : Math.max(0.01, this.perspective / 100);
  }

  /** Screen position relative to the middle, for a point the camera already sees. `null` behind the camera. */
  projectSeen(seen: IuiVec3): IuiProjected | null {
    const depth = -seen.z;
    if (depth < this.near) return null;
    const scale = (this.flat ? 1 : this.perspective / depth) * this.zoom;
    return { x: seen.x * scale, y: seen.y * scale, depth, scale };
  }

  project(point: IuiVec3): IuiProjected | null {
    return this.projectSeen(iuiMatrix4Apply(this.viewMatrix, point));
  }

  /** Line of sight through a screen position given relative to the middle. */
  ray({ x, y }: IuiPoint): { from: IuiVec3; direction: IuiVec3 } {
    const at = (depth: number) => {
      const scale = (this.flat ? 1 : this.perspective / depth) * this.zoom;
      return iuiMatrix4Apply(this.worldMatrix, { x: x / scale, y: y / scale, z: -depth });
    };
    const from = this.flat ? at(0) : this.position;
    return { from, direction: iuiVec3Normalize(iuiVec3Subtract(at(1000), from)) };
  }
}
iuiDefineProps(IuiCamera, "place", {
  perspective: 800,
  x: 0,
  y: 0,
  z: 0,
  targetX: 0,
  targetY: 0,
  targetZ: 0,
  flat: false,
  zoom: 1,
});
