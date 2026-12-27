import { iuiAssertFinite } from "../core/errors.ts";
import { iuiApproach, iuiClamp } from "../core/math.ts";
import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { iuiOwn } from "../core/scope.ts";

/** Anything with a settable progress, such as a timeline. */
export interface IuiScrubbable {
  progress: number;
}

export interface IuiScrubberOptions {
  scheduler?: IuiScheduler;
  /** Time in ms to close half of the remaining distance. 0 follows exactly. */
  halfLife?: number;
}

/**
 * Lets an outside source such as scrolling, a slider or a pointer drive progress.
 * Smoothing feels the same at every frame rate, and the loop stops once it has arrived.
 */
export class IuiScrubber {
  halfLife: number;
  #subject: IuiScrubbable;
  #scheduler: IuiScheduler;
  #target: number;
  #value: number;
  #stopTick: (() => void) | null = null;

  constructor(subject: IuiScrubbable, options: IuiScrubberOptions = {}) {
    this.#subject = subject;
    this.#scheduler = options.scheduler ?? iuiDefaultScheduler();
    this.halfLife = Math.max(0, options.halfLife ?? 0);
    this.#value = this.#target = iuiClamp(subject.progress, 0, 1);
    iuiOwn(() => this.dispose());
  }

  get value(): number {
    return this.#value;
  }

  get target(): number {
    return this.#target;
  }

  /** Aims at a progress. The first call may pass `jump` to start there without gliding. */
  to(progress: number, options: { jump?: boolean } = {}): this {
    this.#target = iuiClamp(iuiAssertFinite(progress, "progress"), 0, 1);
    if (options.jump) {
      this.#sleep();
      this.#apply(this.#target);
    } else if (this.#target !== this.#value) {
      this.#stopTick ??= this.#scheduler.every("update", (frame) => this.#tick(frame.delta));
    }
    return this;
  }

  dispose(): void {
    this.#sleep();
  }

  #sleep(): void {
    this.#stopTick?.();
    this.#stopTick = null;
  }

  #tick(delta: number): void {
    const next = iuiApproach(this.#value, this.#target, this.halfLife, delta);
    const arrived = Math.abs(next - this.#target) < 1e-4;
    if (arrived) this.#sleep();
    this.#apply(arrived ? this.#target : next);
  }

  #apply(value: number): void {
    if (value === this.#value && value === this.#subject.progress) return;
    this.#value = value;
    this.#subject.progress = value;
  }
}
