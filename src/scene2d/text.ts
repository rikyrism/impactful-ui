import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { type IuiContext2D, iuiCreateContext } from "./canvas.ts";
import { type IuiImpact, iuiDefineProps } from "../core/props.ts";
import { IuiNode, type IuiNodeOptions } from "./node.ts";
import { type IuiFont, type IuiPaint, type IuiSurface, iuiCssFont } from "./surface.ts";

export type IuiTextMeasure = (text: string, font: IuiFont) => number;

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
}

export interface IuiTextLayoutOptions {
  /** Width at which lines break. Left out, only line feeds break. */
  maxWidth?: number;
  letterSpacing?: number;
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
  const { maxWidth = Infinity, letterSpacing = 0, measure = iuiMeasureText } = options;
  const size = (part: string) => {
    const bare = measure(part, font);
    return letterSpacing === 0 ? bare : bare + letterSpacing * Math.max(0, iuiGraphemes(part).length - 1);
  };
  const lines: IuiTextLine[] = [];
  const push = (line: string) => {
    const trimmed = Number.isFinite(maxWidth) ? dropEnd(line) : line;
    lines.push({ text: trimmed, width: size(trimmed) });
  };
  for (const paragraph of text.split(/\r\n|\r|\n/)) {
    if (!Number.isFinite(maxWidth)) {
      push(paragraph);
      continue;
    }
    let line = "";
    for (const word of paragraph.match(/[^\S\u00a0\u2007\u202f\ufeff]*[\S\u00a0\u2007\u202f\ufeff]+|[^\S\u00a0\u2007\u202f\ufeff]+$/g) ?? []) {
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
    push(line);
  }
  return lines;
}

export interface IuiTextOptions extends IuiNodeOptions {
  text?: string;
  font?: string;
  size?: number;
  weight?: number;
  italic?: boolean;
  fill?: IuiPaint;
  align?: "left" | "center" | "right";
  /** Which part of the block sits on the node's position. */
  baseline?: "top" | "middle" | "alphabetic" | "bottom";
  lineHeight?: number;
  letterSpacing?: number;
  maxWidth?: number | null;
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
  declare measure: IuiTextMeasure;
  #lines: IuiTextLine[] | null = null;

  constructor(options: IuiTextOptions = {}) {
    super();
    this.assign(options);
  }

  get lines(): readonly IuiTextLine[] {
    const { maxWidth, letterSpacing, measure } = this;
    return (this.#lines ??= iuiLayoutText(String(this.text), this.#font, {
      letterSpacing,
      measure,
      ...(maxWidth === null ? {} : { maxWidth }),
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
    const width = this.lines.reduce((widest, line) => Math.max(widest, line.width), 0);
    const x = this.align === "left" ? 0 : this.align === "center" ? -width / 2 : -width;
    const height = (this.lines.length - 1) * this.size * this.lineHeight + this.size;
    return { x, y: this.#firstBaseline - ASCENT * this.size, width, height };
  }

  hits({ x, y }: IuiPoint): boolean {
    const box = this.localBounds();
    return box !== null && x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height;
  }

  protected paint(surface: IuiSurface): void {
    const step = this.size * this.lineHeight;
    this.lines.forEach(({ text, width }, i) => {
      const x = this.align === "left" ? 0 : this.align === "center" ? -width / 2 : -width;
      const run = { text, x, y: this.#firstBaseline + i * step, width, font: this.#font, paint: this.fill };
      surface.text(this.letterSpacing === 0 ? run : { ...run, letterSpacing: this.letterSpacing });
    });
  }

  get #font(): IuiFont {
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
  measure: iuiMeasureText,
});
iuiDefineProps(IuiText, "paint", { fill: "#000" });
