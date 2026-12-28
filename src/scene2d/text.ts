import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { type IuiContext2D, iuiCreateContext } from "./canvas.ts";
import { type IuiImpact, iuiDefineProps } from "../core/props.ts";
import { IuiNode, type IuiNodeOptions } from "./node.ts";
import { type IuiFont, type IuiPaint, type IuiSurface, iuiCssFont } from "./surface.ts";

export type IuiTextMeasure = (text: string, font: IuiFont) => number;

/** Letters of these scripts join or stack, so cutting between them would break the words. */
export const IUI_JOINED_LETTERS = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Thai}\p{Script=Lao}\p{Script=Javanese}\p{Script=Balinese}]/u;

/** Splits text into what a reader sees as single characters. */
export function iuiGraphemes(text: string): string[] {
  if (typeof Intl === "object" && "Segmenter" in Intl) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

let context: IuiContext2D | null | undefined;

/** Measures with a canvas. Without one, falls back to average letter widths, which is only good for rough layout. */
export const iuiMeasureText: IuiTextMeasure = (text, font) => {
  context ??= iuiCreateContext(1, 1);
  if (context) {
    context.font = iuiCssFont(font);
    return context.measureText(text).width;
  }
  let width = 0;
  for (const letter of iuiGraphemes(text)) {
    const code = letter.codePointAt(0)!;
    width += code >= 0x1100 ? 1 : /[ilj.,:;'|! ]/.test(letter) ? 0.28 : /[mwMW@]/.test(letter) ? 0.86 : /[A-Z]/.test(letter) ? 0.67 : 0.55;
  }
  return width * font.size;
};

export interface IuiTextLine {
  text: string;
  width: number;
  /** Whether a paragraph ends here, so the line is not stretched when text is justified. */
  ends: boolean;
}

export interface IuiTextLayoutOptions {
  /** Width at which lines break. Left out, only line feeds break. */
  maxWidth?: number;
  letterSpacing?: number;
  /** Most lines to show. What is left over is cut off. */
  maxLines?: number;
  /** Sign for text that was cut off. */
  ellipsis?: string;
  measure?: IuiTextMeasure;
}

/** Spaces at which a line may break. The others are there to prevent just that. */
const BREAKS = /[^\S\u00a0\u2007\u202f\ufeff]/;

function dropEnd(line: string): string {
  let end = line.length;
  while (end > 0 && BREAKS.test(line[end - 1]!)) end--;
  return line.slice(0, end);
}

function dropStart(line: string): string {
  let start = 0;
  while (start < line.length && BREAKS.test(line[start]!)) start++;
  return line.slice(start);
}

/** Breaks text into lines. Words longer than a line are split between characters. */
export function iuiLayoutText(text: string, font: IuiFont, options: IuiTextLayoutOptions = {}): IuiTextLine[] {
  const { maxWidth = Infinity, letterSpacing = 0, measure = iuiMeasureText, maxLines = Infinity, ellipsis = "…" } = options;
  const size = (part: string) => {
    const bare = measure(part, font);
    return letterSpacing === 0 ? bare : bare + letterSpacing * Math.max(0, iuiGraphemes(part).length - 1);
  };
  const lines: IuiTextLine[] = [];
  const push = (line: string, ends = false) => {
    const trimmed = Number.isFinite(maxWidth) ? dropEnd(line) : line;
    lines.push({ text: trimmed, width: size(trimmed), ends });
  };
  for (const paragraph of text.split(/\r\n|\r|\n/)) {
    // One line too many is enough to know that something is cut off.
    if (lines.length > maxLines) break;
    if (!Number.isFinite(maxWidth)) {
      push(paragraph, true);
      continue;
    }
    let line = "";
    for (const word of paragraph.match(/[^\S\u00a0\u2007\u202f\ufeff]*[\S\u00a0\u2007\u202f\ufeff]+|[^\S\u00a0\u2007\u202f\ufeff]+$/g) ?? []) {
      if (lines.length > maxLines) break;
      if (size(dropEnd(line + word)) <= maxWidth) {
        line += word;
        continue;
      }
      if (line !== "") push(line);
      line = dropStart(word);
      if (line.length < 256 && size(line) <= maxWidth) continue;
      const letters = iuiGraphemes(line);
      let from = 0;
      const fits = (count: number) => size(letters.slice(from, from + count).join("")) <= maxWidth;
      for (;;) {
        // Doubling first and halving afterwards never measures much more than one line.
        let [low, high] = [1, 2];
        while (high <= letters.length - from && fits(high)) [low, high] = [high, high * 2];
        high = Math.min(high, letters.length - from + 1);
        while (high - low > 1) {
          const middle = (low + high) >> 1;
          if (fits(middle)) low = middle;
          else high = middle;
        }
        if (from + low >= letters.length) break;
        push(letters.slice(from, from + low).join(""));
        from += low;
      }
      line = letters.slice(from).join("");
    }
    push(line, true);
  }
  const limit = Math.max(1, Math.floor(maxLines));
  if (lines.length <= limit) return lines;
  const [last, next] = [lines[limit - 1]!, lines[limit]!];
  // As much of the following word as fits is shown as well.
  const letters = iuiGraphemes(last.ends ? last.text : `${last.text} ${next.text}`);
  const cut = (count: number) => dropEnd(letters.slice(0, count).join("")) + ellipsis;
  let [low, high] = [0, letters.length + 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (size(cut(middle)) <= maxWidth) low = middle;
    else high = middle;
  }
  return [...lines.slice(0, limit - 1), { text: cut(low), width: size(cut(low)), ends: true }];
}

export interface IuiTextOptions extends IuiNodeOptions {
  text?: string;
  font?: string;
  size?: number;
  weight?: number;
  italic?: boolean;
  fill?: IuiPaint;
  /** `justify` stretches every line but the last of a paragraph to `maxWidth`. */
  align?: "left" | "center" | "right" | "justify";
  /** Which part of the block sits on the node's position. */
  baseline?: "top" | "middle" | "alphabetic" | "bottom";
  lineHeight?: number;
  letterSpacing?: number;
  maxWidth?: number | null;
  /** Most lines to show. What does not fit ends in `ellipsis`. */
  maxLines?: number | null;
  ellipsis?: string;
  measure?: IuiTextMeasure;
}

const ASCENT = 0.8;
const DESCENT = 0.2;

export class IuiText extends IuiNode {
  declare text: string;
  /** CSS font family list. */
  declare font: string;
  declare size: number;
  declare weight: number;
  declare italic: boolean;
  declare fill: IuiPaint;
  declare align: NonNullable<IuiTextOptions["align"]>;
  declare baseline: NonNullable<IuiTextOptions["baseline"]>;
  /** Multiple of the font size. */
  declare lineHeight: number;
  declare letterSpacing: number;
  declare maxWidth: number | null;
  declare maxLines: number | null;
  declare ellipsis: string;
  declare measure: IuiTextMeasure;
  #lines: IuiTextLine[] | null = null;

  constructor(options: IuiTextOptions = {}) {
    super();
    this.assign(options);
  }

  get lines(): readonly IuiTextLine[] {
    const { maxWidth, maxLines, ellipsis, letterSpacing, measure } = this;
    return (this.#lines ??= iuiLayoutText(String(this.text), this.textFont, {
      letterSpacing,
      measure,
      ellipsis,
      ...(maxWidth === null ? {} : { maxWidth }),
      ...(maxLines === null ? {} : { maxLines }),
    }));
  }

  get layers(): number {
    return this.text === "" ? 0 : 1;
  }

  /** Call after a web font finished loading. */
  override changed(impact: IuiImpact = "shape"): void {
    if (impact === "shape") this.#lines = null;
    super.changed(impact);
  }

  localBounds(): IuiBox | null {
    if (String(this.text) === "") return null;
    const width = this.lines.reduce((widest, line) => Math.max(widest, this.#stretches(line) ? this.maxWidth! : line.width), 0);
    const x = this.#startOf(width);
    const height = (this.lines.length - 1) * this.size * this.lineHeight + this.size;
    return { x, y: this.#firstBaseline - ASCENT * this.size, width, height };
  }

  hits({ x, y }: IuiPoint): boolean {
    const box = this.localBounds();
    return box !== null && x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height;
  }

  protected paint(surface: IuiSurface): void {
    const step = this.size * this.lineHeight;
    const { letterSpacing } = this;
    this.lines.forEach((line, i) => {
      const put = (text: string, x: number, width: number) => {
        const run = { text, x, y: this.#firstBaseline + i * step, width, font: this.textFont, paint: this.fill };
        surface.text(letterSpacing === 0 ? run : { ...run, letterSpacing });
      };
      if (!this.#stretches(line)) return put(line.text, this.#startOf(line.width), line.width);
      const words = line.text.split(BREAKS).filter((word) => word !== "");
      const widths = words.map((word) => this.measure(word, this.textFont) + letterSpacing * Math.max(0, iuiGraphemes(word).length - 1));
      const gap = (this.maxWidth! - widths.reduce((sum, width) => sum + width, 0)) / (words.length - 1);
      let x = 0;
      words.forEach((word, k) => {
        put(word, x, widths[k]!);
        x += widths[k]! + gap;
      });
    });
  }

  #startOf(width: number): number {
    return this.align === "center" ? -width / 2 : this.align === "right" ? -width : 0;
  }

  #stretches({ text, ends }: IuiTextLine): boolean {
    return this.align === "justify" && !ends && this.maxWidth !== null && BREAKS.test(text);
  }

  /** Font in the form that surfaces take. */
  get textFont(): IuiFont {
    return { family: this.font, size: this.size, weight: this.weight, italic: this.italic };
  }

  get #firstBaseline(): number {
    const rest = (this.lines.length - 1) * this.size * this.lineHeight;
    switch (this.baseline) {
      case "alphabetic":
        return 0;
      case "top":
        return ASCENT * this.size;
      case "bottom":
        return -DESCENT * this.size - rest;
      case "middle":
        // Centres the height of capital letters, which looks right for labels.
        return 0.36 * this.size - rest / 2;
    }
  }
}
iuiDefineProps(IuiText, "shape", {
  text: "",
  font: "system-ui, sans-serif",
  size: 16,
  weight: 400,
  italic: false,
  align: "left",
  baseline: "alphabetic",
  lineHeight: 1.3,
  letterSpacing: 0,
  maxWidth: null,
  maxLines: null,
  ellipsis: "…",
  measure: iuiMeasureText,
});
iuiDefineProps(IuiText, "paint", { fill: "#000" });
