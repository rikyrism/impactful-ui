import { IuiError, iuiAssertFinite, iuiReportError } from "./errors.ts";

/**
 * Every frame walks the phases in this order. Reads happen in `measure`, value
 * changes in `update`, dependants in `derive`, output in `render`.
 */
export const IUI_PHASES = ["input", "measure", "update", "derive", "render", "settle"] as const;
export type IuiPhase = (typeof IUI_PHASES)[number];

export interface IuiFrame {
  /** Virtual time in ms. Never jumps by more than `maxDelta`. */
  time: number;
  delta: number;
  index: number;
}

export type IuiFrameCallback = (frame: IuiFrame) => void;

/** Where frames come from. Swap it to drive the library from tests, an exporter or a host loop. */
export interface IuiFrameSource {
  request(callback: () => void): unknown;
  cancel(handle: unknown): void;
  now(): number;
}

export interface IuiSchedulerOptions {
  source?: IuiFrameSource;
  /** Longest step taken after a stall or a hidden tab. Use `Infinity` to follow wall time. */
  maxDelta?: number;
  onError?: (error: unknown) => void;
}

interface Job {
  run: IuiFrameCallback;
  repeat: boolean;
  live: boolean;
}

const NOMINAL_DELTA = 1000 / 60;

function defaultSource(): IuiFrameSource {
  const now = () => performance.now();
  const host = globalThis as unknown as Partial<Window>;
  if (typeof host.requestAnimationFrame === "function" && typeof host.cancelAnimationFrame === "function") {
    return {
      request: (callback) => requestAnimationFrame(callback),
      cancel: (handle) => cancelAnimationFrame(handle as number),
      now,
    };
  }
  return {
    request: (callback) => setTimeout(callback, NOMINAL_DELTA),
    cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    now,
  };
}

/**
 * One loop for the whole page. It sleeps while nothing is queued, and its clock
 * is virtual: a stalled tab resumes where it stopped instead of skipping ahead.
 */
export class IuiScheduler {
  readonly maxDelta: number;
  #source: IuiFrameSource | undefined;
  #onError: (error: unknown) => void;
  #queues = new Map<IuiPhase, Job[]>(IUI_PHASES.map((phase) => [phase, []]));
  #handle: unknown = undefined;
  #waiting = false;
  #running = false;
  #lastWall: number | null = null;
  #time = 0;
  #index = 0;
  /** Jobs that are still to run. */
  #live = 0;

  constructor(options: IuiSchedulerOptions = {}) {
    this.#source = options.source;
    this.maxDelta = options.maxDelta ?? 50;
    this.#onError = options.onError ?? iuiReportError;
    if (!(this.maxDelta > 0)) throw new IuiError("invalid-argument", "maxDelta must be above zero");
  }

  /** Time of the current or the most recent frame. */
  get time(): number {
    return this.#time;
  }

  get isRunning(): boolean {
    return this.#running;
  }

  /** True when nothing is queued, which also means no frame is requested. */
  get isIdle(): boolean {
    return this.#live === 0;
  }

  /** Runs once in the next frame. Returns a cancel function. */
  once(phase: IuiPhase, run: IuiFrameCallback): () => void {
    return this.#add(phase, run, false);
  }

  /** Runs every frame until cancelled. Not tied to a scope: hand the returned function to `iuiOwn` for that. */
  every(phase: IuiPhase, run: IuiFrameCallback): () => void {
    return this.#add(phase, run, true);
  }

  /** Advances by an exact amount. This is what tests and exporters call. */
  step(delta: number): IuiFrame {
    iuiAssertFinite(delta, "delta");
    if (delta < 0) throw new IuiError("invalid-argument", "time cannot move backwards; seek the timeline instead");
    return this.#run(delta);
  }

  /** Drops all queued work and any pending frame request. */
  clear(): void {
    for (const queue of this.#queues.values()) {
      for (const job of queue) job.live = false;
      queue.length = 0;
    }
    this.#live = 0;
    this.#sleep();
  }

  #add(phase: IuiPhase, run: IuiFrameCallback, repeat: boolean): () => void {
    const queue = this.#queues.get(phase);
    if (!queue) throw new IuiError("invalid-argument", `unknown phase "${String(phase)}"`);
    const job: Job = { run, repeat, live: true };
    queue.push(job);
    this.#live++;
    this.#wake();
    return () => {
      if (!job.live) return;
      job.live = false;
      this.#live--;
      if (!this.#running && this.isIdle) this.#sleep();
    };
  }

  #wake(): void {
    if (this.#waiting || this.#running) return;
    this.#source ??= defaultSource();
    this.#waiting = true;
    this.#handle = this.#source.request(this.#onFrame);
  }

  #sleep(): void {
    if (this.#waiting) this.#source?.cancel(this.#handle);
    this.#waiting = false;
    this.#lastWall = null;
  }

  #onFrame = (): void => {
    if (!this.#waiting) return;
    this.#waiting = false;
    const wall = this.#source!.now();
    const raw = this.#lastWall === null ? NOMINAL_DELTA : wall - this.#lastWall;
    this.#lastWall = wall;
    this.#run(Math.min(Math.max(raw, 0), this.maxDelta));
  };

  #run(delta: number): IuiFrame {
    if (this.#running) throw new IuiError("invalid-state", "a frame is already running");
    this.#running = true;
    this.#time += delta;
    const frame: IuiFrame = { time: this.#time, delta, index: this.#index++ };
    try {
      for (const phase of IUI_PHASES) {
        const queue = this.#queues.get(phase)!;
        // Work queued while this phase runs lands behind `size` and waits one frame.
        const size = queue.length;
        for (let i = 0; i < size; i++) {
          const job = queue[i];
          if (!job?.live) continue;
          if (!job.repeat) {
            job.live = false;
            this.#live--;
          }
          try {
            job.run(frame);
          } catch (error) {
            this.#onError(error);
          }
        }
        this.#queues.set(
          phase,
          this.#queues.get(phase)!.filter((job) => job.live),
        );
      }
    } finally {
      this.#running = false;
    }
    if (this.isIdle) this.#sleep();
    else this.#wake();
    return frame;
  }
}

export interface IuiManualSource extends IuiFrameSource {
  /** Moves the wall clock and delivers one frame if one was requested. */
  advance(ms: number): void;
  readonly pending: boolean;
}

/** Frame source under full control of the caller. */
export function iuiManualSource(): IuiManualSource {
  let time = 0;
  let queued: (() => void) | null = null;
  return {
    request(callback) {
      queued = callback;
      return callback;
    },
    cancel() {
      queued = null;
    },
    now: () => time,
    advance(ms) {
      time += ms;
      const callback = queued;
      queued = null;
      callback?.();
    },
    get pending() {
      return queued !== null;
    },
  };
}

let shared: IuiScheduler | undefined;

/** Loop used when no scheduler is passed. Created on first use. */
export function iuiDefaultScheduler(): IuiScheduler {
  return (shared ??= new IuiScheduler());
}
