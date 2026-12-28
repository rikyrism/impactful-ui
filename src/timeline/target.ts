import { iuiHasDom } from "../core/env.ts";
import { IuiError } from "../core/errors.ts";

export type IuiValue = number | string;

/** What was there before an animation touched a property. */
export interface IuiOrigin {
  value: IuiValue;
  restore(): void;
}

/** Teaches the timeline how to read and write one kind of object. */
export interface IuiTargetAdapter<T extends object = object> {
  accepts(target: object): target is T;
  capture(target: T, key: string): IuiOrigin;
  write(target: T, key: string, value: IuiValue): void;
  /** Adds missing units and similar. Runs once per authored value. */
  prepare?(target: T, key: string, value: IuiValue): IuiValue;
  /** True for properties in which a plain number has a meaning of its own, so it never borrows a unit. */
  isUnitless?(key: string): boolean;
  /** Runs once after all properties of a target were written in a frame. */
  flush?(target: T): void;
}

/** One object, a CSS selector, or any nesting of lists of those. */
export type IuiTargets = object | string | null | undefined | Iterable<IuiTargets>;

const customAdapters: IuiTargetAdapter[] = [];

/** Adds support for foreign objects. Later registrations are asked first. */
export function iuiRegisterAdapter<T extends object>(adapter: IuiTargetAdapter<T>): () => void {
  const entry = adapter as unknown as IuiTargetAdapter;
  customAdapters.unshift(entry);
  return () => {
    const at = customAdapters.indexOf(entry);
    if (at >= 0) customAdapters.splice(at, 1);
  };
}

export function iuiAdapterFor(target: object): IuiTargetAdapter {
  for (const adapter of customAdapters) if (adapter.accepts(target)) return adapter;
  return elementAdapter.accepts(target) ? (elementAdapter as unknown as IuiTargetAdapter) : objectAdapter;
}

/** Flattens targets, drops empty entries and duplicates, and looks up selectors. */
export function iuiCollectTargets(input: IuiTargets): object[] {
  const found = new Set<object>();
  const visit = (item: IuiTargets): void => {
    if (item === null || item === undefined) return;
    if (typeof item === "string") {
      if (iuiHasDom()) for (const element of document.querySelectorAll(item)) found.add(element);
    } else if (typeof item !== "object" && typeof item !== "function") {
      throw new IuiError("invalid-argument", `${String(item)} cannot be animated`);
    } else if (!isElement(item) && typeof (item as Iterable<IuiTargets>)[Symbol.iterator] === "function") {
      for (const inner of item as Iterable<IuiTargets>) visit(inner);
    } else found.add(item);
  };
  visit(input);
  return [...found];
}

const objectAdapter: IuiTargetAdapter = {
  accepts: (_target): _target is object => true,
  capture(target, key) {
    const record = target as Record<string, unknown>;
    const had = key in record;
    const value = record[key];
    return {
      value: typeof value === "number" || typeof value === "string" ? value : 0,
      restore() {
        if (had) record[key] = value;
        else delete record[key];
      },
    };
  },
  write(target, key, value) {
    (target as Record<string, IuiValue>)[key] = value;
  },
};

type StyledElement = (HTMLElement | SVGElement) & { style: CSSStyleDeclaration };

function isElement(target: object): target is StyledElement {
  return (target as Partial<Node>).nodeType === 1 && "style" in target;
}

/** Parts of a transform that can move on their own, in the order they are applied. */
const TRANSFORM_PARTS = new Map<string, { css: string; unit: string; rest: number }>([
  ["perspective", { css: "perspective", unit: "px", rest: 0 }],
  ["x", { css: "translateX", unit: "px", rest: 0 }],
  ["y", { css: "translateY", unit: "px", rest: 0 }],
  ["z", { css: "translateZ", unit: "px", rest: 0 }],
  ["rotate", { css: "rotate", unit: "deg", rest: 0 }],
  ["rotateX", { css: "rotateX", unit: "deg", rest: 0 }],
  ["rotateY", { css: "rotateY", unit: "deg", rest: 0 }],
  ["scale", { css: "scale", unit: "", rest: 1 }],
  ["scaleX", { css: "scaleX", unit: "", rest: 1 }],
  ["scaleY", { css: "scaleY", unit: "", rest: 1 }],
  ["skewX", { css: "skewX", unit: "deg", rest: 0 }],
  ["skewY", { css: "skewY", unit: "deg", rest: 0 }],
]);

const UNITLESS = new Set(
  "opacity zIndex fontWeight lineHeight flex flexGrow flexShrink order zoom orphans widows columnCount fillOpacity strokeOpacity stopOpacity strokeMiterlimit aspectRatio animationIterationCount tabSize gridRow gridColumn".split(
    " ",
  ),
);

interface TransformState {
  parts: Map<string, IuiValue>;
  /** Transform the author had set, applied after the animated parts. */
  base: string;
  inline: string;
}

const transforms = new WeakMap<object, TransformState>();

const dashed = (key: string) => (key.startsWith("--") ? key : key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));

function composeTransform({ parts, base }: TransformState): string {
  let text = "";
  for (const [key, { css, unit, rest }] of TRANSFORM_PARTS) {
    const value = parts.get(key);
    if (value === undefined || Number(value) === rest) continue;
    text += `${css}(${typeof value === "number" ? `${value}${unit}` : value}) `;
  }
  return (text + base).trim();
}

/**
 * Styles that show the given values without animating them, for markup made on a server.
 * Takes the same names as a timeline, such as `x`, `scale` and `opacity`.
 */
export function iuiRestingStyle(values: Readonly<Record<string, IuiValue>>, transform = ""): Record<string, string> {
  const parts = new Map(Object.entries(values).filter(([key]) => TRANSFORM_PARTS.has(key)));
  const style: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (!parts.has(key)) style[key] = typeof value === "number" && !UNITLESS.has(key) && !key.startsWith("--") ? `${value}px` : String(value);
  }
  const moved = composeTransform({ parts, base: transform, inline: transform });
  if (moved) style.transform = moved;
  return style;
}

/** Path data is an attribute: as a style it would need another notation. */
const isStyle = (element: StyledElement, key: string) => key.startsWith("--") || (key !== "d" && key in element.style);

/** Name of the style that shows an animated property, or `null` when it is no style of this element. */
export function iuiStyleOf(target: object, key: string): string | null {
  if (!isElement(target)) return null;
  return TRANSFORM_PARTS.has(key) ? "transform" : isStyle(target, key) ? dashed(key) : null;
}

const elementAdapter: IuiTargetAdapter<StyledElement> = {
  accepts: (target): target is StyledElement => isElement(target),

  capture(element, key) {
    const part = TRANSFORM_PARTS.get(key);
    if (part) {
      let state = transforms.get(element);
      if (!state) {
        const inline = element.style.transform;
        const computed = inline || getComputedStyle(element).transform;
        state = { parts: new Map(), base: computed === "none" ? "" : computed, inline };
        transforms.set(element, state);
      }
      const { parts } = state;
      const previous = parts.get(key);
      return {
        value: previous ?? part.rest,
        restore() {
          if (previous === undefined) parts.delete(key);
          else parts.set(key, previous);
          if (parts.size > 0) applyTransform(element);
          else {
            element.style.transform = state.inline;
            transforms.delete(element);
            tidyStyle(element);
          }
        },
      };
    }
    if (isStyle(element, key)) {
      const name = dashed(key);
      const inline = element.style.getPropertyValue(name);
      const priority = element.style.getPropertyPriority(name);
      const shown = getComputedStyle(element).getPropertyValue(name).trim() || inline;
      return {
        value: /^[+-]?[\d.]+$/.test(shown) ? Number(shown) : shown,
        restore() {
          if (inline) element.style.setProperty(name, inline, priority);
          else element.style.removeProperty(name);
          tidyStyle(element);
        },
      };
    }
    if (element.hasAttribute(key) || !(key in element)) {
      const text = element.getAttribute(key);
      return {
        value: text === null ? 0 : text.trim() !== "" && Number.isFinite(Number(text)) ? Number(text) : text,
        restore() {
          if (text === null) element.removeAttribute(key);
          else element.setAttribute(key, text);
        },
      };
    }
    return objectAdapter.capture(element, key);
  },

  isUnitless: (key) => UNITLESS.has(key),

  prepare(element, key, value) {
    if (typeof value !== "number" || TRANSFORM_PARTS.has(key)) return value;
    // Read back, a line height is always a length, and only two lengths can be mixed.
    if (key === "lineHeight") return `${value * Number.parseFloat(getComputedStyle(element).fontSize)}px`;
    if (key.startsWith("--") || UNITLESS.has(key) || !isStyle(element, key)) return value;
    return `${value}px`;
  },

  write(element, key, value) {
    if (TRANSFORM_PARTS.has(key)) transforms.get(element)?.parts.set(key, value);
    else if (isStyle(element, key)) element.style.setProperty(dashed(key), String(value));
    else if (element.hasAttribute(key) || !(key in element)) element.setAttribute(key, String(value));
    else objectAdapter.write(element, key, value);
  },

  flush: (element) => applyTransform(element),
};

function applyTransform(element: StyledElement): void {
  const state = transforms.get(element);
  if (!state) return;
  const text = composeTransform(state);
  if (element.style.transform !== text) element.style.transform = text;
}

/** Leaves no empty `style=""` behind. */
function tidyStyle(element: StyledElement): void {
  if (element.getAttribute("style") === "") element.removeAttribute("style");
}
