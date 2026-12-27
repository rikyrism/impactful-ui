import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { iuiClamp, iuiLerp } from "../core/math.ts";
import { type IuiImpact, iuiDefineProps } from "../core/props.ts";
import { IuiNode, type IuiNodeOptions } from "../scene2d/node.ts";
import { type IuiFont, type IuiSurface, iuiWithGroup } from "../scene2d/surface.ts";
import { type IuiTextMeasure, iuiMeasureText } from "../scene2d/text.ts";
import { iuiResolveEase } from "../timeline/easing.ts";

/** Words, numbers, runs of spaces, and every other sign on its own. */
export function iuiSplitTokens(text: string): string[] {
  // Invisible joiners belong to the word, and a flag or an emoji with its additions is one sign.
  return text.match(/\n|[^\S\n]+|\d+(?:[.,]\d+)*|[\p{L}\p{M}_\u200c\u200d]+|\p{RI}\p{RI}|\p{ExtPict}[\p{EMod}\ufe0f\u20e3]*(?:\u200d\p{ExtPict}[\p{EMod}\ufe0f]*)*|[^\s]/gu) ?? [];
}

export interface IuiTokenLink {
  text: string;
  /** Place in the old list, or `null` when new. */
  before: number | null;
  /** Place in the new list, or `null` when gone. */
  after: number | null;
}

const LARGEST_TABLE = 4_000_000;

/** Longest common run, as pairs of places. */
function longestRun(a: readonly string[], b: readonly string[]): [number, number][] {
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

/** For very long texts: takes the next equal token nearby, which is close to the best and needs no table. */
function nearestRun(a: readonly string[], b: readonly string[]): [number, number][] {
  const pairs: [number, number][] = [];
  let from = 0;
  for (let i = 0; i < a.length; i++) {
    const until = Math.min(b.length, from + 64);
    for (let j = from; j < until; j++) {
      if (a[i] !== b[j]) continue;
      pairs.push([i, j]);
      from = j + 1;
      break;
    }
  }
  return pairs;
}

/**
 * Matches two lists of tokens. The longest run in common order stays; with `moves`, equal
 * tokens left over are matched too, as when a term changes sides of an equation.
 */
export function iuiMatchTokens(before: readonly string[], after: readonly string[], moves = true): IuiTokenLink[] {
  // Equal starts and ends are set aside, which keeps long texts with small edits fast.
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const [a, b] = [before.slice(start, before.length - end), after.slice(start, after.length - end)];
  const partner = new Map<number, number>();
  for (let i = 0; i < start; i++) partner.set(i, i);
  for (let i = 1; i <= end; i++) partner.set(before.length - i, after.length - i);
  for (const [i, j] of a.length * b.length <= LARGEST_TABLE ? longestRun(a, b) : nearestRun(a, b)) partner.set(start + i, start + j);
  const taken = new Set(partner.values());
  if (moves) {
    const free = new Map<string, number[]>();
    after.forEach((text, j) => {
      if (taken.has(j)) return;
      const places = free.get(text);
      if (places) places.push(j);
      else free.set(text, [j]);
    });
    before.forEach((text, i) => {
      if (partner.has(i) || text.trim() === "") return;
      const j = free.get(text)?.shift();
      if (j === undefined) return;
      partner.set(i, j);
      taken.add(j);
    });
  }
  return [
    ...before.map((text, i) => ({ text, before: i, after: partner.get(i) ?? null })),
    ...after.flatMap((text, j) => (taken.has(j) ? [] : [{ text, before: null, after: j }])),
  ];
}

export interface IuiStepTextOptions extends IuiNodeOptions {
  /** Texts to go through. */
  steps?: readonly string[];
  /** Which text shows. Values in between show the change from one to the next. */
  step?: number;
  font?: string;
  size?: number;
  weight?: number;
  fill?: string;
  align?: "left" | "center" | "right";
  lineHeight?: number;
  /** Whether tokens may change their order. Turn it off for code. */
  moves?: boolean;
  measure?: IuiTextMeasure;
}

interface Layout {
  tokens: string[];
  spots: IuiPoint[];
  widths: number[];
  width: number;
  height: number;
}

/**
 * Text that turns into another text part by part: what stays slides into its new place,
 * what goes fades out and what is new fades in. Works for equations, code and labels.
 */
export class IuiStepText extends IuiNode {
  declare steps: readonly string[];
  declare step: number;
  declare font: string;
  declare size: number;
  declare weight: number;
  declare fill: string;
  declare align: "left" | "center" | "right";
  declare lineHeight: number;
  declare moves: boolean;
  declare measure: IuiTextMeasure;
  #layouts = new Map<number, Layout>();
  #links = new Map<number, IuiTokenLink[]>();

  constructor(options: IuiStepTextOptions = {}) {
    super();
    this.assign(options);
  }

  override changed(impact: IuiImpact = "shape"): void {
    if (impact === "shape") {
      this.#layouts.clear();
      this.#links.clear();
    }
    super.changed(impact);
  }

  get layers(): number {
    return this.steps.length > 0 ? 1 : 0;
  }

  localBounds(): IuiBox | null {
    if (this.steps.length === 0) return null;
    const [from, to, t] = this.#phase();
    const [a, b] = [this.#layout(from), this.#layout(to)];
    const width = iuiLerp(a.width, b.width, t);
    const height = iuiLerp(a.height, b.height, t);
    return { x: this.align === "left" ? 0 : this.align === "center" ? -width / 2 : -width, y: -0.8 * this.size, width, height };
  }

  hits({ x, y }: IuiPoint): boolean {
    const box = this.localBounds();
    return box !== null && x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height;
  }

  protected paint(surface: IuiSurface): void {
    if (this.steps.length === 0) return;
    const [from, to, t] = this.#phase();
    const [a, b] = [this.#layout(from), this.#layout(to)];
    const font = this.#font;
    const draw = (text: string, { x, y }: IuiPoint, width: number, opacity: number) => {
      if (text.trim() === "" || opacity <= 0) return;
      iuiWithGroup(surface, { opacity }, () => surface.text({ text, x, y, width, font, paint: this.fill }));
    };
    if (from === to) {
      a.tokens.forEach((text, i) => draw(text, a.spots[i]!, a.widths[i]!, 1));
      return;
    }
    let links = this.#links.get(from);
    if (!links) this.#links.set(from, (links = iuiMatchTokens(a.tokens, b.tokens, this.moves)));
    // Old parts leave first, the rest moves, and new parts arrive last.
    const [gone, moved, come] = [iuiClamp(t / 0.4, 0, 1), smooth(iuiClamp((t - 0.15) / 0.7, 0, 1)), iuiClamp((t - 0.6) / 0.4, 0, 1)];
    for (const { text, before, after } of links) {
      if (before !== null && after !== null) {
        const [p, q] = [a.spots[before]!, b.spots[after]!];
        draw(text, { x: iuiLerp(p.x, q.x, moved), y: iuiLerp(p.y, q.y, moved) }, a.widths[before]!, 1);
      } else if (before !== null) draw(text, a.spots[before]!, a.widths[before]!, 1 - gone);
      else draw(text, b.spots[after!]!, b.widths[after!]!, come);
    }
  }

  get #font(): IuiFont {
    return { family: this.font, size: this.size, weight: this.weight };
  }

  #phase(): [number, number, number] {
    const last = this.steps.length - 1;
    const at = iuiClamp(this.step, 0, last);
    const from = Math.floor(at);
    return at === from ? [from, from, 0] : [from, from + 1, at - from];
  }

  #layout(index: number): Layout {
    const known = this.#layouts.get(index);
    if (known) return known;
    const font = this.#font;
    const lines = this.steps[index]!.split("\n");
    const sizes = lines.map((line) => this.measure(line, font));
    const layout: Layout = { tokens: [], spots: [], widths: [], width: sizes.reduce((widest, size) => Math.max(widest, size), 0), height: ((lines.length - 1) * this.lineHeight + 1) * this.size };
    lines.forEach((line, row) => {
      const start = this.align === "left" ? 0 : this.align === "center" ? -sizes[row]! / 2 : -sizes[row]!;
      let before = "";
      for (const token of iuiSplitTokens(line)) {
        // Measuring what precedes keeps the spacing between letters that the font wants.
        layout.tokens.push(token);
        layout.spots.push({ x: start + this.measure(before + token, font) - this.measure(token, font), y: row * this.size * this.lineHeight });
        layout.widths.push(this.measure(token, font));
        before += token;
      }
    });
    this.#layouts.set(index, layout);
    return layout;
  }
}
const smooth = iuiResolveEase("cubic-in-out");
iuiDefineProps(IuiStepText, "shape", {
  steps: Object.freeze([]) as readonly string[],
  font: "system-ui, sans-serif",
  size: 24,
  weight: 400,
  align: "left",
  lineHeight: 1.4,
  moves: true,
  measure: iuiMeasureText,
});
iuiDefineProps(IuiStepText, "paint", { step: 0, fill: "#000" });
