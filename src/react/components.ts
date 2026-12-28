"use client";

import { type CSSProperties, type DependencyList, type ReactElement, type RefObject, createElement, useCallback, useEffect, useRef, useState } from "react";
import { iuiReportError } from "../core/errors.ts";
import { IuiScope } from "../core/scope.ts";
import { type IuiReadable, type IuiSignal, iuiEffect, iuiSignal } from "../core/signal.ts";
import { iuiMotionGuard } from "../craft/preference.ts";
import { type IuiScrollOptions, type IuiVisibleOptions, iuiScrollLink, iuiWhenVisible } from "../dom/scroll.ts";
import { type IuiMountOptions, IuiStage as Stage } from "../scene2d/stage.ts";
import { type IuiSortableOptions, iuiMoveEntry, iuiSortable } from "../dom/sortable.ts";
import { IuiTimeline, type IuiTimelineOptions } from "../timeline/timeline.ts";
import { useClientLayoutEffect } from "./values.ts";

/** Runs a setup inside a scope. Everything made in it is cleaned up when `deps` change or on unmount. */
export function useIuiScope(setup: (scope: IuiScope) => void | (() => void), deps: DependencyList): void {
  useClientLayoutEffect(() => {
    const scope = new IuiScope({ detached: true });
    let cleanup: void | (() => void);
    try {
      cleanup = scope.run(() => setup(scope));
    } catch (error) {
      scope.dispose();
      throw error;
    }
    return () => {
      try {
        cleanup?.();
      } finally {
        scope.dispose();
      }
    };
  }, deps);
}

export interface UseIuiTimelineOptions extends IuiTimelineOptions {
  /** Starts right away. Default true. */
  autoplay?: boolean;
}

/**
 * Builds a timeline for the element that `ref` is put on. It is built anew when `deps`
 * change, after everything was put back to how it was. With less motion wanted, it
 * shows the end instead of playing.
 */
export function useIuiTimeline<E extends Element>(
  build: (timeline: IuiTimeline, root: E) => void,
  deps: DependencyList = [],
  options: UseIuiTimelineOptions = {},
): { ref: RefObject<E | null>; timeline: RefObject<IuiTimeline | null> } {
  const ref = useRef<E | null>(null);
  const timeline = useRef<IuiTimeline | null>(null);
  useIuiScope(() => {
    if (!ref.current) return;
    const { autoplay = true, ...rest } = options;
    const made = new IuiTimeline(rest);
    build(made, ref.current);
    timeline.current = made;
    if (!iuiMotionGuard.plan("move").run) made.finish();
    else if (autoplay) made.restart();
    return () => {
      made.revert();
      timeline.current = null;
    };
  }, deps);
  return { ref, timeline };
}

/** Whether the element is on screen. False on the server. */
export function useIuiVisible(ref: RefObject<Element | null>, options: IuiVisibleOptions = {}): boolean {
  const { amount, margin, once } = options;
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    return iuiWhenVisible(
      ref.current,
      () => {
        setVisible(true);
        return once ? undefined : () => setVisible(false);
      },
      { amount, margin, once },
    );
  }, [ref, amount, margin, once]);
  return visible;
}

/** Scroll progress from 0 to 1 as a signal, which does not make the component render. */
export function useIuiScroll(options: Pick<IuiScrollOptions, "axis" | "range"> & { target?: RefObject<Element | null>; container?: RefObject<Element | null> } = {}): IuiReadable<number> {
  const { target, container, axis, range } = options;
  const [progress] = useState<IuiSignal<number>>(() => iuiSignal(0));
  const key = JSON.stringify(range);
  useEffect(() => {
    if ((target && !target.current) || (container && !container.current)) return;
    const link = iuiScrollLink({ target: target?.current ?? undefined, container: container?.current ?? undefined, axis, range });
    const stop = iuiEffect(() => progress.set(link.progress.get()));
    return () => {
      stop();
      link.dispose();
    };
  }, [progress, target, container, axis, key]);
  return progress;
}

/**
 * Keeps an element on the page until its way out has been played. `leave` returns the timeline
 * that plays it, which is taken back when the element opens again midway, or a promise.
 * `if (!isMounted) return null; return <div ref={ref} />`.
 */
export function useIuiPresence<E extends HTMLElement>(open: boolean, leave: (element: E) => IuiTimeline | PromiseLike<unknown> | void): { isMounted: boolean; ref: RefObject<E | null> } {
  const [isMounted, setMounted] = useState(open);
  const ref = useRef<E | null>(null);
  const latest = useRef(leave);
  useClientLayoutEffect(() => {
    latest.current = leave;
  });
  if (open && !isMounted) setMounted(true);
  useClientLayoutEffect(() => {
    const element = ref.current;
    if (open) {
      if (!element) return;
      element.dataset.iuiState = "open";
      element.inert = false;
      return;
    }
    if (!element) {
      setMounted(false);
      return;
    }
    element.dataset.iuiState = "leaving";
    // Nobody should click or focus something that is about to go.
    element.inert = true;
    let current = true;
    let playing: IuiTimeline | null = null;
    const done = () => {
      if (current) setMounted(false);
    };
    Promise.resolve()
      .then(() => {
        if (!current) return;
        const way = latest.current(element);
        if (!(way instanceof IuiTimeline)) return way;
        playing = way;
        return way.finished;
      })
      .catch(iuiReportError)
      .then(done);
    return () => {
      current = false;
      playing?.revert();
    };
  }, [open, isMounted]);
  return { isMounted: isMounted || open, ref };
}

/**
 * Lets people sort a list that React draws. Put `ref` on the element around the entries, give
 * every entry a `key`, and keep the new order: `const { ref } = useIuiSortable(tasks, setTasks)`.
 */
export function useIuiSortable<T, E extends HTMLElement = HTMLElement>(
  list: readonly T[],
  onChange: (list: T[]) => void,
  options: Omit<IuiSortableOptions, "controlled" | "onSort"> = {},
): { ref: RefObject<E | null> } {
  const ref = useRef<E | null>(null);
  const latest = useRef({ list, onChange, options });
  useClientLayoutEffect(() => {
    latest.current = { list, onChange, options };
  });
  const { items, handle } = options;
  useIuiScope(() => {
    if (!ref.current) return;
    const { name, say, onGrab, ...rest } = latest.current.options;
    iuiSortable(ref.current, {
      ...rest,
      // Looked up on every call, so that they never see old data.
      ...(name ? { name: (item: HTMLElement) => latest.current.options.name!(item) } : {}),
      ...(say ? { say: (event: Parameters<typeof say>[0]) => latest.current.options.say!(event) } : {}),
      ...(onGrab ? { onGrab: (item: HTMLElement) => latest.current.options.onGrab?.(item) } : {}),
      controlled: true,
      onSort: ({ from, to }) => latest.current.onChange(iuiMoveEntry(latest.current.list, from, to)),
    });
  }, [items, handle]);
  return { ref };
}

export interface IuiStageProps extends IuiMountOptions {
  width: number;
  height: number;
  background?: string;
  /** What the picture shows, for people who cannot see it. */
  label?: string;
  /** Fills the scene. What it returns runs before the scene goes away. */
  setup: (stage: Stage) => void | (() => void);
  /** The scene is set up again when one of these changes. */
  deps?: DependencyList;
  className?: string;
  style?: CSSProperties;
}

/** Shows a 2d scene. The server sends an empty box of the same shape, so nothing jumps later. */
export function IuiStage(props: IuiStageProps): ReactElement {
  const { width, height, background, label, setup, deps = [], className, style, renderer, fit, maxRatio, pointer } = props;
  const box = useRef<HTMLDivElement | null>(null);
  useIuiScope(() => {
    if (!box.current) return;
    const stage = new Stage({ width, height, background, label });
    const cleanup = setup(stage);
    stage.mount(box.current, { renderer, fit, maxRatio, pointer });
    return cleanup;
  }, [width, height, background, label, renderer, fit, maxRatio, pointer, ...deps]);
  const shape: CSSProperties = fit === "none" ? { width, height } : { width: "100%", aspectRatio: `${width} / ${height}` };
  return createElement("div", { ref: box, className, style: { ...shape, ...style } });
}

/** Stable function that always calls the newest version of `callback`. */
export function useIuiCallback<A extends unknown[], R>(callback: (...args: A) => R): (...args: A) => R {
  const latest = useRef(callback);
  useClientLayoutEffect(() => {
    latest.current = callback;
  });
  return useCallback((...args: A) => latest.current(...args), []);
}
