import { type IuiMixer, iuiMix } from "../core/mix.ts";
import type { IuiEase } from "./easing.ts";
import { type IuiOrigin, type IuiTargetAdapter, type IuiValue, iuiAdapterFor } from "./target.ts";

/** One stretch between two values, in ms relative to the start of its tween. */
export interface IuiSegment {
  start: number;
  duration: number;
  from?: IuiValue;
  /** Values passed on the way, the last one being the destination. Left open, it returns to what was there. */
  path: (IuiValue | undefined)[];
  /** Shapes the whole stretch, not each leg. */
  ease: IuiEase;
}

/** Something that supplies a property with values from a certain moment on. */
export interface IuiClip {
  /** Moment it takes the property over. */
  readonly start: number;
  /** Shows its first value even before `start`, when nothing else came earlier. */
  readonly hasFrom: boolean;
  /** Fixes the open values. `below` is what the property showed right before. */
  resolve(below: IuiValue): void;
  valueAt(time: number): IuiValue;
}

const NUMERIC = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]*)$/i;
const RELATIVE = /^([+\-*])=\s*([+-]?(?:\d+\.?\d*|\.\d+))(%|[a-z]*)$/i;

/** Applies `+=`, `-=` and `*=`, and lends the unit of the previous value to plain numbers. */
export function iuiResolveValue(value: IuiValue, previous: IuiValue, lends = true): IuiValue {
  const before = NUMERIC.exec(String(previous).trim());
  if (typeof value === "number") {
    return lends && typeof previous === "string" && before?.[2] ? `${value}${before[2]}` : value;
  }
  const change = RELATIVE.exec(value.trim());
  if (!change) return value;
  const base = before ? Number(before[1]) : 0;
  const amount = Number(change[2]);
  const result = change[1] === "+" ? base + amount : change[1] === "-" ? base - amount : base * amount;
  const unit = change[1] === "*" ? before?.[2] : change[3] || before?.[2];
  return unit || typeof previous === "string" ? `${Number(result.toFixed(7))}${unit ?? ""}` : result;
}

export class IuiTweenClip implements IuiClip {
  readonly start: number;
  readonly hasFrom: boolean;
  #segments: IuiSegment[];
  #prepare: (value: IuiValue) => IuiValue;
  #mixers: IuiMixer<IuiValue>[] = [];
  #first: IuiValue = 0;
  #lends: boolean;

  constructor(start: number, segments: IuiSegment[], prepare: (value: IuiValue) => IuiValue, lends = true) {
    this.#lends = lends;
    this.start = start;
    this.#segments = segments;
    this.#prepare = prepare;
    this.hasFrom = segments[0]?.from !== undefined;
  }

  resolve(below: IuiValue): void {
    let previous = below;
    this.#mixers = this.#segments.map((segment, i) => {
      const from = segment.from === undefined ? previous : this.#prepare(iuiResolveValue(segment.from, previous, this.#lends));
      if (i === 0) this.#first = from;
      previous = from;
      const legs = segment.path.map((stop) => {
        const to = stop === undefined ? below : this.#prepare(iuiResolveValue(stop, previous, this.#lends));
        const leg = iuiMix(previous, to);
        previous = to;
        return leg;
      });
      if (legs.length === 1) return legs[0]!;
      return (t) => {
        const leg = Math.min(legs.length - 1, Math.max(0, Math.floor(t * legs.length)));
        return legs[leg]!(t * legs.length - leg);
      };
    });
  }

  valueAt(time: number): IuiValue {
    const local = time - this.start;
    let at = -1;
    while (at + 1 < this.#segments.length && this.#segments[at + 1]!.start <= local + 1e-7) at++;
    if (at < 0) return this.#first;
    const segment = this.#segments[at]!;
    const progress = segment.duration <= 0 ? 1 : Math.min(1, Math.max(0, (local - segment.start) / segment.duration));
    return this.#mixers[at]!(progress === 1 ? 1 : progress === 0 ? 0 : segment.ease(progress));
  }
}

/**
 * Every value one property takes over the whole timeline. The clip that started last
 * owns the property, which is decided from time alone, so jumping, scrubbing and
 * playing backwards all show the same picture.
 */
export class IuiLane {
  readonly target: object;
  readonly key: string;
  readonly adapter: IuiTargetAdapter;
  #clips: IuiClip[] = [];

  constructor(target: object, key: string) {
    this.target = target;
    this.key = key;
    this.adapter = iuiAdapterFor(target);
  }

  get start(): number {
    return this.#clips[0]?.start ?? 0;
  }

  get hasFrom(): boolean {
    return this.#clips[0]?.hasFrom ?? false;
  }

  /** Whether a plain number takes over the unit that was there before. */
  get lends(): boolean {
    return !this.adapter.isUnitless?.(this.key);
  }

  prepare = (value: IuiValue): IuiValue => this.adapter.prepare?.(this.target, this.key, value) ?? value;

  /** Clips that start together are ordered by when they were added. */
  add(clip: IuiClip): void {
    let at = this.#clips.length;
    while (at > 0 && this.#clips[at - 1]!.start > clip.start) at--;
    this.#clips.splice(at, 0, clip);
  }

  resolve(below: IuiValue): void {
    let previous = below;
    for (const [i, clip] of this.#clips.entries()) {
      if (i > 0) previous = this.#clips[i - 1]!.valueAt(clip.start);
      clip.resolve(previous);
    }
  }

  valueAt(time: number): IuiValue {
    let owner = this.#clips[0]!;
    for (const clip of this.#clips) {
      if (clip.start > time + 1e-7) break;
      owner = clip;
    }
    return owner.valueAt(time);
  }
}

interface Claim {
  owner: object;
  rank: number;
  origin: IuiOrigin;
}

const claims = new WeakMap<object, Map<string, Claim>>();
let lastRank = 0;

/** Later activations win over earlier ones. */
export function iuiNextRank(): number {
  return ++lastRank;
}

/**
 * Asks for a property that another timeline may hold. The newer activation gets it.
 * Returns the state from before the claim, or `null` when the property is taken.
 */
export function iuiClaim(owner: object, rank: number, lane: IuiLane): IuiOrigin | null {
  let byKey = claims.get(lane.target);
  if (!byKey) claims.set(lane.target, (byKey = new Map()));
  const held = byKey.get(lane.key);
  if (held?.owner === owner) {
    held.rank = rank;
    return held.origin;
  }
  if (held && held.rank > rank) return null;
  const origin = lane.adapter.capture(lane.target, lane.key);
  byKey.set(lane.key, { owner, rank, origin });
  return origin;
}

export function iuiHolds(owner: object, lane: IuiLane): boolean {
  return claims.get(lane.target)?.get(lane.key)?.owner === owner;
}

export function iuiReleaseClaim(owner: object, lane: IuiLane): void {
  if (iuiHolds(owner, lane)) claims.get(lane.target)!.delete(lane.key);
}

/** Puts a property back, or hands the original state to whichever timeline uses it now. */
export function iuiRestore(target: object, key: string, origin: IuiOrigin): void {
  const held = claims.get(target)?.get(key);
  if (held) Object.assign(held.origin, origin);
  else origin.restore();
}
