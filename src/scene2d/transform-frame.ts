import { iuiShortestTurn } from "../core/math.ts";
import { IUI_IDENTITY, type IuiBox, type IuiMatrix, type IuiPoint, iuiBoxUnion, iuiMatrixApply, iuiMatrixDecompose, iuiMatrixInvert, iuiMatrixMultiply } from "../core/matrix.ts";
import { IuiGroup, type IuiNode } from "./node.ts";
import type { IuiPointerEvent } from "./pointer.ts";
import { IuiEllipse, IuiPathShape, IuiRect, IuiShape } from "./shapes.ts";
import type { IuiStage } from "./stage.ts";
import type { IuiSurface } from "./surface.ts";

/** Places a node so that it maps its own coordinates to those of the scene like `world` does. */
export function iuiSetWorldMatrix(node: IuiNode, world: IuiMatrix): void {
  const back = node.parent ? iuiMatrixInvert(node.parent.worldMatrix) : IUI_IDENTITY;
  if (!back) return;
  const local = iuiMatrixMultiply(back, world);
  let { rotation, scaleX, scaleY } = iuiMatrixDecompose(local);
  const { skew } = iuiMatrixDecompose(local);
  // The same placement can be written in two ways. The one closer to the present one is kept.
  if (node.scaleX < 0) [rotation, scaleX, scaleY] = [rotation + 180, -scaleX, -scaleY];
  const { originX, originY } = node;
  const [a, b, c, d, e, f] = local;
  node.assign({
    rotation: node.rotation + iuiShortestTurn(node.rotation, rotation),
    scaleX,
    scaleY,
    skew,
    x: e - originX + a * originX + c * originY,
    y: f - originY + b * originX + d * originY,
  });
}

/** Box that a frame is drawn around: the outline itself, without the width of its line. */
const contentBox = (node: IuiNode): IuiBox | null => (node instanceof IuiShape ? node.outline.bounds() : node.localBounds());

/** Handles by their place on the frame, from 0 to 1 in both directions. */
const HANDLES = [
  { name: "top left", x: 0, y: 0 },
  { name: "top", x: 0.5, y: 0 },
  { name: "top right", x: 1, y: 0 },
  { name: "right", x: 1, y: 0.5 },
  { name: "bottom right", x: 1, y: 1 },
  { name: "bottom", x: 0.5, y: 1 },
  { name: "bottom left", x: 0, y: 1 },
  { name: "left", x: 0, y: 0.5 },
] as const;
const CURSORS = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"] as const;

export interface IuiTransformFrameOptions {
  /** `size` changes width and height of a single node that has them, which keeps lines and corners as they are. */
  resize?: "scale" | "size" | "none";
  rotate?: boolean;
  /** Moves the nodes when the inside of the frame is dragged. */
  move?: boolean;
  /** Always keeps the proportions. Otherwise only while Shift is held. */
  keepRatio?: boolean;
  /** Smallest width and height on screen. */
  minSize?: number;
  /** Steps in degrees that a rotation snaps to while Shift is held. */
  snapAngle?: number;
  color?: string;
  /** Size of the handles. */
  handleSize?: number;
  /** Text that names a handle for screen readers. */
  name?: (handle: string) => string;
  onStart?: () => void;
  onChange?: () => void;
  onEnd?: () => void;
}

interface Hold {
  id: number;
  at: IuiPoint;
  matrix: IuiMatrix;
  box: IuiBox;
  /** Where every node was when the drag began. */
  worlds: IuiMatrix[];
  sizes: { width: number; height: number } | null;
  apply(at: IuiPoint, keys: { shift: boolean; alt: boolean }): void;
}

/**
 * Frame with handles for resizing, turning and moving one node or several together. Add it on
 * top of the stage and tell it what to hold. Shift keeps proportions and snaps angles, Alt
 * resizes from the middle, and the arrow keys work on a focused handle.
 */
export class IuiTransformFrame extends IuiGroup {
  readonly #stage: IuiStage;
  readonly #options: IuiTransformFrameOptions;
  readonly #body: IuiPathShape;
  readonly #handles: IuiRect[];
  readonly #turner: IuiEllipse;
  readonly #stem: IuiPathShape;
  #targets: readonly IuiNode[] = [];
  #hold: Hold | null = null;
  #ready = false;

  constructor(stage: IuiStage, options: IuiTransformFrameOptions = {}) {
    super();
    this.#stage = stage;
    this.#options = options;
    const { color = "#2563eb", handleSize = 9, resize = "scale", rotate = true, move = true } = options;
    const name = options.name ?? ((handle: string) => (handle === "rotate" ? "Rotate" : `Resize, ${handle}`));
    this.#body = new IuiPathShape({ stroke: color, strokeWidth: 1, fill: move ? "rgb(0 0 0 / 0)" : null, interactive: move, cursor: "move" });
    this.#stem = new IuiPathShape({ stroke: color, strokeWidth: 1, interactive: false, visible: rotate });
    this.#handles = HANDLES.map(
      (handle) =>
        new IuiRect({ width: handleSize, height: handleSize, originX: handleSize / 2, originY: handleSize / 2, radius: 2, fill: "#fff", stroke: color, strokeWidth: 1.5, hitSlop: 6, label: name(handle.name), visible: resize !== "none" }),
    );
    this.#turner = new IuiEllipse({ radius: handleSize / 2 + 0.5, fill: "#fff", stroke: color, strokeWidth: 1.5, hitSlop: 8, cursor: "grab", label: name("rotate"), visible: rotate });
    this.add(this.#body, this.#stem, ...this.#handles, this.#turner);
    this.#listen(this.#body, (hold, at) => this.#transform(hold, [1, 0, 0, 1, at.x - hold.at.x, at.y - hold.at.y]));
    this.#handles.forEach((node, i) => this.#listen(node, (hold, at, keys) => this.#resize(hold, HANDLES[i]!, at, keys)));
    this.#listen(this.#turner, (hold, at, keys) => this.#turn(hold, at, keys));
    this.#ready = true;
  }

  get targets(): readonly IuiNode[] {
    return this.#targets;
  }

  /** Whether something is being resized, turned or moved right now. */
  get isActive(): boolean {
    return this.#hold !== null;
  }

  /** Holds other nodes from now on. Without any, the frame disappears. */
  attach(...nodes: readonly IuiNode[]): this {
    this.#hold = null;
    this.#targets = [...nodes];
    this.changed();
    return this;
  }

  override localBounds(): IuiBox | null {
    this.#place();
    return super.localBounds();
  }

  override pick(point: IuiPoint): IuiNode | null {
    this.#place();
    return super.pick(point);
  }

  protected override paint(surface: IuiSurface): void {
    this.#place();
    if (this.#targets.length > 0) super.paint(surface);
  }

  /** Coordinates of the frame: those of a single node, or those of the scene for several. */
  #measure(): { matrix: IuiMatrix; box: IuiBox } | null {
    const [only, ...more] = this.#targets;
    if (!only) return null;
    if (more.length === 0) {
      const box = contentBox(only);
      return box && { matrix: only.worldMatrix, box };
    }
    const box = this.#targets.reduce<IuiBox | null>((sum, node) => iuiBoxUnion(sum, node.worldBounds()), null);
    return box && { matrix: IUI_IDENTITY, box };
  }

  /** Follows the nodes, wherever something else has moved them. */
  #place(): void {
    if (!this.#ready) return;
    const seen = this.#measure();
    for (const child of this.children) child.interactive = seen !== null && (child !== this.#body || this.#options.move !== false) && child !== this.#stem;
    if (!seen) return;
    const back = iuiMatrixInvert(this.worldMatrix) ?? IUI_IDENTITY;
    const { matrix, box } = seen;
    const at = (x: number, y: number) => iuiMatrixApply(back, iuiMatrixApply(matrix, { x: box.x + box.width * x, y: box.y + box.height * y }));
    const [a, b, c, d] = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
    const text = (points: readonly IuiPoint[]) => `M${points.map(({ x, y }) => `${x} ${y}`).join("L")}`;
    this.#body.path = `${text([a, b, c, d])}Z`;
    const middle = at(0.5, 0.5);
    HANDLES.forEach((handle, i) => {
      const spot = at(handle.x, handle.y);
      const half = this.#handles[i]!.width / 2;
      const angle = Math.atan2(spot.y - middle.y, spot.x - middle.x);
      this.#handles[i]!.assign({
        x: spot.x - half,
        y: spot.y - half,
        rotation: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
        cursor: CURSORS[((Math.round((angle * 4) / Math.PI) % 4) + 4) % 4]!,
      });
    });
    const top = at(0.5, 0);
    const far = Math.hypot(top.x - middle.x, top.y - middle.y);
    // Straight up from the upper side, even when the frame has no height.
    const up = far > 1e-6 ? { x: (top.x - middle.x) / far, y: (top.y - middle.y) / far } : { x: 0, y: -1 };
    const grip = { x: top.x + up.x * 24, y: top.y + up.y * 24 };
    this.#turner.assign(grip);
    this.#stem.path = text([top, grip]);
  }

  #listen(node: IuiNode, apply: (hold: Hold, at: IuiPoint, keys: { shift: boolean; alt: boolean }) => void): void {
    const begin = (id: number, at: IuiPoint): Hold | null => {
      const seen = this.#measure();
      if (this.#hold || !seen) return null;
      const [only] = this.#targets as readonly (IuiNode & { width?: unknown; height?: unknown })[];
      const sized = this.#options.resize === "size" && this.#targets.length === 1 && typeof only!.width === "number" && typeof only!.height === "number";
      const hold: Hold = {
        id,
        at,
        ...seen,
        worlds: this.#targets.map((target) => target.worldMatrix),
        sizes: sized ? { width: only!.width as number, height: only!.height as number } : null,
        apply: (now, keys) => apply(hold, now, keys),
      };
      this.#hold = hold;
      this.#options.onStart?.();
      return hold;
    };
    const keysOf = ({ input }: IuiPointerEvent) => {
      const source = input.source as Partial<MouseEvent> | undefined;
      return { shift: source?.shiftKey === true, alt: source?.altKey === true };
    };
    const end = (event: IuiPointerEvent) => {
      if (this.#hold?.id !== event.input.id) return;
      this.#hold = null;
      this.#options.onEnd?.();
    };
    node.on("down", (event) => {
      if ((event.input.button ?? 0) !== 0 || !begin(event.input.id, { x: event.x, y: event.y })) return;
      this.#stage.pointer.capture(event.input.id, node);
      event.stop();
    });
    node.on("move", (event) => {
      if (this.#hold?.id !== event.input.id) return;
      this.#stage.pointer.markDragged(event.input.id);
      this.#hold.apply({ x: event.x, y: event.y }, keysOf(event));
      event.stop();
    });
    node.on("up", end);
    node.on("cancel", end);
    if (node === this.#body) return;
    node.on("key", (event) => {
      const source = event.input.source as KeyboardEvent | undefined;
      const steps: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const step = source && steps[source.key];
      if (!step) return;
      const from = node.toWorld({ x: node.originX, y: node.originY });
      const hold = begin(-1, from);
      if (!hold) return;
      const reach = source.shiftKey ? 1 : 8;
      hold.apply({ x: from.x + step[0] * reach, y: from.y + step[1] * reach }, { shift: false, alt: source.altKey });
      this.#hold = null;
      this.#options.onEnd?.();
      source.preventDefault();
      event.stop();
    });
  }

  /** Applies a change in scene coordinates to every node as it was in the beginning. */
  #transform(hold: Hold, change: IuiMatrix): void {
    this.#targets.forEach((node, i) => iuiSetWorldMatrix(node, iuiMatrixMultiply(change, hold.worlds[i]!)));
    this.#options.onChange?.();
  }

  #turn(hold: Hold, at: IuiPoint, { shift }: { shift: boolean }): void {
    const { matrix, box } = hold;
    const center = iuiMatrixApply(matrix, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    const angle = (point: IuiPoint) => (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI;
    let turn = angle(at) - angle(hold.at);
    if (shift) {
      const { snapAngle = 15 } = this.#options;
      const before = (Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI;
      if (snapAngle > 0) turn = Math.round((before + turn) / snapAngle) * snapAngle - before;
    }
    const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    this.#transform(hold, [cos, sin, -sin, cos, center.x - cos * center.x + sin * center.y, center.y - sin * center.x - cos * center.y]);
  }

  #resize(hold: Hold, handle: (typeof HANDLES)[number], at: IuiPoint, { shift, alt }: { shift: boolean; alt: boolean }): void {
    const { matrix, box } = hold;
    const back = iuiMatrixInvert(matrix);
    if (!back) return;
    const { minSize = 4, keepRatio = false } = this.#options;
    const [now, before] = [iuiMatrixApply(back, at), iuiMatrixApply(back, hold.at)];
    const fixed = alt ? { x: 0.5, y: 0.5 } : { x: 1 - handle.x, y: 1 - handle.y };
    const anchor = { x: box.x + box.width * fixed.x, y: box.y + box.height * fixed.y };
    const factor = (axis: "x" | "y", size: number, screen: number) => {
      const reach = (handle[axis] - fixed[axis]) * size;
      if (handle[axis] === 0.5 || Math.abs(reach) < 1e-9) return 1;
      return Math.max(Math.min(1, minSize / Math.max(1e-9, size * screen)), 1 + (now[axis] - before[axis]) / reach);
    };
    let x = factor("x", box.width, Math.hypot(matrix[0], matrix[1]));
    let y = factor("y", box.height, Math.hypot(matrix[2], matrix[3]));
    if (keepRatio || shift) {
      const both = handle.x === 0.5 ? y : handle.y === 0.5 ? x : Math.max(x, y);
      [x, y] = [both, both];
    }
    if (hold.sizes) {
      const [node] = this.#targets as readonly [IuiNode];
      iuiSetWorldMatrix(node, hold.worlds[0]!);
      const stays = iuiMatrixApply(node.matrix, anchor);
      node.assign({ width: hold.sizes.width * x, height: hold.sizes.height * y });
      const moved = iuiMatrixApply(node.matrix, { x: anchor.x * x, y: anchor.y * y });
      node.assign({ x: node.x + stays.x - moved.x, y: node.y + stays.y - moved.y });
      this.#options.onChange?.();
      return;
    }
    const scale: IuiMatrix = [x, 0, 0, y, anchor.x * (1 - x), anchor.y * (1 - y)];
    this.#transform(hold, iuiMatrixMultiply(matrix, iuiMatrixMultiply(scale, back)));
  }
}

