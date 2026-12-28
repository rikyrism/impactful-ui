import type { IuiPoint } from "../core/matrix.ts";
import type { IuiCamera } from "./camera.ts";
import type { IuiSpaceGroup, IuiSpaceNode } from "./node.ts";
import { type IuiSpaceHit, iuiPickSpace } from "./pick.ts";

export type IuiSpaceEventType = "enter" | "leave" | "move" | "down" | "up" | "click";

export interface IuiSpaceEvent {
  readonly type: IuiSpaceEventType;
  /** Node that was met. `current` is the one whose listener runs, which may be a group around it. */
  readonly target: IuiSpaceNode;
  current: IuiSpaceNode;
  /** Where the surface was met, or `null` once the pointer has left it. */
  readonly hit: IuiSpaceHit | null;
  readonly source: Event | undefined;
  /** Keeps the event from reaching outer groups. */
  stop(): void;
}

export type IuiSpaceEvents = Record<IuiSpaceEventType, IuiSpaceEvent>;

const lineage = (node: IuiSpaceNode | null | undefined): IuiSpaceNode[] => {
  const path: IuiSpaceNode[] = [];
  for (let at = node; at; at = at.parent) path.push(at);
  return path;
};

function anyoneListens(group: IuiSpaceGroup): boolean {
  return group.listening || group.children.some((child) => ("children" in child ? anyoneListens(child as IuiSpaceGroup) : child.listening));
}

/** Tells nodes in space about the pointer. Positions count from the middle of the view. */
export class SpacePointer {
  readonly #world: IuiSpaceGroup;
  readonly #camera: IuiCamera;
  readonly #sprites: boolean;
  #hovered: IuiSpaceNode[] = [];
  #pressed: { node: IuiSpaceNode | null; at: IuiPoint } | null = null;

  constructor(world: IuiSpaceGroup, camera: IuiCamera, sprites: boolean) {
    this.#world = world;
    this.#camera = camera;
    this.#sprites = sprites;
  }

  handle(type: "move" | "down" | "up" | "leave" | "cancel", at: IuiPoint, source?: Event): void {
    // Looking costs time, so it is done only when somebody wants to know.
    if (this.#hovered.length === 0 && !this.#pressed && !anyoneListens(this.#world)) return;
    const hit = type === "leave" || type === "cancel" ? null : iuiPickSpace(this.#world, this.#camera, at, { sprites: this.#sprites });
    const next = lineage(hit?.node);
    const before = this.#hovered;
    this.#hovered = next;
    for (const node of before) if (!next.includes(node)) this.#send("leave", node, [node], hit, source);
    for (const node of [...next].reverse()) if (!before.includes(node)) this.#send("enter", node, [node], hit, source);
    if (type === "leave" || type === "cancel") {
      if (type === "cancel") this.#pressed = null;
      return;
    }
    if (hit) this.#send(type, hit.node, next, hit, source);
    if (type === "down") this.#pressed = { node: hit?.node ?? null, at };
    if (type !== "up") return;
    const pressed = this.#pressed;
    this.#pressed = null;
    // Turning the scene with the pointer is not a click on what happens to be below.
    if (hit && pressed?.node === hit.node && Math.hypot(at.x - pressed.at.x, at.y - pressed.at.y) < 6) this.#send("click", hit.node, next, hit, source);
  }

  #send(type: IuiSpaceEventType, target: IuiSpaceNode, route: readonly IuiSpaceNode[], hit: IuiSpaceHit | null, source: Event | undefined): void {
    let stopped = false;
    const event: IuiSpaceEvent = { type, target, current: target, hit, source, stop: () => void (stopped = true) };
    for (const node of route) {
      event.current = node;
      node.emit(type, event);
      if (stopped) return;
    }
  }
}
