import { IuiEmitter } from "../core/events.ts";
import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { type IuiScope, iuiCurrentScope, iuiOwn } from "../core/scope.ts";
import { type IuiGlideOptions, iuiGlideMotion } from "./glide.ts";
import { type IuiInertiaOptions, iuiInertiaMotion } from "./inertia.ts";
import type { IuiMotion } from "./motion.ts";
import { type IuiSpringOptions, iuiSpringMotion } from "./spring.ts";

export interface IuiMoverOptions {
  scheduler?: IuiScheduler;
  /** Spring used by `to` unless the call brings its own. */
  spring?: IuiSpringOptions;
}

interface IuiMoverEvents {
  change: number;
  settle: number;
}

/**
 * A live number that can be redirected at any moment. Position and speed carry over
 * from one movement to the next, so interrupting it never shows a jump.
 */
export class IuiMover {
  spring: IuiSpringOptions;
  #scheduler: IuiScheduler;
  #events = new IuiEmitter<IuiMoverEvents>();
  #value: number;
  #velocity = 0;
  #motion: IuiMotion | null = null;
  #startedAt = 0;
  #stopTick: (() => void) | null = null;
  #scope: IuiScope | null;
  #forget: () => void;

  constructor(value = 0, options: IuiMoverOptions = {}) {
    this.#value = value;
    this.#scheduler = options.scheduler ?? iuiDefaultScheduler();
    this.spring = options.spring ?? {};
    this.#scope = iuiCurrentScope();
    this.#forget = iuiOwn(() => this.dispose());
  }

  get value(): number {
    return this.#value;
  }

  /** Units per second. */
  get velocity(): number {
    return this.#velocity;
  }

  /** Where it will come to rest. */
  get target(): number {
    return this.#motion?.target ?? this.#value;
  }

  get isMoving(): boolean {
    return this.#motion !== null;
  }

  onChange(listener: (value: number) => void): () => void {
    return this.#events.on("change", listener);
  }

  /** Fires when it comes to rest, not when it is redirected or stopped. */
  onSettle(listener: (value: number) => void): () => void {
    return this.#events.on("settle", listener);
  }

  /** Springs toward a target. */
  to(target: number, spring: IuiSpringOptions = this.spring): this {
    return this.run((from, velocity) => iuiSpringMotion({ ...spring, from, to: target, velocity }));
  }

  /** Reaches a target in a fixed time. */
  glide(target: number, options: Omit<IuiGlideOptions, "from" | "to" | "velocity"> = {}): this {
    return this.run((from, velocity) => iuiGlideMotion({ ...options, from, to: target, velocity }));
  }

  /** Coasts on, at the present speed unless another one is given. */
  release(options: Partial<Omit<IuiInertiaOptions, "from">> = {}): this {
    return this.run((from, velocity) => iuiInertiaMotion({ velocity, ...options, from }));
  }

  /** Starts any movement from the present state. */
  run(build: (from: number, velocity: number) => IuiMotion): this {
    // Late callbacks must not bring something back to life whose owner is gone.
    if (this.#scope?.isDisposed) return this;
    const motion = build(this.#value, this.#velocity);
    this.#motion = motion;
    this.#startedAt = this.#scheduler.time;
    if (motion.duration <= 0) {
      this.#finish(motion);
      return this;
    }
    this.#stopTick ??= this.#scheduler.every("update", (frame) => this.#tick(frame.time));
    return this;
  }

  /** Moves without animating and without speed. */
  jump(value: number): this {
    this.stop();
    this.#write(value);
    return this;
  }

  /** Follows a hand or another outside source while keeping track of its speed. */
  track(value: number, velocity = 0): this {
    this.stop();
    this.#velocity = velocity;
    this.#write(value);
    return this;
  }

  /** Freezes at the present value. */
  stop(): this {
    this.#motion = null;
    this.#velocity = 0;
    this.#stopTick?.();
    this.#stopTick = null;
    return this;
  }

  dispose(): void {
    this.#forget();
    this.stop();
    this.#events.clear();
  }

  #tick(now: number): void {
    const motion = this.#motion;
    if (!motion) return;
    const elapsed = now - this.#startedAt;
    if (elapsed >= motion.duration) {
      this.#finish(motion);
      return;
    }
    const sample = motion.at(elapsed);
    this.#velocity = sample.velocity;
    this.#write(sample.value);
  }

  #finish(motion: IuiMotion): void {
    this.stop();
    this.#write(motion.target);
    // A change listener may have started a new movement; then nothing has settled.
    if (!this.#motion) this.#events.emit("settle", this.#value);
  }

  #write(value: number): void {
    if (Object.is(value, this.#value)) return;
    this.#value = value;
    this.#events.emit("change", value);
  }
}
