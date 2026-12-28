import { iuiClamp } from "../core/math.ts";
import type { IuiPoint } from "../core/matrix.ts";
import { iuiOwned } from "../core/scope.ts";
import type { IuiScheduler } from "../core/scheduler.ts";
import { iuiMotionGuard } from "../craft/preference.ts";
import { type IuiBounds, iuiRubberBand, iuiRubberBandInverse } from "../physics/bounds.ts";
import { IuiMover } from "../physics/mover.ts";
import { IuiVelocityTracker } from "../physics/velocity.ts";

/** Calls `start` when a mouse or pen comes over the element, and what it returns once that is over. Touch is left out, since it cannot hover. */
export function iuiOnHover(element: Element, start: (event: PointerEvent) => void | ((event: PointerEvent) => void)): () => void {
  let end: void | ((event: PointerEvent) => void);
  let inside: PointerEvent | null = null;
  let stopped = false;
  const enter = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType === "touch" || inside) return;
    inside = pointer;
    end = start(pointer);
    if (stopped) leave(pointer);
  };
  const leave = (event: Event) => {
    if (!inside) return;
    inside = null;
    const run = end;
    end = undefined;
    run?.(event as PointerEvent);
  };
  element.addEventListener("pointerenter", enter);
  element.addEventListener("pointerleave", leave);
  return iuiOwned(() => {
    stopped = true;
    element.removeEventListener("pointerenter", enter);
    element.removeEventListener("pointerleave", leave);
    if (inside && end) leave(inside);
  });
}

export interface IuiPan extends IuiPoint {
  /** Distance from where the pointer went down. */
  offset: IuiPoint;
  /** Movement in px per second. */
  velocity: IuiPoint;
  event: PointerEvent;
}

export interface IuiPanOptions {
  /** Distance in px before a press counts as a pan. */
  threshold?: number;
  /** Leaves the other direction to the page, so that it can still scroll. */
  axis?: "x" | "y";
  /** A finger has to rest this long in ms before it counts, so that the page still scrolls. Mice are not affected. */
  hold?: number;
  onDown?: (event: PointerEvent) => void;
  /** The pointer was let go without having moved. */
  onTap?: (event: PointerEvent) => void;
  /** The press ended as neither a tap nor a pan: it went the other way, or the page took it for scrolling. */
  onMiss?: (event: PointerEvent) => void;
  onStart?: (pan: IuiPan) => void;
  onMove?: (pan: IuiPan) => void;
  /** `cancelled` is true when the system took the pointer away. */
  onEnd?: (pan: IuiPan, cancelled: boolean) => void;
}

/** Follows one pointer from press to release, wherever it goes. */
export function iuiOnPan(element: HTMLElement | SVGElement, options: IuiPanOptions): () => void {
  const { threshold = 3, axis, hold = 0 } = options;
  const page = element.ownerDocument.defaultView!;
  let release: (() => void) | null = null;
  let stopped = false;
  const touchAction = element.style.touchAction;
  if (hold === 0) element.style.touchAction = axis === "x" ? "pan-y" : axis === "y" ? "pan-x" : "none";
  const down = (raw: Event) => {
    const press = raw as PointerEvent;
    if (release || press.button !== 0 || !press.isPrimary) return;
    // Text fields need the press for placing the cursor.
    if ((press.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
    const [startX, startY] = [press.clientX, press.clientY];
    const speed = { x: new IuiVelocityTracker(), y: new IuiVelocityTracker() };
    let active = false;
    let strayed = false;
    let ready = hold === 0 || press.pointerType !== "touch";
    const timer = ready
      ? undefined
      : page.setTimeout(() => {
          if (strayed || !release) return;
          ready = true;
          active = true;
          options.onStart?.(latest);
        }, hold);
    const track = (event: PointerEvent): IuiPan => {
      speed.x.add(event.timeStamp, event.clientX);
      speed.y.add(event.timeStamp, event.clientY);
      return {
        x: event.clientX,
        y: event.clientY,
        offset: { x: event.clientX - startX, y: event.clientY - startY },
        velocity: { x: speed.x.velocity(event.timeStamp), y: speed.y.velocity(event.timeStamp) },
        event,
      };
    };
    let latest = track(press);
    options.onDown?.(press);
    if (stopped) return;
    const move = (event: PointerEvent) => {
      if (event.pointerId !== press.pointerId) return;
      const pan = (latest = track(event));
      if (!active) {
        const far = axis ? Math.abs(pan.offset[axis]) : Math.hypot(pan.offset.x, pan.offset.y);
        strayed ||= Math.hypot(pan.offset.x, pan.offset.y) >= (ready ? threshold : 8);
        if (far < threshold || !ready) return;
        active = true;
        options.onStart?.(pan);
        if (stopped) return;
      }
      options.onMove?.(pan);
    };
    const finish = (event: PointerEvent) => {
      if (event.pointerId !== press.pointerId) return;
      release?.();
      if (!active) return strayed || event.type === "pointercancel" ? options.onMiss?.(event) : options.onTap?.(event);
      // The click that follows belongs to the pan, not to a button below.
      const swallow = (click: Event) => {
        click.preventDefault();
        click.stopPropagation();
      };
      if (event.type === "pointerup") {
        page.addEventListener("click", swallow, { capture: true, once: true });
        page.setTimeout(() => page.removeEventListener("click", swallow, { capture: true }), 0);
      }
      options.onEnd?.(track(event), event.type === "pointercancel");
    };
    const noDrag = (event: Event) => event.preventDefault();
    // Once it is held, the finger moves the element and not the page.
    const noScroll = (event: Event) => {
      if (hold > 0 && active && event.cancelable) event.preventDefault();
    };
    page.addEventListener("pointermove", move, { capture: true, passive: true });
    page.addEventListener("pointerup", finish, { capture: true });
    page.addEventListener("pointercancel", finish, { capture: true });
    element.addEventListener("dragstart", noDrag);
    element.addEventListener("touchmove", noScroll, { passive: false });
    release = () => {
      release = null;
      page.clearTimeout(timer);
      element.removeEventListener("touchmove", noScroll);
      page.removeEventListener("pointermove", move, { capture: true });
      page.removeEventListener("pointerup", finish, { capture: true });
      page.removeEventListener("pointercancel", finish, { capture: true });
      element.removeEventListener("dragstart", noDrag);
    };
  };
  element.addEventListener("pointerdown", down as EventListener);
  return iuiOwned(() => {
    stopped = true;
    release?.();
    element.removeEventListener("pointerdown", down as EventListener);
    element.style.touchAction = touchAction;
  });
}

export interface IuiDragElementOptions {
  axis?: "x" | "y";
  /** Limits for the distance from the resting place, or an element to stay inside of. */
  bounds?: { x?: IuiBounds; y?: IuiBounds } | Element;
  /** Share of the movement that remains beyond the limits while held. */
  give?: number;
  inertia?: boolean;
  /** Returns to the resting place when let go. */
  home?: boolean;
  scheduler?: IuiScheduler;
  onChange?: (offset: IuiPoint) => void;
  onEnd?: (offset: IuiPoint) => void;
}

export interface IuiElementDrag {
  readonly offset: IuiPoint;
  /** Glides to an offset. */
  moveTo(offset: Partial<IuiPoint>): void;
  dispose(): void;
}

/** Lets people drag a page element. Uses the `translate` property, so other transforms stay untouched. */
export function iuiDragElement(element: HTMLElement, options: IuiDragElementOptions = {}): IuiElementDrag {
  const { axis, give = 0.35, inertia = true, home = false } = options;
  const moverOptions = options.scheduler ? { scheduler: options.scheduler } : {};
  const movers = { x: new IuiMover(0, moverOptions), y: new IuiMover(0, moverOptions) };
  const axes = (["x", "y"] as const).filter((name) => axis === undefined || axis === name);
  const before = element.style.translate;
  let origin: IuiPoint = { x: 0, y: 0 };
  let limits: { x?: IuiBounds; y?: IuiBounds } = {};
  let settling = 0;
  const offset = () => ({ x: movers.x.value, y: movers.y.value });
  const draw = () => {
    element.style.translate = `${movers.x.value.toFixed(2)}px ${movers.y.value.toFixed(2)}px`;
    options.onChange?.(offset());
  };
  const readLimits = () => {
    const { bounds = {} } = options;
    if (!("getBoundingClientRect" in bounds)) return bounds;
    const [own, frame] = [element.getBoundingClientRect(), bounds.getBoundingClientRect()];
    const range = (low: number, high: number) => ({ min: Math.min(low, high), max: Math.max(low, high) });
    // Swapping the ends lets something larger than its frame be moved to show every part.
    return {
      x: range(frame.left - own.left + movers.x.value, frame.right - own.right + movers.x.value),
      y: range(frame.top - own.top + movers.y.value, frame.bottom - own.bottom + movers.y.value),
    };
  };
  const share = iuiClamp(give, 0, 1);
  /** Holding it still may have stopped a return that was under way. */
  const resume = () => {
    limits = readLimits();
    for (const name of axes) {
      if (home) movers[name].to(0);
      else movers[name].release({ velocity: 0, bounds: limits[name] ?? {} });
    }
  };
  const stops = axes.flatMap((name) => [
    movers[name].onChange(draw),
    movers[name].onSettle(() => {
      if (settling > 0 && --settling === 0) options.onEnd?.(offset());
    }),
  ]);
  stops.push(
    iuiOnPan(element, {
      ...(axis ? { axis } : {}),
      onDown: () => {
        settling = 0;
        for (const name of axes) movers[name].stop();
      },
      onStart: ({ offset: far }) => {
        limits = readLimits();
        // Beyond a limit it shows less than the pointer moved, so the way back has to be undone first.
        const held = (name: "x" | "y") => iuiRubberBandInverse(movers[name].value, limits[name] ?? {}, share) - far[name];
        origin = { x: held("x"), y: held("y") };
      },
      onMove: ({ offset: far }) => {
        for (const name of axes) movers[name].jump(iuiRubberBand(origin[name] + far[name], limits[name] ?? {}, share));
      },
      onTap: resume,
      onMiss: resume,
      onEnd: ({ velocity }, cancelled) => {
        settling = axes.length;
        const coasts = inertia && !cancelled && iuiMotionGuard.plan("drag").inertia;
        for (const name of axes) {
          const speed = coasts ? velocity[name] : 0;
          if (home) movers[name].track(movers[name].value, speed).to(0);
          else movers[name].release({ velocity: speed, bounds: limits[name] ?? {} });
        }
      },
    }),
  );
  const dispose = iuiOwned(() => {
    for (const stop of stops.splice(0)) stop();
    movers.x.dispose();
    movers.y.dispose();
    element.style.translate = before;
  });
  return {
    get offset() {
      return offset();
    },
    moveTo(target) {
      for (const name of axes) if (target[name] !== undefined) movers[name].to(target[name]);
    },
    dispose,
  };
}
