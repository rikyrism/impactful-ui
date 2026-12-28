import { iuiClamp } from "../core/math.ts";
import type { IuiPoint } from "../core/matrix.ts";
import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { iuiOwned } from "../core/scope.ts";
import { type IuiViewport, iuiKeepInside, iuiMixViews, iuiZoomAt } from "../core/viewport.ts";
import { iuiMotionGuard } from "../craft/preference.ts";
import { iuiResolveEase } from "../timeline/easing.ts";

export interface IuiPinch {
  /** Place between the fingers, or under the mouse, in the page's window. */
  center: IuiPoint;
  /** Growth since the last call. */
  factor: number;
  /** Movement of the place since the last call. */
  moved: IuiPoint;
  source: "touch" | "wheel";
}

export interface IuiPinchOptions {
  onStart?: (center: IuiPoint) => void;
  onMove: (pinch: IuiPinch) => void;
  onEnd?: () => void;
}

/** Wheel steps of a trackpad pinch are tiny, those of a mouse with Ctrl held are not. */
export function iuiWheelFactor(event: Pick<WheelEvent, "deltaY" | "deltaMode">): number {
  const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
  return Math.exp(-iuiClamp(pixels, -60, 60) / 100);
}

/** Two fingers on a screen, a pinch on a trackpad, or the wheel with Ctrl or Cmd held. */
export function iuiOnPinch(element: HTMLElement | SVGElement, options: IuiPinchOptions): () => void {
  const page = element.ownerDocument.defaultView!;
  const fingers = new Map<number, IuiPoint>();
  const touchAction = element.style.touchAction;
  // Scrolling with one finger stays with the page.
  element.style.touchAction ||= "pan-x pan-y";
  let wheelEnd: number | undefined;
  let last: { center: IuiPoint; spread: number } | null = null;
  const read = () => {
    const [a, b] = [...fingers.values()] as [IuiPoint, IuiPoint];
    return { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, spread: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const down = (raw: Event) => {
    const event = raw as PointerEvent;
    if (event.pointerType !== "touch" || fingers.size === 2) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size < 2) return;
    last = read();
    options.onStart?.(last.center);
  };
  const move = (event: PointerEvent) => {
    if (!fingers.has(event.pointerId)) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!last) return;
    const [before, now] = [last, read()];
    last = now;
    options.onMove({ center: now.center, factor: now.spread / before.spread, moved: { x: now.center.x - before.center.x, y: now.center.y - before.center.y }, source: "touch" });
  };
  const up = (event: PointerEvent) => {
    if (!fingers.delete(event.pointerId) || !last) return;
    last = null;
    options.onEnd?.();
  };
  // Without this, the browser may take the second finger for scrolling.
  const hold = (event: Event) => {
    if ((event as TouchEvent).touches.length > 1 && event.cancelable) event.preventDefault();
  };
  const endWheel = () => {
    wheelEnd = undefined;
    options.onEnd?.();
  };
  const wheel = (raw: Event) => {
    const event = raw as WheelEvent;
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const center = { x: event.clientX, y: event.clientY };
    if (wheelEnd === undefined) options.onStart?.(center);
    page.clearTimeout(wheelEnd);
    wheelEnd = page.setTimeout(endWheel, 160);
    options.onMove({ center, factor: iuiWheelFactor(event), moved: { x: 0, y: 0 }, source: "wheel" });
  };
  element.addEventListener("pointerdown", down);
  element.addEventListener("touchmove", hold, { passive: false });
  element.addEventListener("wheel", wheel, { passive: false });
  page.addEventListener("pointermove", move, { passive: true });
  page.addEventListener("pointerup", up);
  page.addEventListener("pointercancel", up);
  return iuiOwned(() => {
    page.clearTimeout(wheelEnd);
    element.removeEventListener("pointerdown", down);
    element.removeEventListener("touchmove", hold);
    element.removeEventListener("wheel", wheel);
    page.removeEventListener("pointermove", move);
    page.removeEventListener("pointerup", up);
    page.removeEventListener("pointercancel", up);
    element.style.touchAction = touchAction;
  });
}

export interface IuiZoomOptions {
  /** Largest zoom. */
  max?: number;
  /** Zoom that a double tap or double click leads to, and back from. */
  step?: number;
  scheduler?: IuiScheduler;
  onChange?: (view: IuiViewport) => void;
}

export interface IuiZoom {
  readonly view: IuiViewport;
  /** Glides to a zoom. `at` is a place in the page's window, the middle by default. */
  zoomTo(zoom: number, at?: IuiPoint): void;
  reset(): void;
  dispose(): void;
}

/**
 * Zooms a picture or any other content inside its parent: with two fingers, a trackpad, Ctrl and
 * the wheel, a double tap, or the keys + - 0 and the arrows. Zoomed in, it can be moved with one
 * finger. The parent becomes the frame.
 */
export function iuiPinchZoom(element: HTMLElement, options: IuiZoomOptions = {}): IuiZoom {
  const { max = 4, step = 2 } = options;
  const frame = element.parentElement!;
  const page = element.ownerDocument.defaultView!;
  const scheduler = options.scheduler ?? iuiDefaultScheduler();
  const glide = iuiResolveEase("snappy");
  const authored = { frame: frame.getAttribute("style"), element: element.getAttribute("style"), tab: frame.getAttribute("tabindex") };
  let view: IuiViewport = { x: 0, y: 0, zoom: 1 };
  let stop: (() => void) | null = null;
  Object.assign(frame.style, { overflow: "hidden", touchAction: "pan-x pan-y" });
  Object.assign(element.style, { transformOrigin: "0 0" });
  if (authored.tab === null) frame.tabIndex = 0;

  /** Where a place in the window lies, measured from the element's resting corner. */
  const local = (at: IuiPoint): IuiPoint => {
    const box = element.getBoundingClientRect();
    return { x: at.x - box.left + view.x, y: at.y - box.top + view.y };
  };
  const middle = () => {
    const box = frame.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  };
  const inside = (wanted: IuiViewport): IuiViewport => {
    const zoom = iuiClamp(wanted.zoom, 1, max);
    if (zoom === 1) return { x: 0, y: 0, zoom };
    const nested = element.offsetParent === frame;
    const left = element.offsetLeft - (nested ? 0 : frame.offsetLeft + frame.clientLeft);
    const top = element.offsetTop - (nested ? 0 : frame.offsetTop + frame.clientTop);
    const box = { x: 0, y: 0, width: element.offsetWidth, height: element.offsetHeight };
    const kept = iuiKeepInside({ x: wanted.x + left, y: wanted.y + top, zoom }, box, { width: frame.clientWidth, height: frame.clientHeight });
    return { x: kept.x - left, y: kept.y - top, zoom };
  };
  const show = (next: IuiViewport) => {
    view = next;
    const rests = next.zoom === 1 && next.x === 0 && next.y === 0;
    element.style.translate = rests ? "" : `${next.x.toFixed(2)}px ${next.y.toFixed(2)}px`;
    element.style.scale = rests ? "" : next.zoom.toFixed(4);
    // Only something enlarged takes the finger away from scrolling the page.
    frame.style.touchAction = next.zoom > 1.001 ? "none" : "pan-x pan-y";
    options.onChange?.({ ...next });
  };
  const halt = () => {
    stop?.();
    stop = null;
  };
  const glideTo = (wanted: IuiViewport) => {
    halt();
    const target = inside(wanted);
    if (Math.abs(target.x - view.x) + Math.abs(target.y - view.y) + Math.abs(target.zoom - view.zoom) < 1e-3) return show(target);
    if (!iuiMotionGuard.plan("move").run) return show(target);
    const way = iuiMixViews(view, target);
    let elapsed = 0;
    stop = scheduler.every("update", ({ delta }) => {
      elapsed += delta;
      if (elapsed >= 320) halt();
      show(way(elapsed >= 320 ? 1 : glide(elapsed / 320)));
    });
  };
  const settle = () => glideTo(view);
  const zoomTo = (zoom: number, at: IuiPoint = middle()) => glideTo(iuiZoomAt(view, local(at), iuiClamp(zoom, 1, max)));

  const endPinch = iuiOnPinch(frame, {
    onStart: halt,
    onMove({ center, factor, moved }) {
      // Beyond the limits it follows with resistance and springs back when let go.
      const eased = (view.zoom >= max && factor > 1) || (view.zoom <= 1 && factor < 1) ? factor ** 0.35 : factor;
      const next = iuiZoomAt(view, local({ x: center.x - moved.x, y: center.y - moved.y }), iuiClamp(view.zoom * eased, 0.6, max * 1.6));
      show({ x: next.x + moved.x, y: next.y + moved.y, zoom: next.zoom });
    },
    onEnd: settle,
  });
  let held: { id: number; x: number; y: number } | null = null;
  let tapped = { time: -1e9, x: 0, y: 0 };
  const listeners: Record<string, (event: never) => void> = {
    pointerdown(event: PointerEvent) {
      if (held) {
        held = null;
        return;
      }
      if (event.button !== 0 || !event.isPrimary) return;
      if (view.zoom > 1.001) {
        halt();
        held = { id: event.pointerId, x: event.clientX, y: event.clientY };
      }
      const again = event.timeStamp - tapped.time < 320 && Math.hypot(event.clientX - tapped.x, event.clientY - tapped.y) < 24;
      tapped = { time: again ? -1e9 : event.timeStamp, x: event.clientX, y: event.clientY };
      if (!again) return;
      held = null;
      zoomTo(view.zoom > 1.001 ? 1 : step, { x: event.clientX, y: event.clientY });
    },
    pointermove(event: PointerEvent) {
      if (held?.id !== event.pointerId) return;
      show({ ...view, x: view.x + event.clientX - held.x, y: view.y + event.clientY - held.y });
      held = { id: event.pointerId, x: event.clientX, y: event.clientY };
    },
    pointerup(event: PointerEvent) {
      if (held?.id !== event.pointerId) return;
      held = null;
      settle();
    },
    dragstart: (event: Event) => event.preventDefault(),
    keydown(event: KeyboardEvent) {
      if (event.target !== frame || event.ctrlKey || event.metaKey || event.altKey) return;
      const far = 60;
      const moves: Record<string, [number, number]> = { ArrowLeft: [far, 0], ArrowRight: [-far, 0], ArrowUp: [0, far], ArrowDown: [0, -far] };
      const move = moves[event.key];
      if (event.key === "+" || event.key === "=") zoomTo(view.zoom * 1.4);
      else if (event.key === "-") zoomTo(view.zoom / 1.4);
      else if (event.key === "0") zoomTo(1);
      else if (move && view.zoom > 1.001) glideTo({ ...view, x: view.x + move[0], y: view.y + move[1] });
      else return;
      event.preventDefault();
    },
  };
  listeners.pointercancel = listeners.pointerup!;
  const sources = (type: string): EventTarget => (/^pointer(?:move|up|cancel)$/.test(type) ? page : frame);
  for (const [type, run] of Object.entries(listeners)) sources(type).addEventListener(type, run as EventListener);
  const resized = typeof page.ResizeObserver === "function" ? new page.ResizeObserver(() => !stop && !held && show(inside(view))) : null;
  resized?.observe(frame);
  const dispose = iuiOwned(() => {
    halt();
    endPinch();
    resized?.disconnect();
    for (const [type, run] of Object.entries(listeners)) sources(type).removeEventListener(type, run as EventListener);
    for (const [owner, style] of [[frame, authored.frame], [element, authored.element]] as const) {
      if (style === null) owner.removeAttribute("style");
      else owner.setAttribute("style", style);
    }
    if (authored.tab === null) frame.removeAttribute("tabindex");
  });
  return {
    get view() {
      return { ...view };
    },
    zoomTo,
    reset: () => zoomTo(1),
    dispose,
  };
}
