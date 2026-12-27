import { iuiHasDom, iuiMatchMedia } from "../core/env.ts";
import type { IuiUnsubscribe } from "../core/events.ts";
import { iuiReportError } from "../core/errors.ts";

export type IuiMotionChoice = "system" | "reduce" | "full";

/** Kinds of motion, because less motion does not mean the same for all of them. */
export type IuiMotionKind = "entrance" | "move" | "count" | "progress" | "ambient" | "drag" | "scene" | "autoplay";

export interface IuiMotionPlan {
  /** Whether things may travel, scale or turn. */
  travel: boolean;
  /** Whether it runs at all. When false, show the final state. */
  run: boolean;
  /** Longest duration in ms. */
  maxDuration: number;
  /** Factor for playback speed. */
  rate: number;
  inertia: boolean;
}

const FULL: IuiMotionPlan = { travel: true, run: true, maxDuration: Infinity, rate: 1, inertia: true };
const CALM: Record<IuiMotionKind, IuiMotionPlan> = {
  // A short fade still tells that something appeared.
  entrance: { travel: false, run: true, maxDuration: 150, rate: 1, inertia: false },
  move: { travel: false, run: false, maxDuration: 0, rate: 1, inertia: false },
  count: { travel: false, run: false, maxDuration: 0, rate: 1, inertia: false },
  // Often the only sign that work goes on, so it slows down instead of stopping.
  progress: { travel: true, run: true, maxDuration: Infinity, rate: 1 / 3, inertia: false },
  ambient: { travel: false, run: false, maxDuration: 0, rate: 1, inertia: false },
  // Following the finger is not animation; only what happens afterwards is.
  drag: { travel: true, run: true, maxDuration: Infinity, rate: 1, inertia: false },
  scene: { travel: false, run: false, maxDuration: 0, rate: 1, inertia: false },
  autoplay: { travel: false, run: false, maxDuration: 0, rate: 1, inertia: false },
};

const QUERY = "(prefers-reduced-motion: reduce)";

/** Knows how much motion people want, and keeps up when they change their mind. */
export class IuiMotionGuard {
  #choice: IuiMotionChoice = "system";
  #listeners = new Set<() => void>();
  #stopWatching: (() => void) | null = null;
  #query: () => MediaQueryList | null;

  constructor(query: () => MediaQueryList | null = () => iuiMatchMedia(QUERY)) {
    this.#query = query;
  }

  /** What was picked on the page. `system` follows the device. */
  get choice(): IuiMotionChoice {
    return this.#choice;
  }

  set choice(value: IuiMotionChoice) {
    if (value === this.#choice) return;
    const before = this.isReduced;
    this.#choice = value;
    if (this.isReduced !== before) this.#notify();
  }

  get isReduced(): boolean {
    return this.#choice === "system" ? (this.#query()?.matches ?? false) : this.#choice === "reduce";
  }

  /** How to run a kind of motion right now. */
  plan(kind: IuiMotionKind): IuiMotionPlan {
    return this.isReduced ? CALM[kind] : FULL;
  }

  onChange(listener: () => void): IuiUnsubscribe {
    this.#listeners.add(listener);
    if (this.#listeners.size === 1) {
      const query = this.#query();
      const changed = () => {
        if (this.#choice === "system") this.#notify();
      };
      query?.addEventListener("change", changed);
      this.#stopWatching = () => query?.removeEventListener("change", changed);
    }
    return () => {
      if (!this.#listeners.delete(listener) || this.#listeners.size > 0) return;
      this.#stopWatching?.();
      this.#stopWatching = null;
    };
  }

  #notify(): void {
    if (iuiHasDom()) document.documentElement.dataset.iuiMotion = this.isReduced ? "reduce" : "full";
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        iuiReportError(error);
      }
    }
  }
}

/** Shared by everything on the page. */
export const iuiMotionGuard = new IuiMotionGuard();
