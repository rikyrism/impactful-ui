import { iuiClamp } from "../core/math.ts";
import type { IuiPoint } from "../core/matrix.ts";
import { type IuiEase, iuiBezierEase, iuiLinear } from "../timeline/easing.ts";
import { IuiPath, IuiPathBuilder } from "./path.ts";

export type Json = Record<string, unknown>;

/** A value as a pure function of the frame. */
export type Track<T> = (frame: number) => T;

/** What the compiler needs to know about the whole file. */
export interface ClipContext {
  /** Replacement values for theme slots. */
  slots: Json;
  /** Notes something that will not look as designed. Each message is kept once. */
  warn(message: string): void;
  /** Older files store colours as bytes. */
  byteColors: boolean;
}

export const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const record = (value: unknown): Json => (isRecord(value) ? value : {});
export const num = (value: unknown, fallback = 0): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
export const text = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);

const numbers = (value: unknown): number[] => (Array.isArray(value) ? value.map((item) => num(item)) : [num(value)]);

interface Key<T> {
  at: number;
  start: T;
  end: T;
  hold: boolean;
  eases: IuiEase[];
  raw: Json;
}

/** Curves for every component. Files give either one handle for all or one each. */
function readEases(raw: Json): IuiEase[] {
  if (!isRecord(raw.o) || !isRecord(raw.i)) return [iuiLinear];
  const [x1, y1, x2, y2] = [numbers(raw.o.x), numbers(raw.o.y), numbers(raw.i.x), numbers(raw.i.y)];
  return Array.from({ length: Math.max(x1.length, y1.length, x2.length, y2.length) }, (_, i) =>
    iuiBezierEase(x1[i] ?? x1[0]!, y1[i] ?? y1[0]!, x2[i] ?? x2[0]!, y2[i] ?? y2[0]!),
  );
}

/** Finds content of a property, after replacing it from a theme slot. */
function contentOf(raw: unknown, context: ClipContext): unknown {
  if (!isRecord(raw)) return raw;
  if (typeof raw.x === "string" && raw.k !== undefined) {
    context.warn("scripts inside the file are never run; their properties use the stored values");
  }
  const slot = typeof raw.sid === "string" ? context.slots[raw.sid] : undefined;
  if (slot !== undefined) return isRecord(slot) && "k" in slot ? slot.k : slot;
  return raw.k;
}

const isKeyed = (content: unknown): content is Json[] =>
  Array.isArray(content) && isRecord(content[0]) && typeof content[0].t === "number";

function readKeys<T>(content: Json[], read: (value: unknown) => T): Key<T>[] {
  const sorted = content.filter((raw) => isRecord(raw) && typeof raw.t === "number").sort((a, b) => num(a.t) - num(b.t));
  const keys: Key<T>[] = [];
  let carried: unknown;
  for (const [i, raw] of sorted.entries()) {
    const start = raw.s ?? carried;
    const end = raw.e ?? sorted[i + 1]?.s ?? start;
    carried = end;
    keys.push({ at: num(raw.t), start: read(start), end: read(end), hold: raw.h === 1, eases: readEases(raw), raw });
  }
  return keys;
}

type Blend<T> = (key: Key<T>, progress: (component: number) => number) => T;

function follow<T>(keys: Key<T>[], blend: Blend<T>): Track<T> {
  return (frame) => {
    let low = 0;
    let high = keys.length - 1;
    if (frame <= keys[0]!.at) return keys[0]!.start;
    if (frame >= keys[high]!.at) return keys[high]!.start;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (keys[middle]!.at <= frame) low = middle;
      else high = middle;
    }
    const key = keys[low]!;
    if (key.hold) return key.start;
    const t = (frame - key.at) / (keys[high]!.at - key.at);
    return blend(key, (component) => (key.eases[component] ?? key.eases[0]!)(t));
  };
}

const mixAll: Blend<number[]> = (key, progress) =>
  key.start.map((from, i) => from + ((key.end[i] ?? from) - from) * progress(i));

/** Numbers of any count. Missing components take the fallback. */
export function compileNumbers(raw: unknown, fallback: readonly number[], context: ClipContext): Track<number[]> {
  const content = contentOf(raw, context);
  const fill = (value: unknown): number[] => {
    const given = value === undefined || value === null ? [] : numbers(value);
    return given.length >= fallback.length ? given : [...given, ...fallback.slice(given.length)];
  };
  if (!isKeyed(content)) {
    const fixed = fill(content);
    return () => fixed;
  }
  return follow(readKeys(content, fill), mixAll);
}

export function compileNumber(raw: unknown, fallback: number, context: ClipContext): Track<number> {
  const track = compileNumbers(raw, [fallback], context);
  return (frame) => track(frame)[0]!;
}

/** Red, green and blue from 0 to 1. */
export function compileColor(raw: unknown, context: ClipContext): Track<number[]> {
  const track = compileNumbers(raw, [0, 0, 0], context);
  if (!context.byteColors) return track;
  return (frame) => track(frame).map((channel) => channel / 255);
}

export interface PositionTrack {
  at: Track<IuiPoint>;
  /** Direction of travel in degrees, holding the last one while standing still. */
  angle: Track<number>;
}

export function compilePosition(raw: unknown, context: ClipContext): PositionTrack {
  let at: Track<IuiPoint>;
  let times: number[] = [];
  if (isRecord(raw) && (raw.s === true || (raw.x !== undefined && isRecord(raw.x)))) {
    const [x, y] = [compileNumber(raw.x, 0, context), compileNumber(raw.y, 0, context)];
    at = (frame) => ({ x: x(frame), y: y(frame) });
    for (const part of [raw.x, raw.y]) times.push(...list(record(part).k).map((key) => num(record(key).t, NaN)));
  } else {
    const content = contentOf(raw, context);
    if (isKeyed(content)) {
      const keys = readKeys(content, (value) => {
        const [x = 0, y = 0] = value === undefined ? [] : numbers(value);
        return [x, y];
      });
      times = keys.map((key) => key.at);
      const routes = new Map(keys.map((key) => [key, curvedRoute(key)]));
      const track = follow(keys, (key, progress) => routes.get(key)?.(progress(0)) ?? mixAll(key, progress));
      at = (frame) => {
        const [x, y] = track(frame);
        return { x: x!, y: y! };
      };
    } else {
      const [x = 0, y = 0] = content === undefined || content === null ? [] : numbers(content);
      at = () => ({ x, y });
    }
  }
  times = [...new Set(times.filter((time) => Number.isFinite(time)))].sort((a, b) => a - b);
  const heading = (from: number, to: number): number | null => {
    const [a, b] = [at(from), at(to)];
    return Math.hypot(b.x - a.x, b.y - a.y) < 1e-6 ? null : (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  };
  const angle = (frame: number): number => {
    if (times.length < 2) return 0;
    const now = iuiClamp(frame, times[0]!, times[times.length - 1]!);
    const moving = heading(Math.max(times[0]!, now - 0.01), now + 0.01);
    if (moving !== null) return moving;
    // Standing still: look at how the last move ended, or else how the next one begins.
    for (const time of times.filter((time) => time <= now).reverse()) {
      const before = heading(time - 0.01, time);
      if (before !== null) return before;
    }
    for (const time of times) {
      const after = heading(time, time + 0.01);
      if (after !== null) return after;
    }
    return 0;
  };
  return { at, angle };
}

/** Moves along a curve at even speed, when the key bends its route. */
function curvedRoute(key: Key<number[]>): ((progress: number) => number[]) | null {
  const [out, into] = [numbers(key.raw.to ?? 0), numbers(key.raw.ti ?? 0)];
  if ([out[0], out[1], into[0], into[1]].every((n) => Math.abs(n ?? 0) < 1e-9)) return null;
  const [x0, y0] = key.start as [number, number];
  const [x3, y3] = key.end as [number, number];
  const p1 = { x: x0 + (out[0] ?? 0), y: y0 + (out[1] ?? 0) };
  const p2 = { x: x3 + (into[0] ?? 0), y: y3 + (into[1] ?? 0) };
  const path = new IuiPath([{ closed: false, curves: [{ p0: { x: x0, y: y0 }, p1, p2, p3: { x: x3, y: y3 } }] }]);
  const { length } = path;
  if (length === 0) return null;
  return (progress) => {
    const spot = path.at(progress);
    // Easing may overshoot, which continues straight on past the end.
    const beyond = (progress - iuiClamp(progress, 0, 1)) * length;
    const turn = (spot.angle * Math.PI) / 180;
    return [spot.x + Math.cos(turn) * beyond, spot.y + Math.sin(turn) * beyond];
  };
}

interface Outline {
  closed: boolean;
  /** Six numbers per vertex: point, incoming handle, outgoing handle. */
  data: number[];
}

function readOutline(value: unknown, closedFallback: boolean): Outline {
  const raw = record(Array.isArray(value) ? value[0] : value);
  const [into, out] = [list(raw.i), list(raw.o)];
  const pair = (item: unknown) => {
    const [x, y] = list(item);
    return [num(x), num(y)];
  };
  return {
    closed: typeof raw.c === "boolean" ? raw.c : closedFallback,
    data: list(raw.v).flatMap((vertex, i) => [...pair(vertex), ...pair(into[i]), ...pair(out[i])]),
  };
}

function toPath({ data, closed }: Outline): IuiPath {
  const count = data.length / 6;
  if (count < 2) return new IuiPath();
  const builder = new IuiPathBuilder().moveTo(data[0]!, data[1]!);
  for (let i = 1; i < count + (closed ? 1 : 0); i++) {
    const [a, b] = [(i - 1) * 6, (i % count) * 6];
    const [ax, ay, bx, by] = [data[a]!, data[a + 1]!, data[b]!, data[b + 1]!];
    const [ox, oy, ix, iy] = [data[a + 4]!, data[a + 5]!, data[b + 2]!, data[b + 3]!];
    if (ox === 0 && oy === 0 && ix === 0 && iy === 0) builder.lineTo(bx, by);
    else builder.bezierCurveTo(ax + ox, ay + oy, bx + ix, by + iy, bx, by);
  }
  if (closed) builder.closePath();
  return builder.build();
}

export function compileOutline(raw: unknown, closedFallback: boolean, context: ClipContext): Track<IuiPath> {
  const content = contentOf(raw, context);
  const read = (value: unknown) => readOutline(value, closedFallback);
  if (!isKeyed(content)) {
    const fixed = toPath(read(content));
    return () => fixed;
  }
  const track = follow(readKeys(content, read), (key, progress) => {
    const t = progress(0);
    // Broken files change the vertex count midway; the shared part still moves.
    const size = Math.min(key.start.data.length, key.end.data.length);
    return {
      closed: key.start.closed,
      data: key.start.data.slice(0, size).map((from, i) => from + (key.end.data[i]! - from) * t),
    };
  });
  let last: { outline: Outline; path: IuiPath } | null = null;
  return (frame) => {
    const outline = track(frame);
    if (last?.outline !== outline) last = { outline, path: toPath(outline) };
    return last.path;
  };
}
