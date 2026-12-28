import { IuiError, iuiAssertFinite } from "../core/errors.ts";
import { iuiCurrentScope, iuiOwn } from "../core/scope.ts";
import type { IuiProperties } from "./keyframes.ts";
import { type IuiTargets, iuiStyleOf } from "./target.ts";
import { type IuiAnimateOptions, IuiTimeline, type IuiTweenOptions } from "./timeline.ts";

/** Keyframes of one element, ready for the browser. */
export interface IuiNativeTrack {
  target: Element;
  style: string;
  frames: { offset: number; value: string }[];
}

/** Leaves out moments that lie on a straight stretch in which nothing changes. */
function thin(values: readonly string[], length: number, step: number): IuiNativeTrack["frames"] {
  const last = values.length - 1;
  return values.flatMap((value, i) => (i > 0 && i < last && values[i - 1] === value && values[i + 1] === value ? [] : [{ offset: Math.min(1, (i * step) / length), value }]));
}

/**
 * Works out what a timeline does to the styles of page elements and writes it down as
 * keyframes. Everything counts, from staggers and springs to colours and nested timelines.
 */
export function iuiBakeTimeline(timeline: IuiTimeline, options: { duration?: number; fps?: number } = {}): { duration: number; tracks: IuiNativeTrack[] } {
  const duration = options.duration ?? timeline.totalDuration;
  if (!Number.isFinite(duration)) throw new IuiError("invalid-argument", "an endless timeline needs a duration to be baked");
  const pairs = new Map<Element, Set<string>>();
  for (const { target, key } of timeline.tracks()) {
    const style = iuiStyleOf(target, key);
    if (style === null) throw new IuiError("unsupported", `the browser cannot animate "${key}" by itself; it only knows styles of page elements`);
    let styles = pairs.get(target as Element);
    if (!styles) pairs.set(target as Element, (styles = new Set()));
    styles.add(style);
  }
  const list = [...pairs].flatMap(([target, styles]) => [...styles].map((style) => ({ target, style, values: [] as string[], rest: getComputedStyle(target).getPropertyValue(style) })));
  // Long animations get by with fewer moments, since they change more slowly.
  const count = duration === 0 ? 1 : Math.min(1200, Math.max(2, Math.ceil((duration * (options.fps ?? 60)) / 1000)));
  const step = duration / count;
  timeline.sample(
    // One round of a loop ends just before the next one begins.
    Array.from({ length: count + 1 }, (_, i) => (i < count ? i * step : options.duration === undefined ? duration : duration - 1e-6)),
    () => {
      for (const { target, style, values, rest } of list) values.push((target as HTMLElement).style.getPropertyValue(style) || rest);
    },
  );
  return { duration, tracks: list.map(({ target, style, values }) => ({ target, style, frames: thin(values, duration || 1, step) })) };
}

/**
 * Animation that the browser plays on its own. It keeps running smoothly while scripts are
 * busy, as long as it only touches `transform`, `opacity`, `filter` or `clip-path`.
 */
export class IuiNativeMotion {
  /** What it was made from. Shows the end once the browser is done. */
  readonly timeline: IuiTimeline;
  #motions: Animation[] = [];
  #authored: { style: CSSStyleDeclaration; name: string; value: string; priority: string }[];
  #duration: number;
  #rate: number;
  #outcome: { promise: Promise<boolean>; resolve: (completed: boolean) => void };
  #forget: () => void;

  constructor(timeline: IuiTimeline, playback: { iterations?: number; duration?: number; delay?: number; rate?: number } = {}) {
    this.timeline = timeline;
    this.#rate = playback.rate ?? 1;
    const { duration, tracks } = iuiBakeTimeline(timeline, playback.duration === undefined ? {} : { duration: playback.duration });
    const iterations = playback.iterations ?? 1;
    this.#duration = duration * iterations;
    this.#authored = tracks.map(({ target, style: name }) => {
      const { style } = target as HTMLElement;
      return { style, name, value: style.getPropertyValue(name), priority: style.getPropertyPriority(name) };
    });
    // Starting values are read now, since later on the browser's animation would be read instead.
    timeline.seek(0, { silent: true });
    let resolve!: (completed: boolean) => void;
    this.#outcome = { promise: new Promise((done) => (resolve = done)), resolve };
    for (const { target, style, frames } of tracks) {
      const keyframes = frames.map(({ offset, value }) => ({ offset, [camel(style)]: value }));
      const motion = target.animate(keyframes, { duration, iterations, delay: playback.delay ?? 0, fill: "both" });
      motion.pause();
      motion.playbackRate = this.#rate;
      this.#motions.push(motion);
    }
    const motions = this.#motions;
    if (motions[0]) motions[0].onfinish = () => this.#arrive();
    this.#forget = iuiOwn(() => void this.stop());
  }

  /** Length of all passes in ms. */
  get duration(): number {
    return this.#duration;
  }

  get time(): number {
    return Number(this.#motions[0]?.currentTime ?? this.timeline.time);
  }

  set time(value: number) {
    iuiAssertFinite(value, "time");
    for (const motion of this.#motions) motion.currentTime = value;
  }

  /** Share of the whole, from 0 to 1, so that a scrubber or a scroll link can drive it. */
  get progress(): number {
    return this.#duration > 0 && this.#duration < Infinity ? Math.min(1, Math.max(0, this.time / this.#duration)) : 0;
  }

  set progress(value: number) {
    if (this.#duration < Infinity) this.time = iuiAssertFinite(value, "progress") * this.#duration;
  }

  get rate(): number {
    return this.#rate;
  }

  /** Playback speed. The browser takes it over without a jump. */
  set rate(value: number) {
    if (!(value > 0) || !Number.isFinite(value)) throw new IuiError("invalid-argument", "rate must be above zero");
    this.#rate = value;
    for (const motion of this.#motions) motion.updatePlaybackRate(value * Math.sign(motion.playbackRate || 1));
  }

  get isPlaying(): boolean {
    return this.#motions.some((motion) => motion.playState === "running");
  }

  /** `true` when it reached the end, `false` when it was stopped before. */
  get finished(): Promise<boolean> {
    return this.#outcome.promise;
  }

  play(): this {
    for (const motion of this.#motions) {
      motion.playbackRate = this.#rate;
      motion.play();
    }
    if (this.#motions.length === 0) this.#outcome.resolve(true);
    return this;
  }

  reverse(): this {
    for (const motion of this.#motions) {
      motion.playbackRate = -this.#rate;
      motion.play();
    }
    return this;
  }

  pause(): this {
    for (const motion of this.#motions) motion.pause();
    return this;
  }

  /** Ends it and keeps what is seen right now. */
  stop(): this {
    for (const motion of this.#motions) {
      try {
        motion.commitStyles();
      } catch {
        // The element is gone from the page or hidden, so there is nothing to keep.
      }
    }
    return this.#drop();
  }

  /** Ends it and gives the elements their own styles back. */
  revert(): this {
    this.#drop();
    this.timeline.revert();
    for (const { style, name, value, priority } of this.#authored) {
      if (value) style.setProperty(name, value, priority);
      else style.removeProperty(name);
    }
    return this;
  }

  #arrive(): void {
    // Played backwards it ends at the beginning, where it may be needed again.
    if ((this.#motions[0]?.playbackRate ?? 1) < 0) return;
    // Handing the last values over to the timeline frees the layers the browser had made.
    for (const motion of this.#motions) motion.cancel();
    this.timeline.seek(this.timeline.totalDuration, { silent: true });
    this.#drop(true);
  }

  #drop(completed = false): this {
    this.#forget();
    for (const motion of this.#motions) {
      motion.onfinish = null;
      motion.cancel();
    }
    this.#motions = [];
    this.#outcome.resolve(completed);
    return this;
  }
}

const camel = (style: string) => (style.startsWith("--") ? style : style.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()));

/**
 * Animates page elements like `iuiAnimate`, but hands the work to the browser. Use it for
 * entrances and loops on busy pages. Functions cannot run on the way, and only styles can move.
 */
export function iuiAnimateNative(targets: IuiTargets, properties: IuiProperties, options: IuiAnimateOptions = {}): IuiNativeMotion {
  const { duration, ease, stagger, rate = 1, delay = 0, ...playback } = options;
  const tween: IuiTweenOptions = {};
  if (duration !== undefined) tween.duration = duration;
  if (ease !== undefined) tween.ease = ease;
  if (stagger !== undefined) tween.delay = stagger;
  const timeline = new IuiTimeline(playback).to(targets, properties, tween);
  const endless = timeline.totalDuration === Infinity;
  // Two passes make one round when it runs back and forth.
  const round = (timeline.duration + (playback.gap ?? 0)) * (playback.alternate ? 2 : 1);
  const motion = new IuiNativeMotion(timeline, { rate, delay, ...(endless ? { duration: round, iterations: Infinity } : {}) });
  return iuiCurrentScope()?.isDisposed ? motion.stop() : motion.play();
}
