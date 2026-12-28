import { iuiClamp, iuiLerp } from "../core/math.ts";
import { type IuiMatrix, iuiMatrixMultiply } from "../core/matrix.ts";
import { IuiRandom } from "../core/random.ts";
import { type IuiSurface, iuiWithGroup } from "../scene2d/surface.ts";
import { type IuiEase, iuiBezierEase } from "../timeline/easing.ts";
import { toCssColor } from "./clip-shapes.ts";
import { type ClipContext, type Json, type Track, compileColor, compileNumber, compileNumbers, num, record } from "./clip-values.ts";
import type { IuiPath } from "./path.ts";

/** One letter, or one word of a script whose letters hang together. */
export interface ClipLetter {
  x: number;
  y: number;
  width: number;
  isSpace: boolean;
  line: number;
  word: number;
  /** Paints it with its left end at zero on the line. */
  paint(surface: IuiSurface, fill: string | null, stroke: { paint: string; width: number } | null): void;
}

export interface ClipTextLook {
  size: number;
  /** Where lines hang: 0 at their beginning, 1 at their end. */
  share: number;
  fill: readonly number[] | null;
  stroke: { color: readonly number[]; width: number } | null;
}

interface Change {
  turn: number;
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  scaleX: number;
  scaleY: number;
  lean: number;
  leanAxis: number;
  opacity: number;
  fill: readonly number[] | null;
  stroke: readonly number[] | null;
  strokeWidth: number;
  spacing: number;
}

type Counts = { chars: number; solid: number; words: number; lines: number };
type Places = Counts;
type Animator = (frame: number, place: Places, counts: Counts) => (change: Change) => void;

const SHAPES: Record<number, (t: number) => number> = {
  2: (t) => t,
  3: (t) => 1 - t,
  4: (t) => (t < 0.5 ? 2 * t : 2 - 2 * t),
  5: (t) => Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2)),
  6: (t) => (1 - Math.cos(2 * Math.PI * t)) / 2,
};

/** How strongly an animator takes hold of a letter, from -1 to 1. */
function compileReach(raw: Json, seed: number, context: ClipContext): (frame: number, place: Places, counts: Counts) => number {
  const inPercent = num(raw.r, 1) === 1;
  const [from, to, by, amount] = [compileNumber(raw.s, 0, context), raw.e === undefined ? null : compileNumber(raw.e, 100, context), compileNumber(raw.o, 0, context), compileNumber(raw.a, 100, context)];
  const [low, high] = [compileNumber(raw.ne, 0, context), compileNumber(raw.xe, 0, context)];
  const basis = (["chars", "chars", "solid", "words", "lines"] as const)[num(raw.b, 1)] ?? "chars";
  const kind = num(raw.sh, 1);
  const orders = new Map<number, number[]>();
  const ease = (frame: number): IuiEase => {
    const [ne, xe] = [iuiClamp(low(frame) / 100, -1, 1), iuiClamp(high(frame) / 100, -1, 1)];
    return iuiBezierEase(Math.max(0, ne), Math.max(0, -ne), 1 - Math.max(0, xe), 1 - Math.max(0, -xe));
  };
  return (frame, place, counts) => {
    const total = counts[basis];
    let index = place[basis];
    if (num(raw.rn) === 1) {
      // Mixed up, but the same way every time.
      let order = orders.get(total);
      if (!order) orders.set(total, (order = new IuiRandom(`letters:${seed}:${total}`).shuffle(Array.from({ length: total }, (_, i) => i))));
      index = order[index] ?? index;
    }
    const unit = inPercent ? total / 100 : 1;
    const shift = by(frame) * unit;
    const ends = [from(frame) * unit + shift, (to ? to(frame) * unit : total) + shift];
    const [start, end] = [Math.min(...ends), Math.max(...ends)];
    const shape = SHAPES[kind];
    let strength: number;
    if (!shape) strength = iuiClamp(Math.min(end, index + 1) - Math.max(start, index), 0, 1);
    else {
      const t = end - start < 1e-9 ? Number(index >= end) : iuiClamp((index + 0.5 - start) / (end - start), 0, 1);
      strength = ease(frame)(shape(t));
    }
    return strength * iuiClamp(amount(frame) / 100, -1, 1);
  };
}

function compileAnimator(raw: Json, seed: number, context: ClipContext): Animator {
  const [reach, look] = [compileReach(record(raw.s), seed, context), record(raw.a)];
  if (record(raw.s).t === 1) context.warn("text that is moved by a script stands still");
  if (["rx", "ry", "fh", "fs", "fb", "sb", "bl"].some((name) => look[name] !== undefined)) context.warn("some letter-by-letter changes, such as turning in depth, are not shown");
  const one = (name: string) => (look[name] === undefined ? null : compileNumber(look[name], 0, context));
  const many = (name: string, fallback: readonly number[]) => (look[name] === undefined ? null : compileNumbers(look[name], fallback, context));
  const [move, anchor, scale] = [many("p", [0, 0]), many("a", [0, 0]), many("s", [100, 100])];
  const [turn, lean, axis, opacity, width, spacing] = [one("r"), one("sk"), one("sa"), one("o"), one("sw"), one("t")];
  const [fill, stroke] = [look.fc, look.sc].map((value) => (value === undefined ? null : compileColor(value, context))) as [Track<number[]> | null, Track<number[]> | null];
  const tint = (now: readonly number[] | null, track: Track<number[]> | null, frame: number, m: number) => (now && track ? now.map((channel, i) => iuiLerp(channel, track(frame)[i] ?? channel, m)) : now);
  return (frame, place, counts) => {
    const m = reach(frame, place, counts);
    return (change) => {
      if (m === 0) return;
      const [x = 0, y = 0] = move?.(frame) ?? [];
      const [ax = 0, ay = 0] = anchor?.(frame) ?? [];
      const [sx = 100, sy = 100] = scale?.(frame) ?? [];
      change.x += x * m;
      change.y += y * m;
      change.anchorX += ax * m;
      change.anchorY += ay * m;
      change.scaleX *= 1 + (sx / 100 - 1) * m;
      change.scaleY *= 1 + (sy / 100 - 1) * m;
      change.turn += (turn?.(frame) ?? 0) * m;
      change.lean += (lean?.(frame) ?? 0) * m;
      change.leanAxis += (axis?.(frame) ?? 0) * m;
      if (opacity) change.opacity += (opacity(frame) / 100 - change.opacity) * m;
      change.strokeWidth += (width?.(frame) ?? 0) * m;
      change.spacing += (spacing?.(frame) ?? 0) * m;
      change.fill = tint(change.fill, fill, frame, m);
      change.stroke = tint(change.stroke, stroke, frame, m);
    };
  };
}

export interface ClipTextRoute {
  path: Track<IuiPath>;
  first: Track<number>;
  last: Track<number>;
  reversed: Track<number>;
  upright: Track<number>;
  stretched: Track<number>;
}

const rotation = (degrees: number): IuiMatrix => {
  const angle = (degrees * Math.PI) / 180;
  return [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
};

/** Paints text letter by letter: along a line, with every letter on its own way, or both. */
export function compileLetters(
  raw: Json,
  route: ClipTextRoute | null,
  context: ClipContext,
): (surface: IuiSurface, frame: number, letters: readonly ClipLetter[], look: ClipTextLook) => void {
  const animators = (Array.isArray(raw.a) ? raw.a : []).map((entry, i) => compileAnimator(record(entry), i, context));
  const grouping = num(record(raw.m).g, 1);
  const alignment = compileNumbers(record(raw.m).a, [0, 0], context);
  return (surface, frame, letters, look) => {
    const { size, share } = look;
    const counts: Counts = { chars: letters.length, solid: letters.filter(({ isSpace }) => !isSpace).length, words: 0, lines: 0 };
    for (const { word, line } of letters) {
      counts.words = Math.max(counts.words, word + 1);
      counts.lines = Math.max(counts.lines, line + 1);
    }
    let solid = 0;
    const changes = letters.map((letter, i) => {
      const place = { chars: i, solid: letter.isSpace ? solid : solid++, words: letter.word, lines: letter.line };
      const change: Change = { x: 0, y: 0, anchorX: 0, anchorY: 0, scaleX: 1, scaleY: 1, turn: 0, lean: 0, leanAxis: 0, opacity: 1, fill: look.fill, stroke: look.stroke?.color ?? null, strokeWidth: look.stroke?.width ?? 0, spacing: 0 };
      for (const animator of animators) animator(frame, place, counts)(change);
      return change;
    });
    // Room between letters pushes on the rest of the line, which then hangs from its place anew.
    const pushed = new Map<number, number>();
    const shifts = letters.map(({ line }, i) => {
      const before = pushed.get(line) ?? 0;
      pushed.set(line, before + (changes[i]!.spacing * size) / 1000);
      return before;
    });
    const places = letters.map((letter, i) => ({ x: letter.x + shifts[i]! - pushed.get(letter.line)! * share, y: letter.y }));
    const groupOf = (i: number) => (grouping === 2 ? `w${letters[i]!.word}` : grouping === 3 ? `l${letters[i]!.line}` : grouping === 4 ? "all" : `c${i}`);
    const spans = new Map<string, { from: number; to: number }>();
    letters.forEach((letter, i) => {
      if (letter.isSpace && grouping !== 1) return;
      const span = spans.get(groupOf(i));
      const [from, to] = [places[i]!.x, places[i]!.x + letter.width];
      spans.set(groupOf(i), span ? { from: Math.min(span.from, from), to: Math.max(span.to, to) } : { from, to });
    });
    const [alignX = 0, alignY = 0] = alignment(frame);
    const line = route && layRoute(route, frame, letters, places, share);

    letters.forEach((letter, i) => {
      if (letter.isSpace) return;
      const change = changes[i]!;
      const opacity = iuiClamp(change.opacity, 0, 1);
      if (opacity === 0) return;
      const { x, y } = places[i]!;
      let base: IuiMatrix;
      let from: number;
      if (line) {
        const spot = line(x + letter.width / 2);
        if (!spot) return;
        base = iuiMatrixMultiply(spot, [1, 0, 0, 1, 0, y]);
        from = -letter.width / 2;
      } else {
        const span = spans.get(groupOf(i))!;
        const middle = (span.from + span.to) / 2 + (alignX / 200) * (span.to - span.from);
        base = [1, 0, 0, 1, middle, y];
        from = x - middle;
      }
      const drop = (alignY / 100) * 0.714 * size;
      let matrix = iuiMatrixMultiply(base, [1, 0, 0, 1, change.x, change.y + drop]);
      matrix = iuiMatrixMultiply(matrix, rotation(change.turn));
      if (change.lean !== 0) {
        for (const step of [rotation(-change.leanAxis), [1, 0, -Math.tan((change.lean * Math.PI) / 180), 1, 0, 0] as const, rotation(change.leanAxis)]) matrix = iuiMatrixMultiply(matrix, step);
      }
      matrix = iuiMatrixMultiply(matrix, [change.scaleX, 0, 0, change.scaleY, 0, 0]);
      matrix = iuiMatrixMultiply(matrix, [1, 0, 0, 1, from - change.anchorX, -drop - change.anchorY]);
      const stroke = change.stroke && change.strokeWidth > 0 ? { paint: toCssColor(change.stroke, 1), width: change.strokeWidth } : null;
      const fill = change.fill && toCssColor(change.fill, 1);
      iuiWithGroup(surface, { matrix, opacity, isolate: fill !== null && stroke !== null }, () => letter.paint(surface, fill, stroke));
    });
  };
}

/** Gives the placement on a line for every distance along the text. */
function layRoute(route: ClipTextRoute, frame: number, letters: readonly ClipLetter[], places: readonly { x: number }[], share: number): ((along: number) => IuiMatrix | null) | null {
  const drawn = route.path(frame);
  const path = route.reversed(frame) === 1 ? drawn.reverse() : drawn;
  const { length } = path;
  if (!(length > 0)) return null;
  const isClosed = path.subpaths[0]!.closed;
  const upright = route.upright(frame) === 0;
  const [begin, end] = [route.first(frame), length + route.last(frame)];
  const left = Math.min(...places.map(({ x }) => x));
  const right = Math.max(...places.map(({ x }, i) => x + letters[i]!.width));
  const isStretched = route.stretched(frame) === 1 && right > left;
  return (at) => {
    const along = isStretched ? begin + ((at - left) / (right - left)) * (end - begin) : at + iuiLerp(begin, end, share);
    const progress = isClosed ? ((along % length) + length) % length : iuiClamp(along, 0, length);
    const { x, y, angle } = path.at(progress / length);
    const beyond = isClosed ? 0 : along - progress;
    const turn = (angle * Math.PI) / 180;
    const spot: IuiMatrix = [1, 0, 0, 1, x + Math.cos(turn) * beyond, y + Math.sin(turn) * beyond];
    return upright ? spot : iuiMatrixMultiply(spot, rotation(angle));
  };
}
