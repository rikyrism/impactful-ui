import { IuiError } from "../core/errors.ts";
import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { iuiOwned } from "../core/scope.ts";
import { iuiMotionGuard } from "../craft/preference.ts";
import { IuiMover } from "../physics/mover.ts";
import { IUI_SPRINGS } from "../physics/spring.ts";
import { iuiFlip } from "./flip.ts";
import { type IuiPan, iuiOnPan } from "./gesture.ts";

/** Copy of a list with one entry moved to another place. */
export function iuiMoveEntry<T>(list: readonly T[], from: number, to: number): T[] {
  const copy = [...list];
  if (from < 0 || from >= copy.length) return copy;
  const [entry] = copy.splice(from, 1) as [T];
  copy.splice(Math.min(Math.max(0, to), copy.length), 0, entry);
  return copy;
}

/** How boxes are arranged: below each other, side by side, or in rows that wrap. */
export function iuiListFlow(boxes: readonly IuiBox[]): "x" | "y" | "grid" {
  let [beside, below] = [false, false];
  for (let i = 1; i < boxes.length; i++) {
    const [a, b] = [boxes[i - 1]!, boxes[i]!];
    beside ||= b.x >= a.x + a.width - 1 || b.x + b.width <= a.x + 1;
    below ||= b.y >= a.y + a.height - 1;
  }
  return beside && below ? "grid" : beside ? "x" : "y";
}

/**
 * Place that something being dragged should take. `boxes` are the resting places in their
 * present order, `offset` is how far number `index` has been moved. A neighbour gives way as
 * soon as the leading edge has passed its middle, which holds for any mix of sizes and never
 * makes two entries swap back and forth.
 */
export function iuiSortIndex(boxes: readonly IuiBox[], index: number, offset: IuiPoint): number {
  const own = boxes[index];
  if (!own) return index;
  const flow = iuiListFlow(boxes);
  if (flow === "grid") {
    const at = { x: own.x + own.width / 2 + offset.x, y: own.y + own.height / 2 + offset.y };
    const far = (box: IuiBox) => Math.hypot(box.x + box.width / 2 - at.x, box.y + box.height / 2 - at.y);
    let best = index;
    // It has to be clearly closer, or it would flicker on the border between two places.
    let least = far(own) * 0.8;
    boxes.forEach((box, i) => {
      if (i !== index && far(box) < least) [best, least] = [i, far(box)];
    });
    return best;
  }
  const [start, size] = flow === "x" ? (["x", "width"] as const) : (["y", "height"] as const);
  // In lists that run from right to left, later entries lie further left.
  const sign = flow === "x" && boxes.length > 1 && boxes[1]!.x < boxes[0]!.x ? -1 : 1;
  const middle = (box: IuiBox) => box[start] + box[size] / 2;
  const low = own[start] + offset[flow];
  const high = low + own[size];
  const [ahead, behind] = sign === 1 ? [high, low] : [low, high];
  let to = index;
  while (to < boxes.length - 1 && (ahead - middle(boxes[to + 1]!)) * sign > 0) to++;
  if (to === index) while (to > 0 && (behind - middle(boxes[to - 1]!)) * sign < 0) to--;
  return to;
}

export interface IuiSortableOptions {
  /** Which children take part. All of them by default. */
  items?: string;
  /** Part of an entry that it is dragged by. Without one, fingers have to rest on it for a moment first. */
  handle?: string;
  /** Text that names an entry for screen readers. Its own text by default. */
  name?: (item: HTMLElement) => string;
  /** What is said aloud while sorting with the keyboard. Replace it to speak another language. */
  say?: (event: { kind: "grab" | "move" | "drop" | "cancel"; name: string; place: number; total: number }) => string;
  /**
   * Puts the elements back into their old order before `onSort` runs. Needed when something
   * else, such as React, draws the list from its data.
   */
  controlled?: boolean;
  scheduler?: IuiScheduler;
  onGrab?: (item: HTMLElement) => void;
  /** Runs once after a move that changed something. */
  onSort?: (move: { from: number; to: number; item: HTMLElement; items: HTMLElement[] }) => void;
}

export interface IuiSortable {
  /** Entries in their present order. */
  readonly items: HTMLElement[];
  /** Moves an entry with the same gliding as by hand. */
  move(from: number, to: number): void;
  dispose(): void;
}

const SPOKEN = {
  grab: "%name grabbed. Place %place of %total. Use the arrow keys to move it, space to drop it, escape to cancel.",
  move: "%name is now in place %place of %total.",
  drop: "%name dropped in place %place of %total.",
  cancel: "Sorting cancelled. %name is back in place %place of %total.",
};

/** Distance from the edge of a scrolling box at which it begins to scroll along, in px. */
const EDGE = 48;

/**
 * Lets people bring the children of an element into another order: by mouse, by finger, or with
 * the keyboard, where space picks an entry up, arrows move it and escape puts it back. The
 * others glide out of the way. Works for columns, rows and grids with entries of any size.
 */
export function iuiSortable(list: HTMLElement, options: IuiSortableOptions = {}): IuiSortable {
  const { handle, controlled = false } = options;
  const scheduler = options.scheduler ?? iuiDefaultScheduler();
  const page = list.ownerDocument;
  const view = page.defaultView!;
  const entries = () => ([...list.children] as HTMLElement[]).filter((child) => !options.items || child.matches(options.items));
  const voice = page.createElement("span");
  voice.setAttribute("aria-live", "assertive");
  Object.assign(voice.style, { position: "fixed", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" });
  page.body.append(voice);
  const say = (kind: keyof typeof SPOKEN, item: HTMLElement) => {
    const items = entries();
    const name = options.name?.(item) ?? (item.getAttribute("aria-label") || item.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const event = { kind, name, place: items.indexOf(item) + 1, total: items.length };
    voice.textContent = options.say?.(event) ?? SPOKEN[kind].replace(/%(\w+)/g, (_, key: "name" | "place" | "total") => String(event[key]));
  };

  /** Puts an entry in another place and lets everything else glide there. */
  const place = (item: HTMLElement, to: number, except: HTMLElement | null) => {
    const items = entries();
    const from = items.indexOf(item);
    const next = iuiMoveEntry(items, from, to);
    // An element that a finger holds must stay on the page, or the browser forgets the finger.
    const change = except ? () => step(item, items.slice(Math.min(from, to), Math.max(from, to) + 1), to > from) : () => arrange(next);
    void iuiFlip(items.filter((other) => other !== except), change, { duration: 260, scheduler });
  };
  const step = (item: HTMLElement, passed: readonly HTMLElement[], forward: boolean) => {
    const others = passed.filter((other) => other !== item);
    if (forward) item.before(...others);
    else item.after(...others);
  };
  /** Keeps strangers between the entries, such as comments and separators, where they are. */
  const arrange = (order: readonly HTMLElement[]) => {
    const slots = entries().map((item) => {
      const slot = page.createComment("");
      item.before(slot);
      return slot;
    });
    const focused = page.activeElement as HTMLElement | null;
    order.forEach((item, i) => slots[i]!.replaceWith(item));
    // Moving an element takes the focus away from it.
    if (focused && list.contains(focused) && page.activeElement !== focused) focused.focus({ preventScroll: true });
  };
  const finish = (item: HTMLElement, before: readonly HTMLElement[]) => {
    const items = entries();
    const [from, to] = [before.indexOf(item), items.indexOf(item)];
    if (from === to || from < 0) return;
    if (controlled) arrange(before);
    options.onSort?.({ from, to, item, items });
  };

  let drag: { item: HTMLElement; before: HTMLElement[]; end(cancelled: boolean): void } | null = null;
  const returning = new Map<HTMLElement, () => void>();

  const grab = (item: HTMLElement, start: IuiPan) => {
    if (drag) return;
    returning.get(item)?.();
    if (keyed) release(false);
    const before = entries();
    const style = { translate: item.style.translate, transition: item.style.transition, zIndex: item.style.zIndex, position: item.style.position, pointerEvents: item.style.pointerEvents };
    const first = item.getBoundingClientRect();
    // The entry hangs from the pointer by the place where it was picked up.
    const grip = { x: start.x - start.offset.x - first.left, y: start.y - start.offset.y - first.top };
    let pointer: IuiPoint = { x: start.x, y: start.y };
    let shown: IuiPoint = { x: 0, y: 0 };
    const flow = iuiListFlow(before.map(resting));
    Object.assign(item.style, { transition: "none", zIndex: "1", pointerEvents: "none" });
    if (getComputedStyle(item).position === "static") item.style.position = "relative";
    item.dataset.iuiDragging = "";
    options.onGrab?.(item);
    const draw = (x: number, y: number) => {
      shown = { x, y };
      item.style.translate = `${x.toFixed(2)}px ${y.toFixed(2)}px`;
    };
    const follow = () => {
      const seen = item.getBoundingClientRect();
      const rest = { x: seen.left - shown.x, y: seen.top - shown.y };
      const wanted = { x: flow === "y" ? 0 : pointer.x - grip.x - rest.x, y: flow === "x" ? 0 : pointer.y - grip.y - rest.y };
      const items = entries();
      const index = items.indexOf(item);
      if (index < 0) return end(true);
      const to = iuiSortIndex(items.map(resting), index, wanted);
      if (to === index) return draw(wanted.x, wanted.y);
      const [left, top] = [item.offsetLeft, item.offsetTop];
      place(item, to, item);
      draw(wanted.x + left - item.offsetLeft, wanted.y + top - item.offsetTop);
    };
    const scroller = scrollerOf(list);
    const stop = scheduler.every("update", ({ delta }) => {
      const moved = scrollAlong(scroller, pointer, flow, delta);
      if (moved) follow();
    });
    const end = (cancelled: boolean) => {
      if (drag?.item !== item) return;
      drag = null;
      stop();
      delete item.dataset.iuiDragging;
      item.style.pointerEvents = style.pointerEvents;
      if (cancelled) {
        const [left, top] = [item.offsetLeft, item.offsetTop];
        const items = entries();
        if (before.every((other) => items.includes(other)) && items.some((other, i) => other !== before[i])) {
          void iuiFlip(items.filter((other) => other !== item), () => arrange(before), { duration: 260, scheduler });
          draw(shown.x + left - item.offsetLeft, shown.y + top - item.offsetTop);
        }
      } else {
        // A controlled list is drawn anew at once, so the entry is measured again afterwards.
        const was = item.getBoundingClientRect();
        finish(item, before);
        if (controlled) {
          queueMicrotask(() => {
            const now = item.getBoundingClientRect();
            draw(shown.x + was.left - now.left, shown.y + was.top - now.top);
            home();
          });
          return;
        }
      }
      home();
    };
    const home = () => {
      const movers = { x: new IuiMover(shown.x, { scheduler, spring: IUI_SPRINGS.snappy }), y: new IuiMover(shown.y, { scheduler, spring: IUI_SPRINGS.snappy }) };
      const done = () => {
        returning.delete(item);
        movers.x.dispose();
        movers.y.dispose();
        Object.assign(item.style, style);
        if (item.getAttribute("style") === "") item.removeAttribute("style");
      };
      returning.set(item, done);
      if (!iuiMotionGuard.plan("move").run) return done();
      const moving = [movers.x, movers.y].filter((mover) => Math.abs(mover.value) > 0.5);
      if (moving.length === 0) return done();
      let left = moving.length;
      for (const mover of moving) {
        mover.onChange(() => draw(movers.x.value, movers.y.value));
        mover.onSettle(() => --left === 0 && done());
      }
      for (const mover of moving) mover.to(0);
    };
    drag = { item, before, end };
    moveDrag = (pan) => {
      pointer = { x: pan.x, y: pan.y };
      follow();
    };
    follow();
  };
  let moveDrag: (pan: IuiPan) => void = () => {};

  // Keyboard

  let keyed: { item: HTMLElement; before: HTMLElement[] } | null = null;
  const release = (cancelled: boolean) => {
    if (!keyed) return;
    const { item, before } = keyed;
    keyed = null;
    delete item.dataset.iuiDragging;
    if (cancelled) {
      const items = entries();
      if (before.every((other) => items.includes(other))) void iuiFlip(items, () => arrange(before), { duration: 260, scheduler });
      say("cancel", item);
    } else {
      say("drop", item);
      finish(item, before);
      if (controlled) queueMicrotask(() => gripOf(item).focus({ preventScroll: true }));
    }
  };
  const gripOf = (item: HTMLElement) => (handle && item.querySelector<HTMLElement>(handle)) || item;
  const keydown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const item = entries().find((entry) => gripOf(entry) === event.target);
    if (!item || drag) return;
    const isToggle = event.key === " " || (event.key === "Enter" && keyed !== null);
    if (!keyed) {
      if (!isToggle) return;
      event.preventDefault();
      keyed = { item, before: entries() };
      item.dataset.iuiDragging = "";
      return say("grab", item);
    }
    if (isToggle || event.key === "Escape") {
      event.preventDefault();
      return release(!isToggle);
    }
    const items = entries();
    const index = items.indexOf(item);
    const boxes = items.map(resting);
    const to = keyTarget(event.key, boxes, index);
    if (to === null) return;
    event.preventDefault();
    if (to === index) return;
    place(item, to, null);
    gripOf(item).scrollIntoView?.({ block: "nearest", inline: "nearest" });
    say("move", item);
  };
  const blur = () => {
    // Being moved takes the focus away for a moment as well.
    queueMicrotask(() => {
      if (keyed && page.activeElement !== gripOf(keyed.item)) release(false);
    });
  };
  list.addEventListener("keydown", keydown);
  list.addEventListener("focusout", blur);

  // Entries come and go, so each one is prepared when it appears.

  const prepared = new Map<HTMLElement, () => void>();
  const prepare = () => {
    const items = new Set(entries());
    for (const [item, undo] of prepared) {
      if (items.has(item)) continue;
      undo();
      prepared.delete(item);
    }
    for (const item of items) {
      if (prepared.has(item)) continue;
      const grip = gripOf(item);
      const [tab, role] = [grip.getAttribute("tabindex"), grip.getAttribute("aria-roledescription")];
      const isButton = /^(?:button|a)$/i.test(grip.nodeName);
      if (tab === null && !isButton) grip.tabIndex = 0;
      if (role === null) grip.setAttribute("aria-roledescription", "sortable");
      const stop = iuiOnPan(grip, {
        ...(handle ? {} : { hold: 260 }),
        onStart: (pan) => grab(item, pan),
        onMove: (pan) => {
          if (drag?.item === item) moveDrag(pan);
        },
        onEnd: (_pan, cancelled) => {
          if (drag?.item === item) drag.end(cancelled);
        },
      });
      prepared.set(item, () => {
        stop();
        if (tab === null && !isButton) grip.removeAttribute("tabindex");
        if (role === null) grip.removeAttribute("aria-roledescription");
      });
    }
  };
  prepare();
  const arrivals = new view.MutationObserver(prepare);
  arrivals.observe(list, { childList: true });
  const dispose = iuiOwned(() => {
    drag?.end(true);
    release(true);
    for (const done of [...returning.values()]) done();
    arrivals.disconnect();
    for (const undo of prepared.values()) undo();
    prepared.clear();
    list.removeEventListener("keydown", keydown);
    list.removeEventListener("focusout", blur);
    voice.remove();
  });
  return {
    get items() {
      return entries();
    },
    move(from, to) {
      const items = entries();
      const item = items[from];
      if (!item || to < 0 || to >= items.length) throw new IuiError("invalid-argument", `there is no way from place ${from} to ${to} in a list of ${items.length}`);
      if (from === to) return;
      place(item, to, null);
      finish(item, items);
    },
    dispose,
  };
}

/** Place in the layout, without any transform that is playing. */
const resting = (item: HTMLElement): IuiBox => ({ x: item.offsetLeft, y: item.offsetTop, width: item.offsetWidth, height: item.offsetHeight });

/** Where a key leads to, or `null` for keys that mean nothing here. */
function keyTarget(key: string, boxes: readonly IuiBox[], index: number): number | null {
  const last = boxes.length - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  const flow = iuiListFlow(boxes);
  const backwards = flow !== "y" && boxes.length > 1 && boxes[1]!.x < boxes[0]!.x && boxes[1]!.y < boxes[0]!.y + boxes[0]!.height;
  const step = key === "ArrowRight" ? (backwards ? -1 : 1) : key === "ArrowLeft" ? (backwards ? 1 : -1) : key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
  if (step === 0) return null;
  if (flow !== "grid" || key === "ArrowLeft" || key === "ArrowRight") return Math.min(last, Math.max(0, index + step));
  // Up and down lead to the entry of the next row that lies closest.
  const own = boxes[index]!;
  const rows = boxes.map((box, i) => ({ i, far: Math.abs(box.x + box.width / 2 - own.x - own.width / 2), rise: (box.y - own.y) * step })).filter(({ rise }) => rise > 1);
  const nearest = Math.min(...rows.map(({ rise }) => rise));
  return rows.filter(({ rise }) => rise < nearest + 1).sort((a, b) => a.far - b.far)[0]?.i ?? index;
}

function scrollerOf(element: HTMLElement): Element {
  const page = element.ownerDocument;
  for (let up: HTMLElement | null = element; up && up !== page.body; up = up.parentElement) {
    if (/auto|scroll/.test(`${getComputedStyle(up).overflowY} ${getComputedStyle(up).overflowX}`) && (up.scrollHeight > up.clientHeight || up.scrollWidth > up.clientWidth)) return up;
  }
  return page.scrollingElement ?? page.documentElement;
}

/** Scrolls while something is held near an edge, faster the closer it gets. */
function scrollAlong(scroller: Element, pointer: IuiPoint, flow: "x" | "y" | "grid", delta: number): boolean {
  const page = scroller.ownerDocument.defaultView!;
  const isPage = scroller === scroller.ownerDocument.scrollingElement;
  const box = isPage ? { left: 0, top: 0, right: page.innerWidth, bottom: page.innerHeight } : scroller.getBoundingClientRect();
  const push = (at: number, low: number, high: number) => {
    const edge = Math.min(EDGE, (high - low) / 4);
    const depth = at < low + edge ? (at - low - edge) / edge : at > high - edge ? (at - high + edge) / edge : 0;
    return Math.sign(depth) * Math.min(1, Math.abs(depth)) ** 2 * 1.2 * delta;
  };
  const [x, y] = [flow === "y" ? 0 : push(pointer.x, box.left, box.right), flow === "x" ? 0 : push(pointer.y, box.top, box.bottom)];
  if (x === 0 && y === 0) return false;
  const [left, top] = [scroller.scrollLeft, scroller.scrollTop];
  scroller.scrollBy({ left: x, top: y, behavior: "instant" });
  return scroller.scrollLeft !== left || scroller.scrollTop !== top;
}
