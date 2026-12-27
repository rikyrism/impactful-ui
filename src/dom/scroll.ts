import { iuiHasDom } from "../core/env.ts";
import { IuiError } from "../core/errors.ts";
import { type IuiReadable, iuiSignal } from "../core/signal.ts";
import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { iuiOwned } from "../core/scope.ts";
import { iuiClamp } from "../core/math.ts";
import { IuiScrubber, type IuiScrubbable } from "../timeline/scrubber.ts";
import type { IuiTimeline } from "../timeline/timeline.ts";

/** Moment when a place on the target meets a place in the view. Both go from 0, the start, to 1, the end. */
export interface IuiMeeting {
  target: number;
  view: number;
  /** Extra distance in px. */
  shift?: number;
}

/**
 * Stretch of scrolling to follow. `through`: from entering to having left. `enter`: while
 * coming in. `leave`: while going out. `cover`: while the target fills the view.
 */
export type IuiScrollRange = "through" | "enter" | "leave" | "cover" | { from: IuiMeeting; to: IuiMeeting };

const RANGES: Record<Exclude<IuiScrollRange, object>, { from: IuiMeeting; to: IuiMeeting }> = {
  through: { from: { target: 0, view: 1 }, to: { target: 1, view: 0 } },
  enter: { from: { target: 0, view: 1 }, to: { target: 1, view: 1 } },
  leave: { from: { target: 0, view: 0 }, to: { target: 1, view: 0 } },
  cover: { from: { target: 0, view: 0 }, to: { target: 1, view: 1 } },
};

export interface IuiScrollMeasure {
  /** How far the container is scrolled. */
  offset: number;
  /** Longest possible scroll. */
  limit: number;
  /** Visible length of the container. */
  view: number;
  /** Start of the target within the content, and its length. */
  start?: number;
  length?: number;
}

/** Progress from 0 to 1. Without a target it covers all of the scrolling. Never NaN, even when nothing can scroll. */
export function iuiScrollShare(measure: IuiScrollMeasure, range: IuiScrollRange = "through"): number {
  const { offset, limit, view, start, length = 0 } = measure;
  if (start === undefined) return limit <= 0 ? 0 : iuiClamp(offset / limit, 0, 1);
  const { from, to } = typeof range === "string" ? RANGES[range] : range;
  const at = ({ target, view: place, shift = 0 }: IuiMeeting) => start + target * length - place * view + shift;
  const [a, b] = [at(from), at(to)];
  // A target exactly as long as the view gives a single moment, which is either ahead or behind.
  if (Math.abs(b - a) < 1e-6) return offset >= a ? 1 : 0;
  return iuiClamp((offset - a) / (b - a), 0, 1);
}

export interface IuiScrollOptions {
  /** Element to watch. Without it, the whole scroll distance counts. */
  target?: Element;
  /** Scrolling element. The page when left out. */
  container?: Element;
  axis?: "x" | "y";
  range?: IuiScrollRange;
  scheduler?: IuiScheduler;
}

export interface IuiScrollLink {
  readonly progress: IuiReadable<number>;
  /** Moves a timeline along with the scrolling. `halfLife` in ms makes it follow softly. */
  drive(subject: IuiScrubbable & { pause?(): unknown }, options?: { halfLife?: number }): IuiScrollLink;
  update(): void;
  dispose(): void;
}

/** Follows scrolling. Measures at most once per frame and only when something moved or changed size. */
export function iuiScrollLink(options: IuiScrollOptions = {}): IuiScrollLink {
  if (!iuiHasDom()) throw new IuiError("unsupported", "scroll links need a browser; create them after the page has loaded");
  const { target, container, axis = "y", range = "through" } = options;
  const scheduler = options.scheduler ?? iuiDefaultScheduler();
  const page = (target ?? container ?? document).ownerDocument?.defaultView ?? window;
  const scroller = container ?? page.document.scrollingElement ?? page.document.documentElement;
  const vertical = axis === "y";
  const read = (): number => {
    const offset = Math.abs(vertical ? scroller.scrollTop : scroller.scrollLeft);
    const view = container ? (vertical ? scroller.clientHeight : scroller.clientWidth) : vertical ? page.innerHeight : page.innerWidth;
    const limit = (vertical ? scroller.scrollHeight : scroller.scrollWidth) - view;
    if (!target) return iuiScrollShare({ offset, limit, view }, range);
    const box = target.getBoundingClientRect();
    const frame = container?.getBoundingClientRect();
    const edge = container ? (vertical ? frame!.top + scroller.clientTop : frame!.left + scroller.clientLeft) : 0;
    return iuiScrollShare({ offset, limit, view, start: (vertical ? box.top : box.left) - edge + offset, length: vertical ? box.height : box.width }, range);
  };
  const progress = iuiSignal(read());
  const driven = new Set<IuiScrubber>();
  let cancel: (() => void) | null = null;
  const apply = () => {
    for (const scrubber of driven) scrubber.to(progress.peek(), { jump: scrubber.halfLife === 0 });
  };
  const update = () => {
    progress.set(read());
    apply();
  };
  const request = () => {
    // Reading and changing the page are kept apart, so that many links do not slow each other down.
    cancel ??= scheduler.once("measure", () => {
      progress.set(read());
      cancel = scheduler.once("update", () => {
        cancel = null;
        apply();
      });
    });
  };
  const source: EventTarget = container ?? page;
  source.addEventListener("scroll", request, { passive: true });
  page.addEventListener("resize", request, { passive: true });
  const observer = typeof page.ResizeObserver === "function" ? new page.ResizeObserver(request) : null;
  const watch = () => {
    // A scrolling box keeps its own size when its content grows, so the content is watched as well.
    for (const element of [target, scroller, ...(container?.children ?? [])]) if (element) observer?.observe(element);
  };
  watch();
  const arrivals = container
    ? new page.MutationObserver(() => {
        watch();
        request();
      })
    : null;
  if (container) arrivals?.observe(container, { childList: true });
  const dispose = iuiOwned(() => {
    cancel?.();
    cancel = null;
    for (const scrubber of driven) scrubber.dispose();
    driven.clear();
    source.removeEventListener("scroll", request);
    page.removeEventListener("resize", request);
    observer?.disconnect();
    arrivals?.disconnect();
  });
  const link: IuiScrollLink = {
    progress,
    drive(subject, { halfLife = 0 } = {}) {
      subject.pause?.();
      driven.add(new IuiScrubber(subject, { scheduler, halfLife }).to(progress.peek(), { jump: true }));
      return link;
    },
    update,
    dispose,
  };
  return link;
}

export interface IuiVisibleOptions {
  /** Share of the element that has to be visible, 0 to 1. */
  amount?: number;
  /** Grows or shrinks the view, as in CSS margin. */
  margin?: string;
  once?: boolean;
}

/**
 * Calls `enter` when an element comes into view. What it returns runs when the element
 * leaves. Without browser support the element counts as visible, so nothing stays hidden.
 */
export function iuiWhenVisible(element: Element, enter: () => void | (() => void), options: IuiVisibleOptions = {}): () => void {
  const { amount = 0, margin = "0px", once = false } = options;
  let leave: void | (() => void);
  let inside = false;
  let stopped = false;
  if (typeof IntersectionObserver !== "function") {
    leave = enter();
    return iuiOwned(() => leave?.());
  }
  const share = iuiClamp(amount, 0, 1);
  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries[entries.length - 1]!;
      // An element taller than the view can never show in full, so filling the view counts too.
      const fills = entry.rootBounds !== null && entry.intersectionRect.height >= entry.rootBounds.height * 0.98;
      const visible = entry.isIntersecting && (entry.intersectionRatio >= share - 1e-3 || fills);
      if (visible === inside) return;
      inside = visible;
      if (visible) {
        leave = enter();
        if (once) observer.disconnect();
        if (stopped) leave?.();
      } else {
        leave?.();
        leave = undefined;
      }
    },
    { rootMargin: margin, threshold: share === 0 ? [0] : Array.from({ length: 21 }, (_, i) => i / 20).concat(share) },
  );
  observer.observe(element);
  return iuiOwned(() => {
    stopped = true;
    observer.disconnect();
    if (inside) leave?.();
    inside = false;
  });
}

/** Plays a timeline only while its element is on screen, which saves power on long pages. */
export function iuiPlayWhenVisible(element: Element, timeline: IuiTimeline, options: IuiVisibleOptions = {}): () => void {
  return iuiWhenVisible(
    element,
    () => {
      timeline.play();
      return () => void timeline.pause();
    },
    options,
  );
}
