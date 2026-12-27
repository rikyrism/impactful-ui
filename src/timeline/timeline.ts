import { IuiError, iuiAssertFinite, iuiReportError } from "../core/errors.ts";
import { IuiEmitter } from "../core/events.ts";
import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { iuiOwn } from "../core/scope.ts";
import { type IuiEaseInput, iuiResolveEase } from "./easing.ts";
import { type IuiProperties, iuiAssertDuration, iuiBuildSegments } from "./keyframes.ts";
import {
  type IuiClip,
  IuiLane,
  type IuiSegment,
  IuiTweenClip,
  iuiClaim,
  iuiHolds,
  iuiNextRank,
  iuiReleaseClaim,
  iuiRestore,
} from "./lane.ts";
import { type IuiPlaybackShape, type IuiPlayhead, iuiLocate, iuiTidyTime, iuiTotalDuration } from "./playhead.ts";
import { type IuiOrigin, type IuiTargets, type IuiValue, iuiCollectTargets } from "./target.ts";

/**
 * Where a child goes. A number is a time in ms. A string is an anchor with an
 * optional offset, such as `"end"`, `"with"`, `"after-100"` or `"intro+250"`:
 * `end` is the present end of the timeline, `with` the start and `after` the end of
 * the child added last, and anything else is a label.
 */
export type IuiPosition = number | string;

export interface IuiTweenDefaults {
  duration?: number;
  ease?: IuiEaseInput;
}

export interface IuiTweenOptions extends IuiTweenDefaults {
  at?: IuiPosition;
  /** Waits before starting. A function, such as a stagger, gives every target its own. */
  delay?: number | ((target: object, index: number, total: number) => number);
}

export interface IuiPlaybackOptions {
  /** Extra passes. `Infinity` loops forever. */
  repeat?: number;
  /** Pause between passes in ms. */
  gap?: number;
  alternate?: boolean;
  reversed?: boolean;
  /** Playback speed. Must be above zero; use `reverse()` to go back. */
  rate?: number;
  /** Waits before the first pass in ms. */
  delay?: number;
}

export interface IuiTimelineOptions extends IuiPlaybackOptions {
  scheduler?: IuiScheduler;
  defaults?: IuiTweenDefaults;
}

export interface IuiTimelineEvents {
  start: IuiTimeline;
  update: IuiTimeline;
  repeat: IuiTimeline;
  complete: IuiTimeline;
  /** Reached the beginning while playing backwards. */
  rewind: IuiTimeline;
  pause: IuiTimeline;
}

interface TweenChild {
  kind: "tween";
  at: number;
  end: number;
  tracks: { target: object; key: string; segments: IuiSegment[] }[];
}
interface CallChild {
  kind: "call";
  at: number;
  end: number;
  run: (timeline: IuiTimeline) => void;
}
interface HoldChild {
  kind: "pause" | "wait";
  at: number;
  end: number;
}
interface NestedChild {
  kind: "timeline";
  at: number;
  end: number;
  timeline: IuiTimeline;
}
type Child = TweenChild | CallChild | HoldChild | NestedChild;

interface Crossing {
  /** Position on the clock of whoever collects it. */
  time: number;
  run: () => void;
}

const EPSILON = 1e-6;
const RESERVED_ANCHORS = new Set(["end", "with", "after"]);

function crosses(point: number, from: number, to: number, direction: number, include: boolean): boolean {
  const ahead = (point - from) * direction;
  if (ahead < -EPSILON || (ahead <= EPSILON && !include)) return false;
  return (to - point) * direction >= -EPSILON;
}

/**
 * Arranges tweens, calls and other timelines on one clock. What it shows depends only
 * on the time it is set to, never on how it got there.
 */
export class IuiTimeline {
  readonly defaults: Required<IuiTweenDefaults>;
  #scheduler: IuiScheduler | undefined;
  #events = new IuiEmitter<IuiTimelineEvents>();
  #children: Child[] = [];
  #labels = new Map<string, number>();
  #previous: { at: number; end: number } = { at: 0, end: 0 };
  #parent: IuiTimeline | null = null;
  #shape: IuiPlaybackShape;
  #delay: number;
  #rate: number;

  #lanes: IuiLane[] | null = null;
  #captured = new Map<IuiLane, IuiValue | undefined>();
  #origins = new Map<object, Map<string, IuiOrigin>>();
  #rank = 0;

  #time: number;
  /** How far calls have been delivered. Lags behind `#time` while they run. */
  #delivered = 0;
  #direction: 1 | -1 = 1;
  #stopTick: (() => void) | null = null;
  #anchorTime = 0;
  #anchorClock = 0;
  #revision = 0;
  #primed = false;
  #outcome: { promise: Promise<boolean>; resolve: (completed: boolean) => void } | null = null;

  constructor(options: IuiTimelineOptions = {}) {
    const repeat = options.repeat ?? 0;
    const rate = options.rate ?? 1;
    if (!(repeat >= 0) || (Number.isFinite(repeat) && !Number.isInteger(repeat))) {
      throw new IuiError("invalid-argument", "repeat must be a whole number of extra passes, or Infinity");
    }
    if (!(rate > 0) || !Number.isFinite(rate)) throw new IuiError("invalid-argument", "rate must be above zero");
    this.#scheduler = options.scheduler;
    this.defaults = { duration: options.defaults?.duration ?? 400, ease: options.defaults?.ease ?? "cubic-out" };
    this.#rate = rate;
    this.#delay = iuiAssertDuration(options.delay ?? 0, "delay");
    this.#time = 0 - this.#delay;
    this.#shape = {
      duration: 0,
      repeat,
      gap: iuiAssertDuration(options.gap ?? 0, "gap"),
      alternate: options.alternate ?? false,
      reversed: options.reversed ?? false,
    };
    iuiOwn(() => this.stop());
  }

  // Building

  /** Moves targets from where they are to the given values. */
  to(targets: IuiTargets, properties: IuiProperties, options: IuiTweenOptions = {}): this {
    return this.#addTween(targets, properties, options, false);
  }

  /** Moves targets from the given values to where they are. */
  from(targets: IuiTargets, properties: IuiProperties, options: IuiTweenOptions = {}): this {
    return this.#addTween(targets, properties, options, true);
  }

  /** Changes values at one instant. */
  set(targets: IuiTargets, properties: IuiProperties, at?: IuiPosition): this {
    return this.#addTween(targets, properties, at === undefined ? { duration: 0 } : { duration: 0, at }, false);
  }

  /** Runs a function whenever the playhead passes this point, in either direction. */
  call(run: (timeline: IuiTimeline) => void, at?: IuiPosition): this {
    const start = this.#position(at);
    return this.#insert({ kind: "call", at: start, end: start, run });
  }

  /** Stops playback at this point until `play()` or `reverse()` is called. */
  pauseAt(at?: IuiPosition): this {
    const start = this.#position(at);
    return this.#insert({ kind: "pause", at: start, end: start });
  }

  /** Adds empty time. */
  wait(duration: number, at?: IuiPosition): this {
    const start = this.#position(at);
    return this.#insert({ kind: "wait", at: start, end: iuiTidyTime(start + iuiAssertDuration(duration, "wait")) });
  }

  label(name: string, at?: IuiPosition): this {
    if (!/^[a-z_][\w]*(?:-[a-z_][\w]*)*$/i.test(name) || RESERVED_ANCHORS.has(name)) {
      throw new IuiError("invalid-argument", `"${name}" cannot be used as a label`);
    }
    this.#labels.set(name, this.#position(at));
    return this;
  }

  /** Places another timeline inside this one. From then on the parent drives it. */
  add(timeline: IuiTimeline, at?: IuiPosition): this {
    if (timeline.#parent) throw new IuiError("invalid-state", "the timeline already belongs to another one");
    for (let node: IuiTimeline | null = this; node; node = node.#parent) {
      if (node === timeline) throw new IuiError("cycle", "a timeline cannot contain itself");
    }
    const start = iuiTidyTime(this.#position(at) + timeline.#delay);
    timeline.stop();
    timeline.#dropLanes();
    timeline.#parent = this;
    return this.#insert({ kind: "timeline", at: start, end: start, timeline });
  }

  /** Removes everything that moves the given targets, or only the named properties. */
  remove(targets: IuiTargets, ...keys: string[]): this {
    const gone = new Set(iuiCollectTargets(targets));
    let changed = false;
    this.#children = this.#children.filter((child) => {
      if (child.kind === "timeline") child.timeline.remove(targets, ...keys);
      if (child.kind !== "tween") return true;
      const kept = child.tracks.filter(
        (track) => !gone.has(track.target) || (keys.length > 0 && !keys.includes(track.key)),
      );
      changed ||= kept.length !== child.tracks.length;
      child.tracks = kept;
      return kept.length > 0;
    });
    if (changed) this.#invalidate();
    return this;
  }

  /** Removes all content and labels. */
  clear(): this {
    for (const child of this.#children) if (child.kind === "timeline") child.timeline.#parent = null;
    this.#children = [];
    this.#labels.clear();
    this.#previous = { at: 0, end: 0 };
    this.#invalidate();
    return this;
  }

  // Reading

  /** Length of one pass in ms. */
  get duration(): number {
    this.#measure();
    return this.#shape.duration;
  }

  /** Length of all passes including the gaps, before `rate` is applied. */
  get totalDuration(): number {
    this.#measure();
    return iuiTotalDuration(this.#shape);
  }

  /** Overall time. Negative while the delay runs. */
  get time(): number {
    return this.#time;
  }

  set time(value: number) {
    this.seek(value);
  }

  /** Share of the total, from 0 to 1. */
  get progress(): number {
    const total = this.totalDuration;
    if (total === Infinity) return 0;
    return total === 0 ? (this.#time >= 0 ? 1 : 0) : Math.max(0, this.#time) / total;
  }

  set progress(value: number) {
    iuiAssertFinite(value, "progress");
    const total = this.totalDuration;
    this.seek(Math.min(1, Math.max(0, value)) * (total === Infinity ? this.duration : total));
  }

  get playhead(): IuiPlayhead {
    this.#measure();
    return iuiLocate(this.#shape, this.#time);
  }

  get isPlaying(): boolean {
    return this.#stopTick !== null;
  }

  get rate(): number {
    return this.#rate;
  }

  set rate(value: number) {
    if (!(value > 0) || !Number.isFinite(value)) throw new IuiError("invalid-argument", "rate must be above zero");
    this.#rate = value;
    this.#anchor();
    if (this.#parent) this.#parent.#invalidate();
  }

  labelTime(name: string): number | undefined {
    return this.#labels.get(name);
  }

  /** Every moving property with its target, including those of nested timelines. */
  tracks(): { target: object; key: string }[] {
    return this.#getLanes().map(({ target, key }) => ({ target, key }));
  }

  on<K extends keyof IuiTimelineEvents>(type: K, listener: (timeline: IuiTimeline) => void): () => void {
    return this.#events.on(type, listener);
  }

  /** Resolves when playback ends: `true` at the end, `false` if it was stopped or rewound. */
  get finished(): Promise<boolean> {
    if (!this.#outcome) {
      let resolve!: (completed: boolean) => void;
      const promise = new Promise<boolean>((done) => (resolve = done));
      this.#outcome = { promise, resolve };
      if (!this.isPlaying && this.totalDuration > 0 && this.#time >= this.totalDuration) resolve(true);
    }
    return this.#outcome.promise;
  }

  // Playing

  /** Plays forward from here. At the end nothing happens; use `restart()`. */
  play(): this {
    return this.#start(1);
  }

  /** Plays backward from here. */
  reverse(): this {
    return this.#start(-1);
  }

  /** Changes direction, or resumes in the opposite one. */
  toggle(): this {
    return this.#start(this.#direction === 1 ? -1 : 1);
  }

  pause(): this {
    if (!this.isPlaying) return this;
    this.#halt();
    this.#events.emit("pause", this);
    return this;
  }

  restart(): this {
    this.#assertRoot();
    this.#halt();
    this.#revision++;
    this.#rank = iuiNextRank();
    this.#time = 0 - this.#delay;
    this.#delivered = 0;
    if (this.#time === 0) this.#render(0);
    return this.#start(1);
  }

  /** Shows the state at a given time. Calls that lie between are run unless `silent` is set. */
  seek(time: number, options: { silent?: boolean } = {}): this {
    this.#assertRoot();
    iuiAssertFinite(time, "time");
    this.#rank = iuiNextRank();
    this.#revision++;
    this.#advance(Math.max(-this.#delay, time), options.silent ?? false);
    this.#anchor();
    return this;
  }

  /** Jumps to a label. */
  seekLabel(name: string, options: { silent?: boolean } = {}): this {
    const time = this.#labels.get(name);
    if (time === undefined) throw new IuiError("invalid-argument", `there is no label "${name}"`);
    return this.seek(time, options);
  }

  /** Jumps to the end, or to the end of the first pass when it loops forever. */
  finish(): this {
    this.#assertRoot();
    this.#direction = 1;
    this.seek(this.totalDuration === Infinity ? this.duration : this.totalDuration);
    this.#halt();
    this.#settle(true);
    return this;
  }

  /** Ends playback where it is and gives up its properties. */
  stop(): this {
    this.#halt();
    this.#revision++;
    for (const lane of this.#lanes ?? []) iuiReleaseClaim(this, lane);
    this.#settle(false);
    return this;
  }

  /** Stops and puts every property back to what it was before the timeline touched it. */
  revert(): this {
    this.stop();
    const origins = [...this.#origins].flatMap(([target, byKey]) =>
      [...byKey].map(([key, origin]) => ({ target, key, origin })),
    );
    for (const { target, key, origin } of origins.reverse()) iuiRestore(target, key, origin);
    this.#dropLanes();
    this.#origins.clear();
    this.#time = 0 - this.#delay;
    this.#delivered = 0;
    this.#direction = 1;
    return this;
  }

  // Internals

  #assertRoot(): void {
    if (this.#parent) throw new IuiError("invalid-state", "this timeline is driven by its parent; control the parent instead");
  }

  #position(at: IuiPosition = "end"): number {
    if (typeof at === "number") return iuiTidyTime(iuiAssertFinite(at, "position"));
    const match = /^\s*([a-z_][\w]*(?:-[a-z_][\w]*)*)\s*(?:([+-])\s*(\d+\.?\d*|\.\d+))?\s*$/i.exec(at);
    if (!match) throw new IuiError("parse-failed", `"${at}" is not a position`);
    const name = match[1]!;
    const base =
      name === "end"
        ? this.duration
        : name === "with"
          ? this.#previous.at
          : name === "after"
            ? this.#previous.end
            : this.#labels.get(name);
    if (base === undefined) throw new IuiError("invalid-argument", `there is no label "${name}"`);
    if (base === Infinity) throw new IuiError("invalid-state", "nothing can follow a timeline that loops forever");
    const offset = match[3] === undefined ? 0 : Number(match[3]) * (match[2] === "-" ? -1 : 1);
    return iuiTidyTime(base + offset);
  }

  #addTween(targets: IuiTargets, properties: IuiProperties, options: IuiTweenOptions, inverted: boolean): this {
    const easeInput = options.ease ?? this.defaults.ease;
    const ease = iuiResolveEase(easeInput);
    const natural = typeof easeInput === "object" ? (easeInput as { duration?: number }).duration : undefined;
    const duration = iuiAssertDuration(options.duration ?? natural ?? this.defaults.duration, "duration");
    const at = this.#position(options.at);
    const list = iuiCollectTargets(targets);
    const tracks: TweenChild["tracks"] = [];
    let end = at;
    for (const [index, target] of list.entries()) {
      const wait = typeof options.delay === "function" ? options.delay(target, index, list.length) : (options.delay ?? 0);
      const delay = iuiAssertFinite(wait, "delay");
      for (const [key, input] of Object.entries(properties)) {
        if (input === undefined || input === null) continue;
        const shape = typeof input === "function" ? input(target, index, list.length) : input;
        const segments = iuiBuildSegments(key, shape, { delay, duration, ease });
        if (inverted) {
          const only = segments[0]!;
          if (segments.length > 1 || only.from !== undefined) {
            throw new IuiError("invalid-argument", `from() takes a single value for "${key}"; use to() for keyframes`);
          }
          only.from = only.path[0]!;
          only.path = [undefined];
        }
        const last = segments[segments.length - 1]!;
        end = Math.max(end, iuiTidyTime(at + last.start + last.duration));
        tracks.push({ target, key, segments });
      }
    }
    if (tracks.length === 0) end = iuiTidyTime(at + duration);
    return this.#insert({ kind: "tween", at, end, tracks });
  }

  #insert(child: Child): this {
    this.#children.push(child);
    this.#previous = child;
    this.#invalidate();
    if (child.kind === "timeline") this.#measure();
    return this;
  }

  #invalidate(): void {
    this.#dropLanes();
    this.#shape.duration = -1;
    if (this.#parent) this.#parent.#invalidate();
    this.#prime();
  }

  #dropLanes(): void {
    for (const lane of this.#lanes ?? []) iuiReleaseClaim(this, lane);
    this.#lanes = null;
    this.#captured.clear();
  }

  /** Content that starts from given values must show them before the first play. */
  #prime(): void {
    if (this.#parent || this.#primed || this.isPlaying) return;
    const waiting = this.#children.some(
      (child) => child.kind === "tween" && child.tracks.some((track) => track.segments[0]!.from !== undefined),
    );
    if (!waiting) return;
    this.#primed = true;
    const revision = this.#revision;
    this.#clock().once("update", () => {
      this.#primed = false;
      if (this.#parent || revision !== this.#revision || this.isPlaying) return;
      this.#rank ||= iuiNextRank();
      this.#render(this.#time);
    });
  }

  #clock(): IuiScheduler {
    return (this.#scheduler ??= iuiDefaultScheduler());
  }

  #measure(): void {
    if (this.#shape.duration >= 0) return;
    let end = 0;
    for (const child of this.#children) {
      if (child.kind === "timeline") child.end = iuiTidyTime(child.at + child.timeline.totalDuration / child.timeline.#rate);
      end = Math.max(end, child.end);
    }
    this.#shape.duration = end;
  }

  #buildLanes(): IuiLane[] {
    this.#measure();
    const table = new Map<object, Map<string, IuiLane>>();
    const lane = (target: object, key: string): IuiLane => {
      let byKey = table.get(target);
      if (!byKey) table.set(target, (byKey = new Map()));
      let found = byKey.get(key);
      if (!found) byKey.set(key, (found = new IuiLane(target, key)));
      return found;
    };
    for (const child of this.#children) {
      if (child.kind === "tween") {
        for (const { target, key, segments } of child.tracks) {
          const into = lane(target, key);
          const lead = segments[0]!.start;
          const shifted = segments.map((segment) => ({ ...segment, start: segment.start - lead }));
          into.add(new IuiTweenClip(iuiTidyTime(child.at + lead), shifted, into.prepare));
        }
      } else if (child.kind === "timeline") {
        for (const inner of child.timeline.#buildLanes()) {
          lane(inner.target, inner.key).add(child.timeline.#asClip(inner, child.at));
        }
      }
    }
    return [...table.values()].flatMap((byKey) => [...byKey.values()]);
  }

  #asClip(lane: IuiLane, at: number): IuiClip {
    const lead = this.#shape.reversed ? 0 : lane.start / this.#rate;
    return {
      start: iuiTidyTime(at + lead),
      hasFrom: lane.hasFrom,
      resolve: (below) => lane.resolve(below),
      valueAt: (time) => lane.valueAt(iuiLocate(this.#shape, iuiTidyTime((time - at) * this.#rate)).local),
    };
  }

  #getLanes(): IuiLane[] {
    return (this.#lanes ??= this.#buildLanes());
  }

  #render(time: number): void {
    const lanes = this.#getLanes();
    const before = time < 0;
    const { local } = iuiLocate(this.#shape, time);
    // All reads come first, so writing never forces the browser to lay out twice.
    for (const lane of lanes) {
      if (this.#captured.has(lane)) {
        if (!iuiHolds(this, lane) && iuiClaim(this, this.#rank, lane)) this.#captured.set(lane, undefined);
        continue;
      }
      const early = before || local < lane.start - EPSILON;
      if (early && !lane.hasFrom) continue;
      const held = iuiClaim(this, this.#rank, lane);
      if (!held) continue;
      let byKey = this.#origins.get(lane.target);
      if (!byKey) this.#origins.set(lane.target, (byKey = new Map()));
      const origin = byKey.get(lane.key) ?? held;
      byKey.set(lane.key, origin);
      lane.resolve(origin.value);
      this.#captured.set(lane, undefined);
    }
    const touched = new Map<object, IuiLane>();
    for (const lane of lanes) {
      if (!this.#captured.has(lane) || !iuiHolds(this, lane)) continue;
      const value = lane.valueAt(local);
      if (Object.is(value, this.#captured.get(lane))) continue;
      this.#captured.set(lane, value);
      lane.adapter.write(lane.target, lane.key, value);
      touched.set(lane.target, lane);
    }
    for (const [target, lane] of touched) lane.adapter.flush?.(target);
  }

  #start(direction: 1 | -1): this {
    this.#assertRoot();
    this.#direction = direction;
    this.#rank = iuiNextRank();
    const total = this.totalDuration;
    if (direction === 1 ? this.#time >= total && total > 0 : this.#time <= 0) {
      this.#halt();
      return this;
    }
    this.#anchor();
    if (!this.#stopTick) {
      if (this.#outcome) this.#outcome = null;
      this.#stopTick = this.#clock().every("update", (frame) => this.#tick(frame.time));
    }
    return this;
  }

  #anchor(): void {
    this.#anchorTime = this.#time;
    this.#anchorClock = this.#clock().time;
  }

  #halt(): void {
    this.#stopTick?.();
    this.#stopTick = null;
  }

  #settle(completed: boolean): void {
    this.#outcome?.resolve(completed);
    if (!completed) this.#outcome = null;
  }

  #tick(clock: number): void {
    const total = this.totalDuration;
    let next = this.#anchorTime + (clock - this.#anchorClock) * this.#rate * this.#direction;
    const stop = this.#nextPause(this.#time, next);
    if (stop !== null) next = stop;
    const ended = this.#direction === 1 ? next >= total : next <= 0;
    if (ended) next = this.#direction === 1 ? total : 0;
    const revision = this.#revision;
    // Stopping first lets a callback start the timeline again.
    if (ended || stop !== null) this.#halt();
    const outcome = this.#outcome;
    this.#advance(next, false);
    if (stop !== null && !ended && revision === this.#revision) this.#events.emit("pause", this);
    if (!ended) return;
    outcome?.resolve(this.#direction === 1);
    if (this.#direction === -1 && revision === this.#revision) this.#events.emit("rewind", this);
  }

  /** First pause point on the way, on the overall clock. */
  #nextPause(from: number, to: number): number | null {
    const pauses = this.#children.filter((child) => child.kind === "pause");
    if (pauses.length === 0 || from === to) return null;
    const direction = to > from ? 1 : -1;
    const cycle = this.#shape.duration + this.#shape.gap;
    const first = iuiLocate(this.#shape, from).iteration;
    let nearest: number | null = null;
    for (const iteration of [first, first + direction]) {
      if (iteration < 0 || iteration > this.#shape.repeat) continue;
      const backward = this.#shape.reversed !== (this.#shape.alternate && iteration % 2 === 1);
      for (const { at } of pauses) {
        const point = iuiTidyTime(iteration * cycle + (backward ? this.#shape.duration - at : at));
        if (!crosses(point, from, to, direction, false)) continue;
        if (nearest === null || (point - nearest) * direction < 0) nearest = point;
      }
    }
    return nearest;
  }

  #advance(time: number, silent: boolean): void {
    const total = this.totalDuration;
    const from = Math.min(this.#delivered, total);
    const to = Math.min(Math.max(time, 0), total);
    const wasEarly = this.#time < 0;
    this.#time = Math.min(iuiTidyTime(time), total);
    this.#delivered = to;
    this.#render(this.#time);
    if (silent || this.#time < 0) return;
    const direction = to < from ? -1 : 1;
    const crossings: Crossing[] = [];
    if (from !== to || (total === 0 && (wasEarly || this.isPlaying || this.#delay === 0))) {
      const include = direction === 1 ? from === 0 : from === total;
      this.#collect(from, to, direction, include, (at, run) => crossings.push({ time: at, run }));
    } else if (!wasEarly) return;
    const revision = this.#revision;
    let updated = false;
    for (const crossing of crossings) {
      // The start event goes out before the update, everything else after it.
      if (!updated && crossing.time > 0) {
        updated = true;
        this.#events.emit("update", this);
        if (revision !== this.#revision) return;
      }
      this.#delivered = crossing.time;
      try {
        crossing.run();
      } catch (error) {
        iuiReportError(error);
      }
      if (revision !== this.#revision) return;
    }
    this.#delivered = to;
    if (!updated) this.#events.emit("update", this);
  }

  /** Lists every call and event between two overall times, in travel order. */
  #collect(
    from: number,
    to: number,
    direction: 1 | -1,
    include: boolean,
    emit: (time: number, run: () => void) => void,
  ): void {
    this.#measure();
    const { duration, gap, alternate, reversed } = this.#shape;
    const cycle = duration + gap;
    const total = iuiTotalDuration(this.#shape);
    const a = iuiLocate(this.#shape, from);
    const b = iuiLocate(this.#shape, to);
    const forward = direction === 1;
    if (forward && include && from === 0) emit(0, () => this.#events.emit("start", this));

    const pass = (iteration: number, start: number, end: number, open: boolean): void => {
      const backward = reversed !== (alternate && iteration % 2 === 1);
      const local = (elapsed: number) => (backward ? duration - elapsed : elapsed);
      const offset = iteration === 0 ? 0 : iteration * cycle;
      const found: Crossing[] = [];
      this.#collectPass(local(start), local(end), backward ? (-direction as 1 | -1) : direction, open, (time, run) =>
        found.push({ time, run }),
      );
      for (const { time, run } of found) emit(iuiTidyTime(offset + local(time)), run);
    };

    if (a.iteration === b.iteration) pass(a.iteration, a.elapsed, b.elapsed, include);
    else {
      // Passes that lie completely between the two are skipped, which bounds the work after a long stall.
      pass(a.iteration, a.elapsed, forward ? duration : 0, include);
      emit(forward ? b.iteration * cycle : a.iteration * cycle, () => this.#events.emit("repeat", this));
      const turned = alternate && Math.abs(b.iteration - a.iteration) % 2 === 1;
      pass(b.iteration, forward ? 0 : duration, b.elapsed, !turned);
    }
    if (forward && to >= total && (from < total || include)) emit(total, () => this.#events.emit("complete", this));
  }

  #collectPass(
    from: number,
    to: number,
    direction: 1 | -1,
    include: boolean,
    emit: (time: number, run: () => void) => void,
  ): void {
    const found: Crossing[] = [];
    const ordered = direction === 1 ? this.#children : [...this.#children].reverse();
    for (const child of ordered) {
      if (child.kind === "call") {
        const at = Math.max(0, child.at);
        if (crosses(at, from, to, direction, include)) found.push({ time: at, run: () => child.run(this) });
      } else if (child.kind === "timeline") {
        const { timeline: inner, at, end } = child;
        const [near, far] = direction === 1 ? [at, end] : [end, at];
        if ((from - far) * direction > EPSILON || (to - near) * direction < -EPSILON) continue;
        const total = inner.totalDuration;
        const map = (time: number) => Math.min(total, Math.max(0, iuiTidyTime((time - at) * inner.#rate)));
        const entered = (near - from) * direction > EPSILON;
        inner.#collect(map(from), map(to), direction, entered || include, (time, run) =>
          found.push({ time: iuiTidyTime(at + time / inner.#rate), run }),
        );
      }
    }
    found.sort((x, y) => (x.time - y.time) * direction);
    for (const { time, run } of found) emit(time, run);
  }
}

export interface IuiAnimateOptions extends IuiTweenDefaults, IuiPlaybackOptions {
  stagger?: IuiTweenOptions["delay"];
  scheduler?: IuiScheduler;
}

/** Animates targets right away and returns the running timeline. */
export function iuiAnimate(targets: IuiTargets, properties: IuiProperties, options: IuiAnimateOptions = {}): IuiTimeline {
  const { duration, ease, stagger, ...playback } = options;
  const tween: IuiTweenOptions = {};
  if (duration !== undefined) tween.duration = duration;
  if (ease !== undefined) tween.ease = ease;
  if (stagger !== undefined) tween.delay = stagger;
  return new IuiTimeline(playback).to(targets, properties, tween).play();
}
