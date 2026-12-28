import { iuiClamp } from "../core/math.ts";
import type { IuiPoint } from "../core/matrix.ts";
import { IuiMover } from "../physics/mover.ts";
import { type IuiBounds, iuiNormalizeBounds, iuiRubberBand } from "../physics/bounds.ts";
import { IuiVelocityTracker } from "../physics/velocity.ts";
import type { IuiScheduler } from "../core/scheduler.ts";
import type { IuiNode } from "./node.ts";
import type { IuiStage } from "./stage.ts";

export interface IuiPointerInput {
  id: number;
  /** Position in scene coordinates. */
  x: number;
  y: number;
  /** Time in ms. */
  time: number;
  button?: number;
  source?: Event;
}

export class IuiPointerEvent {
  readonly type: keyof IuiPointerEvents;
  readonly target: IuiNode;
  readonly input: IuiPointerInput;
  /** Node whose listeners run right now. */
  current: IuiNode;
  stopped = false;

  constructor(type: keyof IuiPointerEvents, target: IuiNode, input: IuiPointerInput) {
    this.type = type;
    this.target = target;
    this.current = target;
    this.input = input;
  }

  get x(): number {
    return this.input.x;
  }

  get y(): number {
    return this.input.y;
  }

  /** Position in the coordinates of the node that listens. */
  get local(): IuiPoint | null {
    return this.current.toLocal(this.input);
  }

  /** Keeps the event from reaching outer nodes. */
  stop(): void {
    this.stopped = true;
  }
}

export interface IuiPointerEvents {
  down: IuiPointerEvent;
  move: IuiPointerEvent;
  up: IuiPointerEvent;
  /** Pressed and released on the same node without dragging. */
  click: IuiPointerEvent;
  /** Pointer came onto the node or one of its children. Does not travel outward. */
  enter: IuiPointerEvent;
  leave: IuiPointerEvent;
  /** The system took the pointer away. */
  cancel: IuiPointerEvent;
  /** Reached with the keyboard. Only nodes with a label can be. */
  focus: IuiPointerEvent;
  blur: IuiPointerEvent;
  /** A key was pressed while the node had the focus. Its `KeyboardEvent` is `event.input.source`. */
  key: IuiPointerEvent;
}

interface PointerState {
  hovered: IuiNode[];
  /** Node under the pointer when it went down, or `null` for the bare stage. */
  pressed: IuiNode | null;
  isDown: boolean;
  captured: IuiNode | null;
  origin: IuiPoint;
  dragged: boolean;
}

const lineage = (node: IuiNode | null): IuiNode[] => {
  const path: IuiNode[] = [];
  for (let at = node; at; at = at.parent) path.push(at);
  return path;
};

/** Turns raw pointer input into node events. Works without a browser, so it can be tested and replayed. */
export class IuiPointerRouter {
  #stage: IuiStage;
  #pointers = new Map<number, PointerState>();

  constructor(stage: IuiStage) {
    this.#stage = stage;
  }

  /** Sends all events of a pointer to one node until it is released. */
  capture(id: number, node: IuiNode): void {
    const state = this.#state(id);
    state.captured = node;
  }

  /** Marks the present gesture as a drag, so releasing does not count as a click. */
  markDragged(id: number): void {
    const state = this.#pointers.get(id);
    if (state) state.dragged = true;
  }

  isBusy(id: number): boolean {
    return this.#pointers.get(id)?.captured != null;
  }

  /** Whether any pointer holds a node. */
  get isDragging(): boolean {
    return [...this.#pointers.values()].some((state) => state.captured !== null);
  }

  /** Sends an event that comes from the keyboard. It counts as if it happened in the middle of the node. */
  send(type: "click" | "focus" | "blur" | "key", node: IuiNode, source?: Event): void {
    const box = node.worldBounds();
    const at = box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : node.toWorld({ x: 0, y: 0 });
    this.#bubble(type, node, { id: -1, ...at, time: source?.timeStamp ?? 0, ...(source ? { source } : {}) });
  }

  down(input: IuiPointerInput): void {
    const state = this.#state(input.id);
    const target = this.#hover(state, input);
    state.pressed = target;
    state.isDown = true;
    state.origin = { x: input.x, y: input.y };
    state.dragged = false;
    this.#bubble("down", target ?? this.#stage, input);
  }

  move(input: IuiPointerInput): void {
    const state = this.#state(input.id);
    // Where nothing lies, the stage itself is hit.
    this.#bubble("move", state.captured ?? this.#hover(state, input) ?? this.#stage, input);
  }

  up(input: IuiPointerInput, options: { leaves?: boolean } = {}): void {
    const state = this.#state(input.id);
    const { captured, pressed, isDown: wasDown } = state;
    state.captured = null;
    state.pressed = null;
    state.isDown = false;
    const under = this.#hover(state, input);
    this.#bubble("up", captured ?? under ?? this.#stage, input);
    if (wasDown && pressed === under && !state.dragged) this.#bubble("click", pressed ?? this.#stage, input);
    // A finger does not hover once it has been lifted.
    if (options.leaves) this.leave(input);
  }

  cancel(input: IuiPointerInput): void {
    const state = this.#pointers.get(input.id);
    if (!state) return;
    const target = state.captured ?? state.pressed;
    state.captured = null;
    state.pressed = null;
    state.isDown = false;
    if (target) this.#bubble("cancel", target, input);
    this.leave(input);
  }

  leave(input: IuiPointerInput): void {
    const state = this.#pointers.get(input.id);
    if (!state) return;
    if (state.captured) return;
    this.#setHovered(state, [], input);
    this.#pointers.delete(input.id);
  }

  #state(id: number): PointerState {
    let state = this.#pointers.get(id);
    if (!state) {
      state = { hovered: [], pressed: null, isDown: false, captured: null, origin: { x: 0, y: 0 }, dragged: false };
      this.#pointers.set(id, state);
    }
    return state;
  }

  #hover(state: PointerState, input: IuiPointerInput): IuiNode | null {
    const target = this.#stage.pick(input);
    this.#setHovered(state, lineage(target), input);
    return target;
  }

  #setHovered(state: PointerState, next: IuiNode[], input: IuiPointerInput): void {
    const before = state.hovered;
    state.hovered = next;
    for (const node of before) if (!next.includes(node)) node.emit("leave", new IuiPointerEvent("leave", node, input));
    for (const node of [...next].reverse()) {
      if (!before.includes(node)) node.emit("enter", new IuiPointerEvent("enter", node, input));
    }
  }

  #bubble(type: keyof IuiPointerEvents, target: IuiNode, input: IuiPointerInput): void {
    const event = new IuiPointerEvent(type, target, input);
    // The route is fixed beforehand, so handlers may move nodes around.
    for (const node of lineage(target)) {
      event.current = node;
      node.emit(type, event);
      if (event.stopped) return;
    }
  }
}

export interface IuiDragOptions {
  axis?: "x" | "y";
  /** Limits for the node's position in its parent. */
  bounds?: { x?: IuiBounds; y?: IuiBounds };
  /** Share of the movement that remains beyond the limits while held. */
  give?: number;
  /** Distance in scene units before a press turns into a drag. */
  threshold?: number;
  /** Lets the node coast after release. */
  inertia?: boolean;
  scheduler?: IuiScheduler;
  onStart?: (node: IuiNode) => void;
  onMove?: (node: IuiNode) => void;
  /** Runs once the node has come to rest. */
  onEnd?: (node: IuiNode) => void;
}

/** Makes a node follow the pointer. Returns a function that ends it. */
export function iuiDraggable(node: IuiNode, stage: IuiStage, options: IuiDragOptions = {}): () => void {
  const { axis, bounds = {}, give = 0.35, threshold = 3, inertia = false } = options;
  const axes = (["x", "y"] as const).filter((name) => axis === undefined || axis === name);
  const moverOptions = options.scheduler ? { scheduler: options.scheduler } : { scheduler: stage.scheduler };
  const movers = { x: new IuiMover(node.x, moverOptions), y: new IuiMover(node.y, moverOptions) };
  const speed = { x: new IuiVelocityTracker(), y: new IuiVelocityTracker() };
  let held: { id: number; grab: IuiPoint; press: IuiPoint; active: boolean } | null = null;
  let coasting = 0;

  const stops = axes.flatMap((name) => [
    movers[name].onChange((value) => {
      if (held?.active || node[name] === value) return;
      node[name] = value;
      options.onMove?.(node);
    }),
    movers[name].onSettle(() => {
      if (--coasting === 0) options.onEnd?.(node);
    }),
  ]);
  const inParent = (point: IuiPoint) => (node.parent ? node.parent.toLocal(point) : point);

  const release = (event: IuiPointerEvent) => {
    if (!held || held.id !== event.input.id) return;
    const { active } = held;
    held = null;
    if (!active) return;
    coasting = axes.length;
    for (const name of axes) {
      const velocity = event.type === "cancel" || !inertia ? 0 : speed[name].velocity(event.input.time);
      movers[name].track(node[name], velocity).release({ velocity, bounds: bounds[name] ?? {} });
    }
  };

  stops.push(
    node.on("down", (event) => {
      if (held || (event.input.button ?? 0) !== 0) return;
      const at = inParent(event);
      if (!at) return;
      for (const name of axes) {
        movers[name].stop();
        speed[name].reset();
        speed[name].add(event.input.time, at[name]);
      }
      coasting = 0;
      held = { id: event.input.id, grab: { x: at.x - node.x, y: at.y - node.y }, press: { x: event.x, y: event.y }, active: false };
      stage.pointer.capture(event.input.id, node);
      event.stop();
    }),
    node.on("move", (event) => {
      if (!held || held.id !== event.input.id) return;
      const at = inParent(event);
      if (!at) return;
      for (const name of axes) speed[name].add(event.input.time, at[name]);
      if (!held.active) {
        if (Math.hypot(event.x - held.press.x, event.y - held.press.y) < threshold) return;
        held.active = true;
        stage.pointer.markDragged(event.input.id);
        options.onStart?.(node);
      }
      for (const name of axes) node[name] = iuiRubberBand(at[name] - held.grab[name], bounds[name] ?? {}, iuiClamp(give, 0, 1));
      options.onMove?.(node);
    }),
    node.on("up", release),
    node.on("cancel", release),
    node.on("key", (event) => {
      const source = event.input.source as KeyboardEvent | undefined;
      const steps: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const step = source && steps[source.key];
      if (!step || held) return;
      const far = source.shiftKey ? 1 : 10;
      const next = { x: node.x + step[0] * far, y: node.y + step[1] * far };
      for (const name of axes) {
        const { min, max } = iuiNormalizeBounds(bounds[name]);
        movers[name].stop();
        node[name] = iuiClamp(next[name], min, max);
      }
      source.preventDefault();
      options.onMove?.(node);
      options.onEnd?.(node);
    }),
  );
  return () => {
    held = null;
    for (const stop of stops) stop();
    movers.x.dispose();
    movers.y.dispose();
  };
}
