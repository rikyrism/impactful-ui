import { iuiClamp } from "../core/math.ts";
import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { iuiOwned } from "../core/scope.ts";
import { type IuiViewport, iuiFitView, iuiKeepInside, iuiMixViews, iuiZoomAt } from "../core/viewport.ts";
import { iuiMotionGuard } from "../craft/preference.ts";
import { iuiOnPinch, iuiWheelFactor } from "../dom/pinch.ts";
import { IuiVelocityTracker } from "../physics/velocity.ts";
import { type IuiEaseInput, iuiResolveEase } from "../timeline/easing.ts";
import { type IuiGroup, IuiNode } from "./node.ts";
import type { IuiStage } from "./stage.ts";

export interface IuiPanZoomOptions {
  min?: number;
  max?: number;
  /** Content that has to stay in view. Without it, one can wander off without end. */
  bounds?: IuiBox;
  /** Moves the content when its empty parts are dragged. Default true. */
  pan?: boolean;
  /**
   * What the plain wheel does. `none` leaves it to the page, which suits a scene inside an
   * article. Pinching and the wheel with Ctrl or Cmd always zoom.
   */
  wheel?: "none" | "zoom" | "pan";
  /** Lets it coast after a swing. Default true. */
  inertia?: boolean;
  onChange?: (view: IuiViewport) => void;
}

export interface IuiPanZoom {
  readonly view: IuiViewport;
  /** Shows a view at once, or glides to it when a duration is given. */
  show(view: Partial<IuiViewport>, options?: { duration?: number; ease?: IuiEaseInput }): void;
  /** Zooms around a place in the scene, the middle by default. */
  zoomTo(zoom: number, at?: IuiPoint, options?: { duration?: number; ease?: IuiEaseInput }): void;
  /** Brings a node or a box in the coordinates of the content into view, as large as possible. */
  fit(what: IuiNode | IuiBox, options?: { padding?: number; duration?: number; ease?: IuiEaseInput }): void;
  dispose(): void;
}

/**
 * Turns a group into a map that can be dragged and zoomed by mouse, finger and trackpad. Nodes
 * that handle a press themselves, such as draggable ones, keep doing so.
 */
export function iuiPanZoom(stage: IuiStage, content: IuiGroup, options: IuiPanZoomOptions = {}): IuiPanZoom {
  const { min = 0.1, max = 10, bounds, pan = true, wheel = "none", inertia = true } = options;
  let view: IuiViewport = { x: content.x, y: content.y, zoom: content.scaleX };
  let stop: (() => void) | null = null;
  const halt = () => {
    stop?.();
    stop = null;
  };
  const limited = (wanted: IuiViewport): IuiViewport => {
    const zoom = iuiClamp(wanted.zoom, min, max);
    return bounds ? iuiKeepInside({ ...wanted, zoom }, bounds, stage) : { ...wanted, zoom };
  };
  const apply = (wanted: IuiViewport) => {
    view = limited(wanted);
    content.assign({ x: view.x, y: view.y, scale: view.zoom });
    options.onChange?.({ ...view });
  };
  const zoomAt = (at: IuiPoint, zoom: number) => apply(iuiZoomAt(view, at, iuiClamp(zoom, min, max)));
  const show = (wanted: Partial<IuiViewport>, { duration = 0, ease = "soft" }: { duration?: number; ease?: IuiEaseInput } = {}) => {
    halt();
    const target = limited({ ...view, ...wanted });
    if (!(duration > 0) || !iuiMotionGuard.plan("move").run) return apply(target);
    const [way, curve] = [iuiMixViews(view, target), iuiResolveEase(ease)];
    let elapsed = 0;
    stop = stage.scheduler.every("update", ({ delta }) => {
      elapsed += delta;
      if (elapsed >= duration) halt();
      apply(way(elapsed >= duration ? 1 : curve(elapsed / duration)));
    });
  };
  const middle = () => ({ x: stage.width / 2, y: stage.height / 2 });

  let held: { id: number; at: IuiPoint; press: IuiPoint; moved: boolean } | null = null;
  let pinching = false;
  const speed = { x: new IuiVelocityTracker(), y: new IuiVelocityTracker() };
  const coast = (time: number) => {
    let [vx, vy] = [speed.x.velocity(time), speed.y.velocity(time)];
    if (!inertia || !iuiMotionGuard.plan("drag").inertia || Math.hypot(vx, vy) < 40) return;
    stop = stage.scheduler.every("update", ({ delta }) => {
      const before = view;
      // Exact for any frame length: the speed halves every 180 ms.
      const share = 2 ** (-delta / 180);
      const span = ((1 - share) * 180) / Math.LN2 / 1000;
      apply({ ...view, x: view.x + vx * span, y: view.y + vy * span });
      [vx, vy] = [vx * share, vy * share];
      const stuck = Math.abs(view.x - before.x) + Math.abs(view.y - before.y) < 0.02;
      if (stuck || Math.hypot(vx, vy) < 8) halt();
    });
  };
  const release = (event: { input: { id: number; time: number }; type: string }) => {
    if (!held || held.id !== event.input.id) return;
    const { moved } = held;
    held = null;
    if (moved && event.type === "up") coast(event.input.time);
  };
  const stops = pan
    ? [
        stage.on("down", (event) => {
          if (held || pinching || (event.input.button ?? 0) !== 0) return;
          halt();
          const at = { x: event.x, y: event.y };
          held = { id: event.input.id, at, press: at, moved: false };
          for (const name of ["x", "y"] as const) {
            speed[name].reset();
            speed[name].add(event.input.time, at[name]);
          }
          stage.pointer.capture(event.input.id, stage);
        }),
        stage.on("move", (event) => {
          if (!held || held.id !== event.input.id || pinching) return;
          const at = { x: event.x, y: event.y };
          speed.x.add(event.input.time, at.x);
          speed.y.add(event.input.time, at.y);
          if (!held.moved && Math.hypot(at.x - held.press.x, at.y - held.press.y) < 3) return;
          if (!held.moved) stage.pointer.markDragged(event.input.id);
          apply({ ...view, x: view.x + at.x - held.at.x, y: view.y + at.y - held.at.y });
          held = { ...held, at, moved: true };
        }),
        stage.on("up", release),
        stage.on("cancel", release),
      ]
    : [];
  stops.push(
    stage.onMount((element) => {
      const scene = (at: IuiPoint) => stage.fromPage(at) ?? middle();
      const { touchAction } = element.style;
      if (pan) element.style.touchAction = "none";
      const onWheel = (raw: Event) => {
        const event = raw as WheelEvent;
        if (event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        halt();
        if (wheel === "zoom") return zoomAt(scene({ x: event.clientX, y: event.clientY }), view.zoom * iuiWheelFactor(event));
        const [a, b] = [scene({ x: 0, y: 0 }), scene({ x: event.deltaX, y: event.deltaY })];
        const lines = event.deltaMode === 1 ? 16 : 1;
        apply({ ...view, x: view.x - (b.x - a.x) * lines, y: view.y - (b.y - a.y) * lines });
      };
      if (wheel !== "none") element.addEventListener("wheel", onWheel as EventListener, { passive: false });
      const stopPinch = iuiOnPinch(element, {
        onStart() {
          halt();
          pinching = true;
          held = null;
        },
        onMove({ center, factor, moved }) {
          const [before, now] = [scene({ x: center.x - moved.x, y: center.y - moved.y }), scene(center)];
          const next = iuiZoomAt(view, before, iuiClamp(view.zoom * factor, min, max));
          apply({ ...next, x: next.x + now.x - before.x, y: next.y + now.y - before.y });
        },
        onEnd: () => void (pinching = false),
      });
      return () => {
        stopPinch();
        element.removeEventListener("wheel", onWheel as EventListener);
        element.style.touchAction = touchAction;
      };
    }),
  );
  apply(view);
  return {
    get view() {
      return { ...view };
    },
    show,
    zoomTo: (zoom, at = middle(), move = {}) => show(iuiZoomAt(view, at, iuiClamp(zoom, min, max)), move),
    fit(what, { padding = 24, ...move } = {}) {
      const box = what instanceof IuiNode ? boxWithin(what, content) : what;
      if (box) show(iuiFitView(box, stage, padding), move);
    },
    dispose: iuiOwned(() => {
      halt();
      for (const end of stops) end();
    }),
  };
}

/** Bounds of a node in the coordinates of a group further up. */
function boxWithin(node: IuiNode, group: IuiGroup): IuiBox | null {
  const box = node.worldBounds();
  if (!box) return null;
  const [a, b] = [group.toLocal(box), group.toLocal({ x: box.x + box.width, y: box.y + box.height })];
  return a && b && { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}
