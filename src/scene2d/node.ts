import { IuiError } from "../core/errors.ts";
import { type IuiUnsubscribe, IuiEmitter } from "../core/events.ts";
import {
  type IuiBox,
  type IuiMatrix,
  type IuiPoint,
  iuiBoxUnion,
  iuiMatrixApply,
  iuiMatrixApplyBox,
  iuiMatrixCompose,
  iuiMatrixInvert,
  iuiMatrixMultiply,
} from "../core/matrix.ts";
import { type IuiImpact, IUI_VALUES, iuiAssignProps, iuiDefineProps } from "../core/props.ts";
import type { IuiPath } from "../vector/path.ts";
import { type IuiFilter, type IuiShadow, iuiParseFilter, iuiReadShadow } from "./filter.ts";
import type { IuiPointerEvents } from "./pointer.ts";
import { type IuiAccess, type IuiBlend, type IuiMaskMode, type IuiSurface, iuiWithGroup } from "./surface.ts";

export interface IuiNodeOptions {
  name?: string;
  x?: number;
  y?: number;
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
  /** Shorthand for both scales. */
  scale?: number;
  skew?: number;
  originX?: number;
  originY?: number;
  opacity?: number;
  visible?: boolean;
  blend?: IuiBlend;
  clip?: IuiPath | null;
  mask?: IuiNode | null;
  maskMode?: IuiMaskMode;
  blur?: number;
  shadow?: IuiShadow | string | null;
  filter?: string;
  interactive?: boolean;
  cursor?: string;
  label?: string;
  role?: string;
  aria?: Readonly<Record<string, string | number | boolean>> | null;
}

const NO_FILTERS: readonly IuiFilter[] = Object.freeze([]);

/**
 * Base of everything that can stand in a scene. Concrete classes call `assign` in their
 * own constructor, once their private state exists.
 */
export abstract class IuiNode {
  declare x: number;
  declare y: number;
  /** Degrees, clockwise. */
  declare rotation: number;
  declare scaleX: number;
  declare scaleY: number;
  declare skew: number;
  /** Local point that rotation and scale keep in place. */
  declare originX: number;
  declare originY: number;
  declare opacity: number;
  declare visible: boolean;
  declare blend: IuiBlend;
  /** Cuts the content to an outline in local coordinates. */
  declare clip: IuiPath | null;
  /**
   * Shows the node only where another one is painted. The other node lies in the same
   * coordinates as the content and must not be part of the scene itself.
   */
  declare mask: IuiNode | null;
  /** Whether the opacity or the brightness of the mask counts, or the opposite. */
  declare maskMode: IuiMaskMode;
  /** Softness in local units. */
  declare blur: number;
  /** Shadow of everything that is painted, as in CSS: `"0 4px 12px #0004"`. Boxes and hits leave it out. */
  declare shadow: IuiShadow | string | null;
  /** Colour changes and more in CSS notation: `"saturate(0.4) brightness(1.1)"`. Runs before blur and shadow. */
  declare filter: string;
  /** Whether pointers can hit this node and its children. */
  declare interactive: boolean;
  declare cursor: string;
  /**
   * What this is, for people who cannot see it. With a label, a node on a mounted stage is
   * announced by screen readers, and it takes the keyboard focus if it listens to `click` or `key`.
   */
  declare label: string;
  /** ARIA role. Left empty, it is a button when it can be pressed and a picture otherwise. */
  declare role: string;
  /** States such as `{ checked: true }`, without the `aria-` in front. */
  declare aria: Readonly<Record<string, string | number | boolean>> | null;

  name = "";
  readonly [IUI_VALUES]: Record<string, unknown> = {};
  #parent: IuiGroup | null = null;
  #cover: IuiNode | null = null;
  readonly #covers = new Set<IuiNode>();
  #matrix: IuiMatrix | null = null;
  #events: IuiEmitter<IuiPointerEvents> | null = null;
  #filters: { filter: string; blur: number; shadow: unknown; list: IuiFilter[] } | null = null;

  /** Sets several properties at once. */
  assign(options: Record<string, unknown> | IuiNodeOptions): this {
    const { scale, ...rest } = options as Record<string, unknown>;
    if (scale !== undefined) this.scale = scale as number;
    iuiAssignProps(this, rest);
    return this;
  }

  get scale(): number {
    return this.scaleX;
  }

  set scale(value: number) {
    this.scaleX = value;
    this.scaleY = value;
  }

  get parent(): IuiGroup | null {
    return this.#parent;
  }

  /** Maps local coordinates to those of the parent. */
  get matrix(): IuiMatrix {
    return (this.#matrix ??= iuiMatrixCompose(this));
  }

  /** Maps local coordinates to those of the scene. */
  get worldMatrix(): IuiMatrix {
    let matrix = this.matrix;
    for (let node = this.#parent; node; node = node.#parent) matrix = iuiMatrixMultiply(node.matrix, matrix);
    return matrix;
  }

  toWorld(point: IuiPoint): IuiPoint {
    return iuiMatrixApply(this.worldMatrix, point);
  }

  /** `null` when the node is squashed flat, since then no answer exists. */
  toLocal(point: IuiPoint): IuiPoint | null {
    const back = iuiMatrixInvert(this.worldMatrix);
    return back && iuiMatrixApply(back, point);
  }

  /** Moves the node so that its origin lands on a scene position. Does nothing under a flat parent. */
  moveToWorld(point: IuiPoint): void {
    const local = this.#parent ? this.#parent.toLocal(point) : point;
    if (!local) return;
    this.x = local.x - this.originX;
    this.y = local.y - this.originY;
  }

  /** Box around everything it paints, in its own coordinates. */
  abstract localBounds(): IuiBox | null;

  bounds(): IuiBox | null {
    const box = this.localBounds();
    return box && iuiMatrixApplyBox(this.matrix, box);
  }

  worldBounds(): IuiBox | null {
    const box = this.localBounds();
    return box && iuiMatrixApplyBox(this.worldMatrix, box);
  }

  /** Whether a local point touches what is painted. */
  abstract hits(point: IuiPoint): boolean;

  /** Paints the content in local coordinates. */
  protected abstract paint(surface: IuiSurface): void;

  /** How many overlapping parts it paints. More than one needs care when fading. */
  abstract get layers(): number;

  /** True when something inside is blended with what lies below it. */
  get blends(): boolean {
    return false;
  }

  /** Whether someone listens to an event on this very node. */
  listens(type: keyof IuiPointerEvents): boolean {
    return (this.#events?.count(type) ?? 0) > 0;
  }

  /** How the node is described to people who do not see it, or `null` without a label. */
  get access(): IuiAccess | null {
    const { label, role, aria } = this;
    if (label === "") return null;
    const focusable = this.listens("click") || this.listens("key");
    return { node: this, label, role: role || (focusable ? "button" : "img"), aria: aria ?? {}, focusable };
  }

  /** Everything that `filter`, `blur` and `shadow` ask for, in the order in which it is applied. */
  get filters(): readonly IuiFilter[] {
    const { filter, blur, shadow } = this;
    if (filter === "" && blur === 0 && shadow === null) return NO_FILTERS;
    const known = this.#filters;
    // A shadow given as an object may have been changed in place.
    if (known && known.filter === filter && known.blur === blur && known.shadow === shadow && typeof shadow !== "object") return known.list;
    const list = [...iuiParseFilter(filter), ...(blur > 0 ? [{ type: "blur", radius: blur } as const] : []), ...(shadow === null ? [] : [iuiReadShadow(shadow)])];
    this.#filters = { filter, blur, shadow, list };
    return list;
  }

  draw(surface: IuiSurface): void {
    const { opacity, blend, clip, mask, maskMode: mode } = this;
    if (!this.visible || opacity <= 0) return;
    const state = { matrix: this.matrix, opacity, blend, clip: clip && { path: clip }, mask: mask && { mode, draw: (onto: IuiSurface) => mask.draw(onto) }, isolate: this.layers > 1, blends: this.blends, filters: this.filters, ...(this.label === "" ? {} : { access: this.access }) };
    iuiWithGroup(surface, state, () => this.paint(surface));
  }

  /** Marks the node as changed. Properties do this on their own; call it after changing data in place. */
  changed(impact: IuiImpact = "shape"): void {
    if (impact === "place") this.#matrix = null;
    // Called once before the fields exist, by the base class.
    if (#covers in this && this.mask !== this.#cover) this.#swapCover();
    for (let node: IuiNode | null = this; node; node = node.#parent) {
      node.onDescendantChange(this);
      // What serves as a mask is seen through the nodes that it covers.
      if (#covers in node) for (const covered of node.#covers) covered.changed("paint");
    }
  }

  #swapCover(): void {
    const { mask } = this;
    for (let node = mask; node; node = node.mask) {
      for (let owner: IuiNode | null = this; owner; owner = owner.#parent) {
        if (node !== owner) continue;
        this.mask = this.#cover;
        throw new IuiError("invalid-argument", "a node cannot be masked by itself or by what it is part of");
      }
    }
    if (this.#cover) this.#cover.#covers.delete(this);
    this.#cover = mask;
    if (mask) mask.#covers.add(this);
  }

  /** Hook for owners such as a stage. */
  protected onDescendantChange(_node: IuiNode): void {}

  /** Removes the node from its parent. */
  remove(): this {
    const parent = this.#parent;
    if (!parent) return this;
    this.#parent = null;
    parent.dropChild(this);
    return this;
  }

  /** @internal */
  adopt(parent: IuiGroup): void {
    for (let node: IuiNode | null = parent; node; node = node.#parent) {
      if (node === this) throw new IuiError("cycle", "a node cannot be placed inside itself");
    }
    this.remove();
    this.#parent = parent;
  }

  on<K extends keyof IuiPointerEvents>(type: K, listener: (event: IuiPointerEvents[K]) => void): IuiUnsubscribe {
    this.#events ??= new IuiEmitter();
    const stop = this.#events.on(type, listener);
    // Whether it can be pressed is part of its description.
    if (this.label !== "") this.changed("paint");
    return stop;
  }

  emit<K extends keyof IuiPointerEvents>(type: K, event: IuiPointerEvents[K]): void {
    this.#events?.emit(type, event);
  }
}

iuiDefineProps(IuiNode, "place", {
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  skew: 0,
  originX: 0,
  originY: 0,
});
iuiDefineProps(IuiNode, "paint", {
  opacity: 1,
  visible: true,
  blend: "normal",
  clip: null,
  mask: null,
  maskMode: "alpha",
  blur: 0,
  shadow: null,
  filter: "",
  interactive: true,
  cursor: "",
  label: "",
  role: "",
  aria: null,
});

export class IuiGroup extends IuiNode {
  #children: IuiNode[] = [];

  constructor(options: IuiNodeOptions & { children?: readonly IuiNode[] } = {}) {
    const { children, ...rest } = options;
    super();
    this.assign(rest);
    if (children) this.add(...children);
  }

  /** Bottom to top. */
  get children(): readonly IuiNode[] {
    return this.#children;
  }

  get layers(): number {
    return this.#children.reduce((sum, child) => sum + (child.visible ? child.layers : 0), 0);
  }

  /** Places nodes on top. A node that was elsewhere moves here. */
  add(...nodes: readonly IuiNode[]): this {
    for (const node of nodes) this.insert(node, this.#children.length);
    return this;
  }

  insert(node: IuiNode, index: number): this {
    const from = node.parent === this ? this.#children.indexOf(node) : -1;
    node.adopt(this);
    const at = Math.min(Math.max(0, from >= 0 && from < index ? index - 1 : index), this.#children.length);
    this.#children = [...this.#children.slice(0, at), node, ...this.#children.slice(at)];
    this.changed();
    return this;
  }

  clear(): this {
    for (const child of this.#children) child.remove();
    return this;
  }

  /** @internal */
  dropChild(node: IuiNode): void {
    this.#children = this.#children.filter((child) => child !== node);
    this.changed();
  }

  /** First match below this group, by name or by test. */
  find(match: string | ((node: IuiNode) => boolean)): IuiNode | null {
    const test = typeof match === "string" ? (node: IuiNode) => node.name === match : match;
    for (const child of this.#children) {
      if (test(child)) return child;
      const inner = child instanceof IuiGroup ? child.find(test) : null;
      if (inner) return inner;
    }
    return null;
  }

  localBounds(): IuiBox | null {
    let box: IuiBox | null = null;
    for (const child of this.#children) if (child.visible) box = iuiBoxUnion(box, child.bounds());
    const cut = this.clip?.bounds();
    if (!box || !cut) return box;
    const x = Math.max(box.x, cut.x);
    const y = Math.max(box.y, cut.y);
    const width = Math.min(box.x + box.width, cut.x + cut.width) - x;
    const height = Math.min(box.y + box.height, cut.y + cut.height) - y;
    return width >= 0 && height >= 0 ? { x, y, width, height } : null;
  }

  override get blends(): boolean {
    return this.#children.some((child) => child.visible && (child.blend !== "normal" || child.blends));
  }

  hits(point: IuiPoint): boolean {
    return this.pick(point) !== null;
  }

  /** Topmost interactive node at a local point. */
  pick(point: IuiPoint): IuiNode | null {
    if (this.clip && !this.clip.contains(point)) return null;
    for (let i = this.#children.length - 1; i >= 0; i--) {
      const child = this.#children[i]!;
      if (!child.visible || !child.interactive || child.opacity <= 0) continue;
      const back = iuiMatrixInvert(child.matrix);
      if (!back) continue;
      const inner = iuiMatrixApply(back, point);
      if (child instanceof IuiGroup) {
        const found = child.pick(inner);
        if (found) return found;
      } else if ((!child.clip || child.clip.contains(inner)) && child.hits(inner)) return child;
    }
    return null;
  }

  protected paint(surface: IuiSurface): void {
    for (const child of this.#children) child.draw(surface);
  }
}
