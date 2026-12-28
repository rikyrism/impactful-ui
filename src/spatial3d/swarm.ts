import { IuiError } from "../core/errors.ts";
import { iuiDefineProps } from "../core/props.ts";
import { type IuiMatrix4, iuiMatrix4Compose } from "./matrix4.ts";
import { IuiMesh, type IuiMeshOptions, type IuiSpaceNodeOptions } from "./node.ts";
import { iuiQuatFromAngles } from "./quaternion.ts";

/** Where one member of a swarm is and how it looks. */
export type IuiSwarmPlace = Omit<IuiSpaceNodeOptions, "name" | "visible" | "layer"> & { fill?: string };

export interface IuiSwarmMember {
  readonly matrix: IuiMatrix4;
  readonly opacity: number;
  /** Colour of its own, or `null` for that of the swarm. */
  readonly fill: string | null;
}

export interface IuiSwarmOptions extends IuiMeshOptions {
  count?: number;
  place?: (index: number, count: number, time: number) => IuiSwarmPlace;
  time?: number;
}

/**
 * Many copies of one solid, drawn together. With WebGL, ten thousand cost about as much as one.
 * Every layout fits as `place`. Animate `time` and use it in `place` to make them move.
 */
export class IuiSwarm extends IuiMesh {
  declare count: number;
  declare place: (index: number, count: number, time: number) => IuiSwarmPlace;
  /** Handed on to `place`. Counts in whatever unit suits. */
  declare time: number;
  #members: readonly IuiSwarmMember[] | null = null;

  constructor(options: IuiSwarmOptions = {}) {
    super();
    this.assign(options);
  }

  override changed(impact: "place" | "shape" | "paint" = "shape"): void {
    if (impact === "shape" && #members in this) this.#members = null;
    super.changed(impact);
  }

  get members(): readonly IuiSwarmMember[] {
    return (this.#members ??= this.#work());
  }

  #work(): IuiSwarmMember[] {
    const { count, place, time } = this;
    if (!Number.isInteger(count) || count < 0) throw new IuiError("invalid-argument", `a swarm needs a whole number of members, not ${count}`);
    return Array.from({ length: count }, (_, i) => {
      const { x = 0, y = 0, z = 0, rotateX = 0, rotateY = 0, rotateZ = 0, orientation, scale = 1, scaleX = scale, scaleY = scale, scaleZ = scale, opacity = 1, fill = null } = place(i, count, time);
      return {
        matrix: iuiMatrix4Compose({ x, y, z }, orientation ?? iuiQuatFromAngles(rotateX, rotateY, rotateZ), { x: scaleX, y: scaleY, z: scaleZ }),
        opacity: Math.min(1, Math.max(0, opacity)),
        fill,
      };
    });
  }
}
iuiDefineProps(IuiSwarm, "shape", { count: 0, place: () => ({}), time: 0 });
