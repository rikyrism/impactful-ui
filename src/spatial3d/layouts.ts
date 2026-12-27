import { IuiRandom } from "../core/random.ts";
import type { IuiSpaceNodeOptions } from "./node.ts";

/** Placement for one of `count` items. Pure, so a timeline can move items from one layout to another. */
export type IuiSpaceLayout = (index: number, count: number) => Required<Pick<IuiSpaceNodeOptions, "x" | "y" | "z" | "rotateX" | "rotateY" | "rotateZ">>;

const at = (x: number, y: number, z: number, rotateX = 0, rotateY = 0) => ({ x, y, z, rotateX, rotateY, rotateZ: 0 });

/** Items on a wheel, facing outward. The front one stays at depth zero. */
export function iuiRingLayout(itemWidth: number, options: { gap?: number; turn?: number } = {}): IuiSpaceLayout {
  const { gap = 0, turn = 0 } = options;
  return (index, count) => {
    const radius = count < 3 ? itemWidth / 2 : (itemWidth + gap) / (2 * Math.tan(Math.PI / count));
    const angle = (index / count) * 360 + turn;
    const radians = (angle * Math.PI) / 180;
    return at(Math.sin(radians) * radius, 0, (Math.cos(radians) - 1) * radius, 0, angle);
  };
}

export function iuiGridLayout(columns: number, stepX: number, stepY: number): IuiSpaceLayout {
  return (index, count) => {
    const rows = Math.ceil(count / columns);
    const across = Math.min(columns, count);
    return at(((index % columns) - (across - 1) / 2) * stepX, (Math.floor(index / columns) - (rows - 1) / 2) * stepY, 0);
  };
}

/** Pile of cards going back in depth. */
export function iuiStackLayout(step: { x?: number; y?: number; z?: number }): IuiSpaceLayout {
  const { x = 0, y = 0, z = -40 } = step;
  return (index) => at(index * x, index * y, index * z);
}

/** One item in front, its neighbours turned to the side. `current` may lie between two items. */
export function iuiFlowLayout(current: number, options: { spread?: number; side?: number; tilt?: number; depth?: number } = {}): IuiSpaceLayout {
  const { spread = 60, side = 140, tilt = 55, depth = 120 } = options;
  return (index) => {
    const gap = index - current;
    const near = Math.max(-1, Math.min(1, gap));
    return at(near * side + (gap - near) * spread, 0, -Math.abs(near) * depth, 0, -near * tilt || 0);
  };
}

/** Even spread over a ball, each item facing outward. */
export function iuiBallLayout(radius: number): IuiSpaceLayout {
  return (index, count) => {
    const height = count === 1 ? 0 : 1 - (2 * (index + 0.5)) / count;
    const turn = index * 180 * (3 - Math.sqrt(5));
    const radians = (turn * Math.PI) / 180;
    const ring = Math.sqrt(1 - height * height);
    const tilt = (Math.asin(height) * 180) / Math.PI;
    // With x turned last, sideways lean comes from y alone and the rest from x.
    const direction = { x: Math.sin(radians) * ring, y: -height, z: Math.cos(radians) * ring };
    const rotateY = (Math.asin(direction.x) * 180) / Math.PI;
    const rotateX = Math.abs(direction.x) > 0.999999 ? tilt : (Math.atan2(-direction.y, direction.z) * 180) / Math.PI;
    return at(direction.x * radius, direction.y * radius, direction.z * radius, rotateX, rotateY);
  };
}

/** Random places inside a box, the same every time for the same seed. */
export function iuiScatterLayout(size: { x: number; y: number; z: number }, seed: number | string = 1): IuiSpaceLayout {
  const places: { x: number; y: number; z: number }[] = [];
  const random = new IuiRandom(seed);
  return (index) => {
    while (places.length <= index) {
      const spot = () => random.range(-0.5, 0.5);
      places.push({ x: spot() * size.x, y: spot() * size.y, z: spot() * size.z });
    }
    const { x, y, z } = places[index]!;
    return at(x, y, z);
  };
}
