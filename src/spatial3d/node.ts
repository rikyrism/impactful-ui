import { IuiError } from "../core/errors.ts";
import { IuiEmitter } from "../core/events.ts";
import { type IuiImpact, type IuiReactive, IUI_VALUES, iuiAssignProps, iuiDefineProps } from "../core/props.ts";
import { IuiGroup, type IuiNode } from "../scene2d/node.ts";
import type { IuiImageSource } from "../scene2d/surface.ts";
import type { IuiGeometry } from "./geometry.ts";
import { IUI_IDENTITY4, type IuiMatrix4, iuiMatrix4Compose, iuiMatrix4Multiply } from "./matrix4.ts";
import { type IuiQuat, iuiQuatFromAngles } from "./quaternion.ts";
import type { IuiSpaceEvents } from "./space-pointer.ts";
import type { IuiVec3 } from "./vector3.ts";

export interface IuiSpaceNodeOptions {
  name?: string;
  x?: number;
  y?: number;
  z?: number;
  /** Degrees, combined as in CSS `rotateX() rotateY() rotateZ()`. */
  rotateX?: number;
  rotateY?: number;
  rotateZ?: number;
  /** Replaces the three angles. */
  orientation?: IuiQuat | null;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  opacity?: number;
  visible?: boolean;
  /** Higher layers always cover lower ones, whatever their depth. */
  layer?: number;
}

/** Something placed in space. */
export class IuiSpaceNode implements IuiReactive {
  declare x: number;
  declare y: number;
  declare z: number;
  declare rotateX: number;
  declare rotateY: number;
  declare rotateZ: number;
  declare orientation: IuiQuat | null;
  declare scaleX: number;
  declare scaleY: number;
  declare scaleZ: number;
  declare opacity: number;
  declare visible: boolean;
  declare layer: number;
  name = "";
  readonly [IUI_VALUES]: Record<string, unknown> = {};
  #parent: IuiSpaceGroup | null = null;
  #matrix: IuiMatrix4 | null = null;
  #events: IuiEmitter<IuiSpaceEvents> | null = null;

  constructor(options: IuiSpaceNodeOptions = {}) {
    if (new.target === IuiSpaceNode) this.assign(options);
  }

  assign(options: object): this {
    iuiAssignProps(this, options);
    return this;
  }

  get scale(): number {
    return this.scaleX;
  }

  set scale(value: number) {
    this.scaleX = value;
    this.scaleY = value;
    this.scaleZ = value;
  }

  get parent(): IuiSpaceGroup | null {
    return this.#parent;
  }

  get matrix(): IuiMatrix4 {
    return (this.#matrix ??= iuiMatrix4Compose(
      this,
      this.orientation ?? iuiQuatFromAngles(this.rotateX, this.rotateY, this.rotateZ),
      { x: this.scaleX, y: this.scaleY, z: this.scaleZ },
    ));
  }

  get worldMatrix(): IuiMatrix4 {
    let matrix = this.matrix;
    for (let node = this.#parent; node; node = node.#parent) matrix = iuiMatrix4Multiply(node.matrix, matrix);
    return matrix;
  }

  changed(impact: IuiImpact = "shape"): void {
    if (impact === "place") this.#matrix = null;
    for (let node: IuiSpaceNode | null = this; node; node = node.#parent) node.onDescendantChange();
  }

  /**
   * Listens to the pointer, wherever the node is shown: in a view on a mounted stage or on a
   * WebGL canvas. Events also reach the groups around the node.
   */
  on<K extends keyof IuiSpaceEvents>(type: K, listener: (event: IuiSpaceEvents[K]) => void): () => void {
    return (this.#events ??= new IuiEmitter()).on(type, listener);
  }

  /** @internal */
  emit<K extends keyof IuiSpaceEvents>(type: K, event: IuiSpaceEvents[K]): void {
    this.#events?.emit(type, event);
  }

  /** @internal */
  get listening(): boolean {
    const events = this.#events;
    return events !== null && (["enter", "leave", "move", "down", "up", "click"] as const).some((type) => events.count(type) > 0);
  }

  /** Hook for whoever draws the tree. */
  protected onDescendantChange(): void {}

  remove(): this {
    const parent = this.#parent;
    this.#parent = null;
    parent?.dropChild(this);
    return this;
  }

  /** @internal */
  adopt(parent: IuiSpaceGroup): void {
    for (let node: IuiSpaceNode | null = parent; node; node = node.#parent) {
      if (node === this) throw new IuiError("cycle", "a node cannot be placed inside itself");
    }
    this.remove();
    this.#parent = parent;
  }
}
iuiDefineProps(IuiSpaceNode, "place", {
  x: 0,
  y: 0,
  z: 0,
  rotateX: 0,
  rotateY: 0,
  rotateZ: 0,
  orientation: null,
  scaleX: 1,
  scaleY: 1,
  scaleZ: 1,
});
iuiDefineProps(IuiSpaceNode, "paint", { opacity: 1, visible: true, layer: 0 });

export class IuiSpaceGroup extends IuiSpaceNode {
  #children: IuiSpaceNode[] = [];

  constructor(options: IuiSpaceNodeOptions & { children?: readonly IuiSpaceNode[] } = {}) {
    super();
    const { children = [], ...rest } = options;
    this.assign(rest);
    this.add(...children);
  }

  get children(): readonly IuiSpaceNode[] {
    return this.#children;
  }

  add(...nodes: readonly IuiSpaceNode[]): this {
    for (const node of nodes) {
      node.adopt(this);
      this.#children = [...this.#children, node];
    }
    this.changed();
    return this;
  }

  clear(): this {
    for (const child of this.#children) child.remove();
    return this;
  }

  /** @internal */
  dropChild(node: IuiSpaceNode): void {
    this.#children = this.#children.filter((child) => child !== node);
    this.changed();
  }

  /** Calls `visit` for every visible node below with its placement, opacity and layer. */
  walk(
    visit: (node: IuiSpaceNode, world: IuiMatrix4, opacity: number, layer: number) => void,
    world: IuiMatrix4 = IUI_IDENTITY4,
    opacity = 1,
    layer = 0,
  ): void {
    for (const child of this.#children) {
      const alpha = opacity * Math.min(1, Math.max(0, child.opacity));
      if (!child.visible || alpha <= 0) continue;
      const matrix = iuiMatrix4Multiply(world, child.matrix);
      visit(child, matrix, alpha, layer + child.layer);
      if (child instanceof IuiSpaceGroup) child.walk(visit, matrix, alpha, layer + child.layer);
    }
  }
}

export interface IuiMeshOptions extends IuiSpaceNodeOptions {
  geometry?: IuiGeometry;
  fill?: string | null;
  /** Colour of the edges. */
  stroke?: string | null;
  strokeWidth?: number;
  /**
   * Picture laid over the fill, which shows through where the picture is clear. Needs a
   * geometry with `spots`, which all built-in ones have.
   */
  texture?: IuiImageSource | null;
  /** Shades faces by their angle to the light. */
  lit?: boolean;
}

export class IuiMesh extends IuiSpaceNode {
  declare geometry: IuiGeometry;
  declare fill: string | null;
  declare stroke: string | null;
  declare strokeWidth: number;
  declare texture: IuiImageSource | null;
  declare lit: boolean;

  constructor(options: IuiMeshOptions = {}) {
    super();
    this.assign(options);
  }
}
iuiDefineProps(IuiMesh, "shape", { geometry: { points: [], faces: [], solid: false } });
iuiDefineProps(IuiMesh, "paint", { fill: "#94a3b8", stroke: null, strokeWidth: 1, texture: null, lit: true });

/** Line through points in space. */
export class IuiSpaceLine extends IuiSpaceNode {
  declare points: readonly IuiVec3[];
  declare stroke: string;
  /** Width in px on screen, the same at every depth. */
  declare strokeWidth: number;

  constructor(options: IuiSpaceNodeOptions & { points?: readonly IuiVec3[]; stroke?: string; strokeWidth?: number } = {}) {
    super();
    this.assign(options);
  }
}
iuiDefineProps(IuiSpaceLine, "shape", { points: Object.freeze([]) as readonly IuiVec3[] });
iuiDefineProps(IuiSpaceLine, "paint", { stroke: "#000", strokeWidth: 1 });

class SpriteContent extends IuiGroup {
  readonly #notify: () => void;

  constructor(notify: () => void) {
    super();
    this.#notify = notify;
  }

  protected override onDescendantChange(): void {
    // The base class reports changes while it is still being constructed.
    if (#notify in this) this.#notify();
  }
}

/** Flat drawing that always faces the viewer, such as a label or a dot. */
export class IuiSprite extends IuiSpaceNode {
  /** Whether it shrinks with distance. */
  declare sized: boolean;
  readonly content: IuiGroup = new SpriteContent(() => this.changed("paint"));

  constructor(options: IuiSpaceNodeOptions & { content?: IuiNode; sized?: boolean } = {}) {
    super();
    const { content, ...rest } = options;
    this.assign(rest);
    if (content) this.content.add(content);
  }
}
iuiDefineProps(IuiSprite, "paint", { sized: true });

