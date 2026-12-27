import { iuiReportError } from "../core/errors.ts";
import { iuiClamp, iuiLerp } from "../core/math.ts";
import type { IuiBox } from "../core/matrix.ts";
import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { iuiOwn } from "../core/scope.ts";
import { iuiMotionGuard } from "../craft/preference.ts";
import { type IuiEaseInput, iuiResolveEase } from "../timeline/easing.ts";

export interface IuiFlipOptions {
  /** Time in ms. */
  duration?: number;
  ease?: IuiEaseInput;
  /** Animate the size too. Turn it off for text, which would look squeezed meanwhile. */
  size?: boolean;
  /** Fade in elements that were not there before. */
  enter?: boolean;
  /**
   * Name that ties an old element to the new one that takes its place, which then
   * glides from there. Reads `data-iui-key` when left out.
   */
  key?: (element: HTMLElement) => string | undefined;
  scheduler?: IuiScheduler;
}

/** How much a box is moved and scaled around its middle, in the space of the page. */
interface Distortion {
  scaleX: number;
  scaleY: number;
  /** Page position of a point: `scale * point + shift`. */
  shiftX: number;
  shiftY: number;
}

const STILL: Distortion = { scaleX: 1, scaleY: 1, shiftX: 0, shiftY: 0 };

/**
 * Transform that makes an element lying at `rest` appear at `wanted`, although its
 * ancestors are being moved and scaled at the same time.
 */
export function iuiFlipTransform(rest: IuiBox, wanted: IuiBox, outer: Distortion = STILL): { x: number; y: number; scaleX: number; scaleY: number; result: Distortion } {
  const scaleX = rest.width > 0 ? wanted.width / rest.width / outer.scaleX : 1;
  const scaleY = rest.height > 0 ? wanted.height / rest.height / outer.scaleY : 1;
  const [cx, cy] = [rest.x + rest.width / 2, rest.y + rest.height / 2];
  const [wx, wy] = [wanted.x + wanted.width / 2, wanted.y + wanted.height / 2];
  const x = (wx - (outer.scaleX * cx + outer.shiftX)) / outer.scaleX;
  const y = (wy - (outer.scaleY * cy + outer.shiftY)) / outer.scaleY;
  const [totalX, totalY] = [scaleX * outer.scaleX, scaleY * outer.scaleY];
  return { x, y, scaleX, scaleY, result: { scaleX: totalX, scaleY: totalY, shiftX: wx - totalX * cx, shiftY: wy - totalY * cy } };
}

interface Item {
  element: HTMLElement;
  first: IuiBox | null;
  last: IuiBox;
  /** Transform the element has by itself, as if it turned around its middle. */
  own: Matrix;
  opacity: number;
  /** Styles as they were written on the element. */
  style: Record<"transform" | "transformOrigin" | "borderRadius" | "opacity" | "transition", string>;
  parent: Item | null;
  radius: [number, number];
}

interface Run {
  finish(): void;
}

const running = new WeakMap<Element, Run>();

/** Position on the page. Scrolling between two measurements therefore does not count as a move. */
function measure(element: Element): IuiBox {
  const { x, y, width, height } = element.getBoundingClientRect();
  const page = element.ownerDocument.defaultView!;
  let [left, top] = [x + page.scrollX, y + page.scrollY];
  for (let up = element.parentElement; up && up !== up.ownerDocument.documentElement && up !== up.ownerDocument.body; up = up.parentElement) {
    left += up.scrollLeft;
    top += up.scrollTop;
  }
  return { x: left, y: top, width, height };
}

type Matrix = readonly [number, number, number, number, number, number];

function readTransform(element: HTMLElement, computed: CSSStyleDeclaration): Matrix {
  const numbers = (computed.transform.match(/-?[\d.]+(?:e[-+]?\d+)?/g) ?? []).map(Number);
  const is3d = computed.transform.startsWith("matrix3d");
  if (is3d) numbers.shift();
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = is3d ? [0, 1, 4, 5, 12, 13].map((i) => numbers[i]!) : numbers;
  const [ox = 0, oy = 0] = computed.transformOrigin.split(" ").map((part) => Number.parseFloat(part) || 0);
  const [dx, dy] = [ox - element.offsetWidth / 2, oy - element.offsetHeight / 2];
  return [a, b, c, d, e + dx - a * dx - c * dy, f + dy - b * dx - d * dy];
}

const readRadius = (element: Element) => Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;

/**
 * Lets elements glide to their new places after the page changed. Measures, runs `change`,
 * measures again and plays the difference. Starting over midway continues from what is seen.
 * Resolves when everything has arrived.
 */
export async function iuiFlip(
  elements: Iterable<HTMLElement> | (() => Iterable<HTMLElement>),
  change: () => void | Promise<void>,
  options: IuiFlipOptions = {},
): Promise<void> {
  const { duration = 400, size = true, enter = true } = options;
  const ease = iuiResolveEase(options.ease ?? "snappy");
  const scheduler = options.scheduler ?? iuiDefaultScheduler();
  const key = options.key ?? ((element: HTMLElement) => element.dataset.iuiKey);
  const list = () => [...(typeof elements === "function" ? elements() : elements)];
  const before = new Map(list().filter((element) => element.isConnected).map((element) => [element, { box: measure(element), radius: readRadius(element) }]));
  const named = new Map([...before].flatMap(([element, known]) => (key(element) === undefined ? [] : [[key(element)!, known] as const])));
  for (const element of before.keys()) running.get(element)?.finish();
  await change();
  const present = list().filter((element) => element.isConnected);
  for (const element of present) running.get(element)?.finish();
  if (!iuiMotionGuard.plan("move").run || duration <= 0) return;

  const items = present
    .map((element): Item => {
      const { transform, transformOrigin, borderRadius, opacity, transition } = element.style;
      const computed = getComputedStyle(element);
      const known = before.get(element) ?? named.get(key(element) ?? "");
      const radius = readRadius(element);
      return {
        element,
        first: known?.box ?? null,
        last: measure(element),
        own: readTransform(element, computed),
        opacity: Number(computed.opacity),
        style: { transform, transformOrigin, borderRadius, opacity, transition },
        parent: null,
        radius: [known?.radius ?? radius, radius],
      };
    })
    // Outer elements first, since inner ones have to make up for what those do.
    .sort((a, b) => (a.element.compareDocumentPosition(b.element) & 4 ? -1 : 1));
  const byElement = new Map(items.map((item) => [item.element as Element, item]));
  for (const item of items) {
    for (let up = item.element.parentElement; up && !item.parent; up = up.parentElement) item.parent = byElement.get(up) ?? null;
  }
  const moved = ({ first, last }: Item) => first === null || Math.abs(first.x - last.x) + Math.abs(first.y - last.y) + Math.abs(first.width - last.width) + Math.abs(first.height - last.height) > 0.5;
  if (!items.some(moved)) return;

  await new Promise<void>((resolve) => {
    // Transitions from the stylesheet would lag behind every frame drawn here.
    for (const { element } of items) element.style.transition = "none";
    const draw = (t: number) => {
      const distortions = new Map<Item, Distortion>();
      for (const item of items) {
        const { element, last, own, radius } = item;
        const outer = item.parent ? distortions.get(item.parent)! : STILL;
        if (!item.first) {
          distortions.set(item, outer);
          if (enter) element.style.opacity = String(iuiClamp(t, 0, 1) * item.opacity);
          continue;
        }
        const mix = (key: keyof IuiBox) => iuiLerp(item.first![key], last[key], t);
        const wanted = size
          ? { x: mix("x"), y: mix("y"), width: mix("width"), height: mix("height") }
          : { x: mix("x"), y: mix("y"), width: last.width, height: last.height };
        const { x, y, scaleX, scaleY, result } = iuiFlipTransform(last, wanted, outer);
        distortions.set(item, result);
        element.style.transformOrigin = "50% 50%";
        const [a, b, c, d, e, f] = own;
        const numbers = [a * scaleX, b * scaleY, c * scaleX, d * scaleY, x + e, y + f];
        element.style.transform = `matrix(${numbers.map((n) => n.toFixed(5)).join(", ")})`;
        const corner = iuiLerp(radius[0], radius[1], t);
        // Divided by the scale, so that corners stay round while the box is stretched.
        if (corner > 0 && result.scaleX > 0 && result.scaleY > 0) element.style.borderRadius = `${(corner / result.scaleX).toFixed(3)}px / ${(corner / result.scaleY).toFixed(3)}px`;
      }
    };
    const run: Run = {
      finish: () => {
        stop();
        for (const { element, style } of items) {
          if (running.get(element) !== run) continue;
          running.delete(element);
          Object.assign(element.style, style);
        }
        disown();
        resolve();
      },
    };
    for (const { element } of items) running.set(element, run);
    let elapsed = 0;
    const stop = scheduler.every("render", ({ delta }) => {
      elapsed += delta;
      if (elapsed >= duration) return run.finish();
      try {
        draw(ease(elapsed / duration));
      } catch (error) {
        iuiReportError(error);
        run.finish();
      }
    });
    const disown = iuiOwn(() => run.finish());
    // Drawn at once, before the browser gets to show the new places.
    draw(0);
  });
}

/** Opens or closes an element by its height, to and from its natural size. Calling it again midway turns around. */
export async function iuiExpand(element: HTMLElement, open: boolean, options: Pick<IuiFlipOptions, "duration" | "ease" | "scheduler"> = {}): Promise<void> {
  const { duration = 280 } = options;
  const ease = iuiResolveEase(options.ease ?? "snappy");
  const scheduler = options.scheduler ?? iuiDefaultScheduler();
  const from = element.hidden ? 0 : element.offsetHeight;
  running.get(element)?.finish();
  element.hidden = false;
  element.inert = !open;
  const natural = element.offsetHeight;
  const to = open ? natural : 0;
  if (!iuiMotionGuard.plan("move").run || duration <= 0 || from === to) {
    element.hidden = !open;
    return;
  }
  const { height, minHeight, overflow, boxSizing, paddingTop, paddingBottom, transition } = element.style;
  const computed = getComputedStyle(element);
  const padding = [computed.paddingTop, computed.paddingBottom].map(Number.parseFloat) as [number, number];
  Object.assign(element.style, { minHeight: "0", overflow: "hidden", boxSizing: "border-box", transition: "none" });
  const draw = (size: number) => {
    // Padding shrinks along, since a box can never be smaller than its padding.
    const share = iuiClamp(size / natural, 0, 1);
    Object.assign(element.style, { height: `${size.toFixed(2)}px`, paddingTop: `${padding[0] * share}px`, paddingBottom: `${padding[1] * share}px` });
  };
  await new Promise<void>((resolve) => {
    let elapsed = 0;
    const finish = () => {
      if (running.get(element) !== run) return;
      running.delete(element);
      stop();
      Object.assign(element.style, { height, minHeight, overflow, boxSizing, paddingTop, paddingBottom, transition });
      element.hidden = !open;
      disown();
      resolve();
    };
    const run: Run = { finish };
    const stop = scheduler.every("render", ({ delta }) => {
      elapsed += delta;
      if (elapsed >= duration) finish();
      else draw(Math.max(0, iuiLerp(from, to, ease(elapsed / duration))));
    });
    running.set(element, run);
    const disown = iuiOwn(finish);
    draw(from);
  });
}
