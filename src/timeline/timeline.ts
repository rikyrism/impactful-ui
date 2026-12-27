import { IuiError, iuiAssertFinite, iuiReportError } from "../core/errors.ts";
import { IuiEmitter } from "../core/events.ts";
import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { iuiCurrentScope } from "../core/scope.ts";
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
  #primeRevision = 0;
  #outcome: { promise: Promise<boolean>; resolve: (completed: boolean) => void; done: boolean } | null = null;
  #scope = iuiCurrentScope();
  #forget: () => void = () => {};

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
    this.#own();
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

  /**
   * Stops playback at this point until `play()` or `reverse()` is called. A timeline that
   * stands on the point already passes it, so a pause at 0 needs a delay before it.
   */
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
    const start = iuiTidyTime(this.#position(at) + timeline.#delay / timeline.#rate);
    // Whatever it has shown so far is taken back, since the parent decides from now on.
    timeline.revert();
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
    return total === 0 ? (this.#time >= 0 ? 1 : 0) : Math.min(1, Math.max(0, this.#time) / total);
  }

  set progress(value: number) {
    iuiAssertFinite(value, "progress");
    if (this.totalDuration < Infinity) this.seek(Math.min(1, Math.max(0, value)) * this.totalDuration);
    else if (value >= 1) this.#seekPassEnd();
    else this.seek(Math.max(0, value) * this.#passLength());
  }

  get playhead(): IuiPlayhead {
    this.#measure();
    return iuiLocate(this.#shape, this.#time);
  }

  get isPlaying(): boolean {
    return this.#stopTick !== null;
  }

  /** 1 while it runs forward, -1 while it runs back. */
  get direction(): 1 | -1 {
    return this.#direction;
  }

  get rate(): number {
    return this.#rate;
  }

  set rate(value: number) {
    if (!(value > 0) || !Number.isFinite(value)) throw new IuiError("invalid-argument", "rate must be above zero");
    const parent = this.#parent;
    const child = (parent ? parent.#children : []).find((entry) => entry.kind === "timeline" && entry.timeline === this);
    // The delay plays at the same speed as the rest.
    if (child) child.at = iuiTidyTime(child.at + this.#delay / value - this.#delay / this.#rate);
    this.#rate = value;
    this.#anchor();
    if (parent) parent.#invalidate();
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
    if (this.#scope?.isDisposed) return Promise.resolve(false);
    if (!this.#outcome) {
      let resolve!: (completed: boolean) => void;
      const promise = new Promise<boolean>((done) => (resolve = done));
      this.#outcome = { promise, resolve, done: false };
      if (!this.isPlaying && this.totalDuration > 0 && this.#time >= this.totalDuration) this.#settle(true);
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
    this.#render(this.#time);
    return this.#start(1);
  }

  /** Shows the state at a given time. Calls that lie between are run unless `silent` is set. */
  seek(time: number, options: { silent?: boolean } = {}): this {
    this.#assertRoot();
    iuiAssertFinite(time, "time");
    this.#rank = iuiNextRank();
    this.#revision++;
    if (this.#outcome?.done && time < this.totalDuration) this.#outcome = null;
    this.#advance(Math.max(-this.#delay, time), options.silent ?? false);
    this.#anchor();
    return this;
  }

  /** Jumps to a label. */
  seekLabel(name: string, options: { silent?: boolean } = {}): this {
    const time = this.#labels.get(name);
    if (time === undefined) throw new IuiError("invalid-argument", `there is no label "${name}"`);
    this.#measure();
    return this.seek(this.#shape.reversed ? this.#shape.duration - time : time, options);
  }

  /** Jumps to the end, or to the end of the first pass when it loops forever. */
  finish(): this {
    this.#assertRoot();
    this.#direction = 1;
    this.#halt();
    const outcome = this.#conclude();
    if (this.totalDuration === Infinity) this.#seekPassEnd();
    else this.seek(this.totalDuration);
    outcome?.resolve(true);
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

  /**
   * Stops and puts every property back to what it was before the timeline touched it.
   * When several timelines moved the same property, revert the newest one first.
   */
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

  /**
   * Shows several moments, calls `read` at each of them, and puts everything back. No events
   * go out and playback is not disturbed.
   */
  sample(times: Iterable<number>, read: (time: number) => void): void {
    this.#assertRoot();
    const known = new Set(this.#captured.keys());
    this.#rank ||= iuiNextRank();
    try {
      for (const time of times) {
        this.#render(iuiAssertFinite(time, "time"));
        read(time);
      }
    } finally {
      for (const lane of [...this.#captured.keys()].reverse()) {
        if (known.has(lane)) continue;
        const origin = this.#origins.get(lane.target)?.get(lane.key);
        iuiReleaseClaim(this, lane);
        if (origin) iuiRestore(lane.target, lane.key, origin);
        this.#origins.get(lane.target)?.delete(lane.key);
        this.#captured.delete(lane);
      }
      if (known.size > 0) this.#render(this.#time);
    }
  }

  // Internals

  #own(): void {
    this.#forget();
    this.#forget = this.#scope && !this.#scope.isDisposed ? this.#scope.own(() => this.stop()) : () => {};
  }

  /** Marks the promise as answered, so that a restart from a listener gets a new one. */
  #conclude(): { resolve: (completed: boolean) => void } | null {
    const outcome = this.#outcome;
    if (!outcome || outcome.done) return null;
    outcome.done = true;
    return outcome;
  }

  /** Length of one pass, in which contents that loop forever count once. */
  #passLength(): number {
    this.#measure();
    if (this.#shape.duration < Infinity) return this.#shape.duration;
    return this.#children.reduce(
      (end, child) => Math.max(end, child.kind === "timeline" && child.end === Infinity ? child.at + child.timeline.#passLength() / child.timeline.#rate : child.end),
      0,
    );
  }

  /** Shows the last moment of the first pass. One step further, a loop would show its beginning. */
  #seekPassEnd(): void {
    const end = this.#passLength();
    this.seek(Math.max(0, end - 1e-6));
    if (this.#shape.duration < Infinity) this.#show(this.#shape.reversed ? 0 : end, false);
  }

  #assertRoot(): void {
    if (this.#parent) throw new IuiError("invalid-state", "this timeline is driven by its parent; control the parent instead");
  }

  #position(at: IuiPosition = "end"): number {
    this.#measure();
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
    this.#primeRevision = this.#revision;
    if (this.#parent || this.#primed || this.isPlaying || !this.#startsFromGiven()) return;
    this.#primed = true;
    this.#clock().once("update", () => {
      this.#primed = false;
      if (this.#parent || this.#primeRevision !== this.#revision || this.isPlaying) return;
      this.#rank ||= iuiNextRank();
      this.#render(this.#time);
    });
  }

  #startsFromGiven(): boolean {
    return this.#children.some((child) =>
      child.kind === "timeline" ? child.timeline.#startsFromGiven() : child.kind === "tween" && child.tracks.some((track) => track.segments[0]!.from !== undefined),
    );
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
          into.add(new IuiTweenClip(iuiTidyTime(child.at + lead), shifted, into.prepare, into.lends));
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
    const start = iuiTidyTime(at + lead);
    let before: IuiValue = 0;
    return {
      start,
      hasFrom: lane.hasFrom,
      resolve: (below) => {
        before = below;
        lane.resolve(below);
      },
      valueAt: (time) => {
        if (time < start - EPSILON && !lane.hasFrom) return before;
        return lane.valueAt(iuiLocate(this.#shape, iuiTidyTime((time - at) * this.#rate)).local);
      },
    };
  }

  #getLanes(): IuiLane[] {
    return (this.#lanes ??= this.#buildLanes());
  }

  #render(time: number): void {
    this.#measure();
    this.#show(iuiLocate(this.#shape, time).local, time < 0);
  }

  #show(local: number, before: boolean): void {
    const lanes = this.#getLanes();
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
    if (this.#scope?.isDisposed) return this;
    this.#direction = direction;
    this.#rank = iuiNextRank();
    const total = this.totalDuration;
    if (direction === 1 ? this.#time >= total && total > 0 : this.#time <= 0) {
      this.#halt();
      this.#settle(direction === 1);
      return this;
    }
    this.#anchor();
    if (this.#outcome?.done) this.#outcome = null;
    if (!this.#stopTick) {
      this.#own();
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
    this.#conclude()?.resolve(completed);
    if (!completed) this.#outcome = null;
    this.#forget();
  }

  #tick(clock: number): void {
    const total = this.totalDuration;
    // Listeners may turn the timeline around, which must not change what is reported about this frame.
    const direction = this.#direction;
    let next = this.#anchorTime + (clock - this.#anchorClock) * this.#rate * direction;
    const stop = this.#nextPause(this.#time, next);
    if (stop !== null) next = stop;
    const ended = direction === 1 ? next >= total : next <= 0;
    if (ended) next = direction === 1 ? total : 0;
    const revision = this.#revision;
    // Stopping first lets a callback start the timeline again.
    if (ended || stop !== null) this.#halt();
    const outcome = ended ? this.#conclude() : null;
    if (ended) this.#forget();
    this.#advance(next, false);
    if (stop !== null && !ended && revision === this.#revision) this.#events.emit("pause", this);
    if (!ended) return;
    outcome?.resolve(direction === 1);
    if (direction === -1 && revision === this.#revision) this.#events.emit("rewind", this);
  }

  #hasPause(): boolean {
    return this.#children.some((child) => child.kind === "pause" || (child.kind === "timeline" && child.timeline.#hasPause()));
  }

  /** First pause point on the way, on the overall clock, those of inner timelines included. */
  #nextPause(from: number, to: number): number | null {
    if (from === to || !this.#hasPause()) return null;
    const direction = to > from ? 1 : -1;
    let nearest: number | null = null;
    this.#collect(Math.max(0, from), Math.max(0, to), direction, from < 0, (time) => {
      if (crosses(time, from, to, direction, false) && (nearest === null || (time - nearest) * direction < 0)) nearest = time;
    }, true);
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

  /** Lists every call and event between two overall times, in travel order. Or only the pause points. */
  #collect(
    from: number,
    to: number,
    direction: 1 | -1,
    include: boolean,
    emit: (time: number, run: () => void) => void,
    pauses = false,
  ): void {
    this.#measure();
    const { duration, gap, alternate, reversed } = this.#shape;
    const cycle = duration + gap;
    const total = iuiTotalDuration(this.#shape);
    const a = iuiLocate(this.#shape, from);
    const b = iuiLocate(this.#shape, to);
    const forward = direction === 1;
    if (!pauses && forward && include && from === 0) emit(0, () => this.#events.emit("start", this));

    const pass = (iteration: number, start: number, end: number, open: boolean): void => {
      const backward = reversed !== (alternate && iteration % 2 === 1);
      const local = (elapsed: number) => (backward ? duration - elapsed : elapsed);
      const offset = iteration === 0 ? 0 : iteration * cycle;
      const found: Crossing[] = [];
      this.#collectPass(local(start), local(end), backward ? (-direction as 1 | -1) : direction, open, (time, run) =>
        found.push({ time, run }),
        pauses,
      );
      for (const { time, run } of found) emit(iuiTidyTime(offset + local(time)), run);
    };

    if (a.iteration === b.iteration) pass(a.iteration, a.elapsed, b.elapsed, include);
    else {
      // Passes that lie completely between the two are skipped, which bounds the work after a long stall.
      pass(a.iteration, a.elapsed, forward ? duration : 0, include);
      if (!pauses) emit(forward ? b.iteration * cycle : a.iteration * cycle, () => this.#events.emit("repeat", this));
      const turned = alternate && Math.abs(b.iteration - a.iteration) % 2 === 1;
      pass(b.iteration, forward ? 0 : duration, b.elapsed, !turned);
    }
    if (!pauses && forward && to >= total && (from < total || include)) emit(total, () => this.#events.emit("complete", this));
  }

  #collectPass(
    from: number,
    to: number,
    direction: 1 | -1,
    include: boolean,
    emit: (time: number, run: () => void) => void,
    pauses = false,
  ): void {
    const found: Crossing[] = [];
    const ordered = direction === 1 ? this.#children : [...this.#children].reverse();
    for (const child of ordered) {
      if (child.kind === "pause" && pauses) {
        const at = Math.max(0, child.at);
        if (crosses(at, from, to, direction, include)) found.push({ time: at, run: () => {} });
      } else if (child.kind === "call" && !pauses) {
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
          pauses,
        );
      }
    }
    // What belongs to one moment keeps its order, whatever the last digits say.
    found.sort((x, y) => (Math.abs(x.time - y.time) <= EPSILON ? 0 : (x.time - y.time) * direction));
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
