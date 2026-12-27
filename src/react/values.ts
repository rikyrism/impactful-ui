"use client";

import { type CSSProperties, type RefCallback, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { iuiHasDom } from "../core/env.ts";
import type { IuiFrame } from "../core/scheduler.ts";
import { iuiDefaultScheduler } from "../core/scheduler.ts";
import { type IuiReadable, iuiEffect } from "../core/signal.ts";
import { type IuiMotionKind, iuiMotionGuard } from "../craft/preference.ts";
import { IuiMover } from "../physics/mover.ts";
import type { IuiSpringOptions } from "../physics/spring.ts";

/** Layout effects do nothing on a server and would only print a warning there. */
export const useClientLayoutEffect = iuiHasDom() ? useLayoutEffect : useEffect;

/** True when people asked for less motion. Always false on the server and during hydration. */
export function useIuiReducedMotion(kind: IuiMotionKind = "move"): boolean {
  return useSyncExternalStore(
    useCallback((notify: () => void) => iuiMotionGuard.onChange(notify), []),
    () => !iuiMotionGuard.plan(kind).run,
    () => false,
  );
}

/** Reads a signal and renders again when it changes. */
export function useIuiSignal<T>(signal: IuiReadable<T>): T {
  return useSyncExternalStore(
    useCallback(
      (notify: () => void) => {
        let first = true;
        return iuiEffect(() => {
          signal.get();
          if (!first) notify();
          first = false;
        });
      },
      [signal],
    ),
    () => signal.peek(),
    () => signal.peek(),
  );
}

export interface UseIuiSpringOptions extends IuiSpringOptions {
  /** Value to start from. The first target when left out, so nothing moves at first. */
  initial?: number;
  onSettle?: (value: number) => void;
}

/**
 * Number that springs after `target`. The component does not render again while it moves:
 * pass the result to `useIuiStyle`, or to `useIuiValue` when the number itself is shown.
 */
export function useIuiSpring(target: number, options: UseIuiSpringOptions = {}): IuiMover {
  const { initial = target, onSettle, ...spring } = options;
  const [mover] = useState(() => new IuiMover(initial));
  const latest = useRef(onSettle);
  const settings = JSON.stringify(spring);
  useClientLayoutEffect(() => {
    latest.current = onSettle;
  });
  useEffect(() => mover.onSettle((value) => latest.current?.(value)), [mover]);
  useEffect(() => {
    mover.spring = JSON.parse(settings) as IuiSpringOptions;
    if (mover.target === target && !mover.isMoving) return;
    if (iuiMotionGuard.plan("move").run) mover.to(target);
    else {
      mover.jump(target);
      latest.current?.(target);
    }
  }, [mover, target, settings]);
  // Stopped rather than disposed, because development mode unmounts and mounts once more.
  useEffect(() => () => void mover.stop(), [mover]);
  return mover;
}

/** Present value of a mover. Renders again on every frame it moves. */
export function useIuiValue(mover: IuiMover): number {
  return useSyncExternalStore(
    useCallback((notify: () => void) => mover.onChange(notify), [mover]),
    () => mover.value,
    () => mover.value,
  );
}

/**
 * Writes styles straight to an element while a mover moves. Spread the result:
 * `<div {...useIuiStyle(x, (v) => ({ translate: `${v}px` }))} />`.
 */
export function useIuiStyle<E extends HTMLElement | SVGElement>(mover: IuiMover, map: (value: number) => CSSProperties): { ref: RefCallback<E>; style: CSSProperties } {
  const latest = useRef(map);
  const element = useRef<E | null>(null);
  // Stays the same object, so that a render in between never overwrites the running styles.
  const [style] = useState(() => map(mover.value));
  const write = useCallback(() => {
    if (!element.current) return;
    for (const [name, value] of Object.entries(latest.current(mover.value))) {
      if (name.startsWith("--")) element.current.style.setProperty(name, String(value));
      else (element.current.style as unknown as Record<string, string>)[name] = typeof value === "number" && !UNITLESS.test(name) ? `${value}px` : String(value ?? "");
    }
  }, [mover]);
  useClientLayoutEffect(() => {
    latest.current = map;
    write();
  });
  useClientLayoutEffect(() => mover.onChange(write), [mover, write]);
  const ref = useCallback(
    (node: E | null) => {
      element.current = node;
      write();
    },
    [write],
  );
  return { ref, style };
}

/** Numbers of these properties are not lengths, as in React itself. */
const UNITLESS = /^(?:opacity|scale|zIndex|zoom|order|flex(?:Grow|Shrink)?|fontWeight|lineHeight|lineClamp|columnCount|fillOpacity|strokeOpacity|floodOpacity|stopOpacity|strokeMiterlimit|aspectRatio|animationIterationCount|orphans|widows|tabSize|grid(?:Area|Row|Column)(?:Start|End)?)$/;

/** Runs on every frame while the component is mounted and `active` is true. */
export function useIuiFrame(run: (frame: IuiFrame) => void, active = true): void {
  const latest = useRef(run);
  useClientLayoutEffect(() => {
    latest.current = run;
  });
  useEffect(() => (active ? iuiDefaultScheduler().every("update", (frame) => latest.current(frame)) : undefined), [active]);
}
