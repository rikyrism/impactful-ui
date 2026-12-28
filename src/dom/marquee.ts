import { iuiHasDom } from "../core/env.ts";
import { IuiError } from "../core/errors.ts";
import { iuiOwned } from "../core/scope.ts";
import { iuiMotionGuard } from "../craft/preference.ts";

export interface IuiMarqueeOptions {
  /** Speed in px per second. Below zero it runs the other way. */
  speed?: number;
  /** Room between two rounds in px. */
  gap?: number;
  axis?: "x" | "y";
  /** Stands still while a mouse is over it or something inside has the focus. Default true. */
  pauseOnHover?: boolean;
}

export interface IuiMarquee {
  /** Speed in px per second. Changing it never makes the content jump. */
  speed: number;
  readonly isPlaying: boolean;
  play(): void;
  pause(): void;
  /** Measures again. Changes in size are noticed without it. */
  update(): void;
  /** Puts the original content back. */
  dispose(): void;
}

/** How many copies of the content cover the frame at every moment, the original included. */
export function iuiMarqueeCopies(frame: number, content: number, gap: number): number {
  return content + gap > 0 ? Math.max(2, Math.ceil(frame / (content + gap)) + 1) : 1;
}

/**
 * Lets the content of an element run through it without end. The browser moves it by itself,
 * so it stays smooth while the page is busy. With less motion wanted it stands still and can
 * be scrolled by hand. Offer a button that calls `pause()` when it runs longer than five seconds.
 */
export function iuiMarquee(element: HTMLElement, options: IuiMarqueeOptions = {}): IuiMarquee {
  if (!iuiHasDom()) throw new IuiError("unsupported", "a marquee needs a browser; create it after the page has loaded");
  const { gap = 32, axis = "x", pauseOnHover = true } = options;
  const page = element.ownerDocument;
  const vertical = axis === "y";
  const before = element.getAttribute("style");
  const original = [...element.childNodes];
  const belt = page.createElement("div");
  const first = page.createElement("div");
  first.append(...original);
  belt.append(first);
  const row = { display: "flex", flexDirection: vertical ? "column" : "row", flexShrink: "0", gap: `${gap}px` };
  Object.assign(belt.style, row, { width: vertical ? "auto" : "max-content", willChange: "transform" });
  Object.assign(first.style, row, vertical ? {} : { alignItems: "center" });
  element.replaceChildren(belt);
  let speed = options.speed ?? 60;
  let wanted = true;
  let held = false;
  let size = -1;
  let motion: Animation | null = null;

  const apply = () => {
    const runs = wanted && !held && speed !== 0 && iuiMotionGuard.plan("ambient").run;
    if (!motion) return;
    if (runs) motion.play();
    else motion.pause();
  };
  const update = () => {
    const calm = !iuiMotionGuard.plan("ambient").run;
    Object.assign(element.style, { overflow: calm ? "auto" : "hidden" });
    const [frame, content] = vertical ? [element.clientHeight, first.offsetHeight] : [element.clientWidth, first.offsetWidth];
    const copies = calm || content === 0 ? 1 : iuiMarqueeCopies(frame, content, gap);
    while (belt.children.length > copies) belt.lastElementChild!.remove();
    while (belt.children.length < copies) belt.append(copyOf(first));
    if (calm || content === 0) {
      motion?.cancel();
      motion = null;
      size = -1;
      return;
    }
    if (content + gap === size && motion) return apply();
    // The share of the way done so far is kept, whatever the new length is.
    const share = motion ? shareOf(motion) : speed < 0 ? 1 : 0;
    motion?.cancel();
    size = content + gap;
    const name = vertical ? "translateY" : "translateX";
    motion = belt.animate([{ transform: `${name}(0)` }, { transform: `${name}(${-size}px)` }], { duration: size, iterations: Infinity });
    // Far from the start, so that running backwards never reaches it.
    motion.currentTime = (1e6 + share) * size;
    motion.playbackRate = speed / 1000;
    apply();
  };
  const hold = () => {
    held = pauseOnHover && (element.matches(":hover") || element.matches(":focus-within"));
    apply();
  };
  const watched = ["pointerenter", "pointerleave", "focusin", "focusout"] as const;
  const later = () => queueMicrotask(hold);
  if (pauseOnHover) for (const type of watched) element.addEventListener(type, later);
  const view = page.defaultView!;
  const observer = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(update) : null;
  observer?.observe(element);
  observer?.observe(first);
  const edits = new view.MutationObserver(() => {
    while (belt.children.length > 1) belt.lastElementChild!.remove();
    update();
  });
  edits.observe(first, { childList: true, subtree: true, characterData: true, attributes: true });
  const stopGuard = iuiMotionGuard.onChange(update);
  update();
  const dispose = iuiOwned(() => {
    stopGuard();
    observer?.disconnect();
    edits.disconnect();
    for (const type of watched) element.removeEventListener(type, later);
    motion?.cancel();
    motion = null;
    element.replaceChildren(...first.childNodes);
    if (before === null) element.removeAttribute("style");
    else element.setAttribute("style", before);
  });
  return {
    get speed() {
      return speed;
    },
    set speed(value) {
      if (!Number.isFinite(value)) throw new IuiError("invalid-argument", "speed must be a finite number");
      speed = value;
      if (motion && value !== 0) motion.playbackRate = value / 1000;
      apply();
    },
    get isPlaying() {
      return motion?.playState === "running";
    },
    play() {
      wanted = true;
      apply();
    },
    pause() {
      wanted = false;
      apply();
    },
    update,
    dispose,
  };
}

const shareOf = (motion: Animation) => motion.effect?.getComputedTiming().progress ?? 0;

/** Copies are only for the eye: nobody can reach, hear or address them. */
function copyOf(first: HTMLElement): HTMLElement {
  const copy = first.cloneNode(true) as HTMLElement;
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  for (const element of copy.querySelectorAll("[id]")) element.removeAttribute("id");
  return copy;
}
