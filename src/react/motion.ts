"use client";

import { type CSSProperties, type ComponentPropsWithoutRef, type ElementType, type ReactElement, type Ref, createContext, createElement, useCallback, useContext, useRef, useState } from "react";
import { iuiMotionGuard } from "../craft/preference.ts";
import type { IuiEaseInput } from "../timeline/easing.ts";
import { type IuiValue, iuiRestingStyle } from "../timeline/target.ts";
import { IuiTimeline } from "../timeline/timeline.ts";
import { useClientLayoutEffect } from "./values.ts";

export interface IuiStateTiming {
  /** Length in ms. Default 300. */
  duration?: number;
  ease?: IuiEaseInput;
  /** Waits before this element and those inside it begin. */
  delay?: number;
  /** Time between the starts of the motion elements inside. Below zero, the last one goes first. */
  stagger?: number;
  /** Whether this element moves together with those inside it, `before` them or `after` them. */
  when?: "with" | "before" | "after";
}

/** How an element looks in one state. Name the same properties in every state. */
export interface IuiMotionState {
  to: Readonly<Record<string, IuiValue>>;
  timing?: IuiStateTiming;
}

/** States by name. A function gets the place among its neighbours, counted from zero. */
export type IuiMotionStates = Readonly<Record<string, IuiMotionState | ((index: number) => IuiMotionState)>>;

interface OwnProps<T extends ElementType> {
  /** Element to render. Default `div`. */
  as?: T;
  states?: IuiMotionStates;
  /** State to be in. Without it, the element follows the closest motion element around it that has one. */
  state?: string;
  /** State to come from when it first appears. Without it, nothing moves at first. */
  initial?: string;
  /** State in which it is taken off the page, once everything has arrived there. */
  goneIn?: string;
  /** Runs when it and everything inside has arrived in a state. Not called for motion that was cut short. */
  onArrive?: (state: string) => void;
  style?: CSSProperties;
  ref?: Ref<HTMLElement>;
}

export type IuiMotionProps<T extends ElementType = "div"> = OwnProps<T> & Omit<ComponentPropsWithoutRef<T>, keyof OwnProps<T>>;

/** Motion element as its surroundings see it. */
interface Knot {
  element: HTMLElement | null;
  states: IuiMotionStates;
  /** State shown or on its way to be shown. */
  shown: string | undefined;
  /** Whether the first look has been handed over from the markup to the timeline. */
  isTaken: boolean;
  isSettled: boolean;
  /** Transform that the page itself has given. */
  transform: string;
  inner: Set<Knot>;
}

const Surrounding = createContext<Knot | null>(null);

const stateOf = (knot: Knot, name: string | undefined, index: number): IuiMotionState | undefined => {
  const state = name !== undefined && Object.hasOwn(knot.states, name) ? knot.states[name] : undefined;
  return typeof state === "function" ? state(index) : state;
};

const inOrder = (knots: Iterable<Knot>): Knot[] =>
  [...knots].filter(({ element }) => element).sort((a, b) => (a.element!.compareDocumentPosition(b.element!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));

/** Gives elements whose look depends on their place the right one, which is not known while rendering. */
function settle(knot: Knot): void {
  knot.isSettled = true;
  inOrder(knot.inner).forEach((child, i) => {
    const isNew = !child.isSettled;
    settle(child);
    if (isNew && typeof child.states[child.shown ?? ""] === "function") {
      const state = stateOf(child, child.shown, i);
      if (state) new IuiTimeline().set(child.element, { ...state.to }).finish().stop();
    }
  });
}

/** Puts the way of an element and of everything inside into a timeline. Returns when all of it is done. */
function arrange(timeline: IuiTimeline, knot: Knot, name: string, from: number, index: number): number {
  const state = stateOf(knot, name, index);
  const { duration = 300, ease, delay = 0, stagger = 0, when = "with" } = state?.timing ?? {};
  const begin = from + delay;
  knot.shown = name;
  const inner = inOrder(knot.inner);
  const arrangeInner = (at: number) =>
    inner.reduce((end, child, i) => Math.max(end, arrange(timeline, child, name, at + (stagger < 0 ? inner.length - 1 - i : i) * Math.abs(stagger), i)), at);
  const own = state ? duration : 0;
  const innerEnd = arrangeInner(when === "before" ? begin + own : begin);
  const at = when === "after" ? innerEnd : begin;
  if (state && knot.element) timeline.to(knot.element, { ...state.to }, { at, duration, ...(ease === undefined ? {} : { ease }) });
  return Math.max(innerEnd, at + own);
}

/**
 * Element with named states, such as `open` and `closed`. Changing `state` moves it and every
 * motion element inside from wherever they are, in one timeline: together, one by one, or the
 * outer one first or last. The server already sends the first state.
 */
export function IuiMotion<T extends ElementType = "div">(props: IuiMotionProps<T>): ReactElement | null {
  const { state, initial, goneIn } = props as OwnProps<T>;
  const [isMounted, setMounted] = useState(goneIn === undefined || state !== goneIn);
  // The first look of an element that comes back is the one in which it left.
  const [wasGone, setGone] = useState(!isMounted);
  const isWanted = goneIn === undefined || state !== goneIn;
  if (isWanted && !isMounted) setMounted(true);
  const leave = useCallback(() => {
    setMounted(false);
    setGone(true);
  }, []);
  if (!isWanted && !isMounted) return null;
  return createElement(MotionElement as (props: IuiMotionProps & { leave?: () => void }) => ReactElement, {
    ...(props as IuiMotionProps),
    ...(wasGone && goneIn !== undefined ? { initial: goneIn } : initial === undefined ? {} : { initial }),
    leave,
  });
}

function MotionElement(props: IuiMotionProps & { leave: () => void }): ReactElement {
  const { as = "div", states = NONE, state, initial, goneIn, onArrive, leave, style, ref: outerRef, ...rest } = props as OwnProps<"div"> & { leave: () => void; children?: unknown };
  const around = useContext(Surrounding);
  const parent = state === undefined ? around : null;
  const first = parent ? parent.shown : (initial ?? state);
  const [knot] = useState<Knot>(() => ({ element: null, states, shown: first, isTaken: false, isSettled: false, transform: String(style?.transform ?? ""), inner: new Set() }));
  // Made once. Later renders must not overwrite what the timeline has written meanwhile.
  const [look] = useState(() => {
    const start = stateOf(knot, first, 0);
    return { style: start ? iuiRestingStyle(start.to, knot.transform) : {}, values: start?.to ?? {} };
  });
  const latest = useRef({ onArrive, leave });
  const running = useRef<IuiTimeline | null>(null);

  useClientLayoutEffect(() => {
    knot.states = states;
    latest.current = { onArrive, leave };
  });

  useClientLayoutEffect(() => {
    if (!knot.element || knot.isTaken) return;
    knot.isTaken = true;
    if (!("transform" in look.style)) return;
    // From here on the timeline knows the parts of the transform and can move each on its own.
    knot.element.style.transform = knot.transform;
    new IuiTimeline().set(knot.element, { ...look.values }).finish().stop();
  }, [knot, look]);

  useClientLayoutEffect(() => {
    if (!parent) return;
    parent.inner.add(knot);
    if (parent.isSettled) settle(parent);
    return () => void parent.inner.delete(knot);
  }, [parent, knot]);

  // Effects run from the inside out, so everything inside has reported by now.
  useClientLayoutEffect(() => {
    if (parent || state === undefined) return;
    if (knot.element && goneIn !== undefined) knot.element.inert = state === goneIn;
    const arrive = () => {
      latest.current.onArrive?.(state);
      if (state === goneIn) latest.current.leave();
    };
    settle(knot);
    if (knot.shown === state && !running.current) return;
    const timeline = new IuiTimeline();
    running.current = timeline;
    arrange(timeline, knot, state, 0, 0);
    let isCurrent = true;
    void timeline.finished.then((isDone) => {
      if (isDone && isCurrent) arrive();
    });
    if (iuiMotionGuard.plan("move").run) timeline.play();
    else timeline.finish();
    return () => {
      isCurrent = false;
      timeline.stop();
    };
  }, [parent, knot, state, goneIn]);

  const attach = useCallback(
    (element: HTMLElement | null) => {
      knot.element = element;
      if (typeof outerRef === "function") outerRef(element);
      else if (outerRef) outerRef.current = element;
    },
    [knot, outerRef],
  );
  // Our own transform wins, because the one of the page is already part of it.
  const { transform: _, ...given } = style ?? {};
  const shape = "transform" in look.style || !style?.transform ? given : style;
  return createElement(Surrounding.Provider, { value: parent || state !== undefined ? knot : around }, createElement(as, { ...rest, ref: attach, style: { ...shape, ...look.style } }));
}

const NONE: IuiMotionStates = {};
