import { type IuiColor, type IuiColorSpace, iuiFormatColor, iuiIsNamedColor, iuiMixColor, iuiTryParseColor } from "./color.ts";
import { iuiLerp, iuiRound } from "./math.ts";

export type IuiMixer<T> = (t: number) => T;

export interface IuiMixOptions {
  colorSpace?: IuiColorSpace;
}

type Part = { kind: "text"; text: string } | { kind: "number"; value: number; unit: string } | { kind: "color"; color: IuiColor };

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
const UNIT = /%|[a-z]+/iy;
const WORD = /[a-z_-][\w-]*/iy;
const HEX = /#[0-9a-f]{3,8}(?![\w-])/iy;

function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

function matchAt(pattern: RegExp, text: string, at: number): string | null {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? null;
}

/** Splits a CSS value into fixed text, numbers with units, and colours. */
export function iuiSplitValue(text: string): Part[] {
  const parts: Part[] = [];
  let plain = "";
  const flush = () => {
    if (plain) parts.push({ kind: "text", text: plain });
    plain = "";
  };
  let i = 0;
  while (i < text.length) {
    const hex = matchAt(HEX, text, i);
    const hexColor = hex ? iuiTryParseColor(hex) : null;
    if (hex && hexColor) {
      flush();
      parts.push({ kind: "color", color: hexColor });
      i += hex.length;
      continue;
    }
    // A sign directly after a number or a closing bracket is an operator, not part of the number.
    const signed = text[i] === "-" || text[i] === "+";
    const operator = signed && /[\w).%]/.test(text[i - 1] ?? "");
    const number = operator ? null : matchAt(NUMBER, text, i);
    if (number) {
      flush();
      const unit = matchAt(UNIT, text, i + number.length) ?? "";
      parts.push({ kind: "number", value: Number(number), unit });
      i += number.length + unit.length;
      continue;
    }
    const word = matchAt(WORD, text, i);
    if (word) {
      if (text[i + word.length] === "(") {
        const end = closingParen(text, i + word.length);
        const call = end < 0 ? null : text.slice(i, end + 1);
        const color = call ? iuiTryParseColor(call) : null;
        if (call && color) {
          flush();
          parts.push({ kind: "color", color });
          i += call.length;
          continue;
        }
        if (call && /^(?:url|var)$/i.test(word)) {
          plain += call;
          i += call.length;
          continue;
        }
      } else if (iuiIsNamedColor(word)) {
        flush();
        parts.push({ kind: "color", color: iuiTryParseColor(word)! });
        i += word.length;
        continue;
      }
      plain += word;
      i += word.length;
      continue;
    }
    plain += text[i];
    i++;
  }
  flush();
  return parts;
}

/** Five decimals are invisible on screen and never print as an exponent. */
function print(value: number): string {
  return String(iuiRound(value, 5));
}

function mixParts(from: Part[], to: Part[], options: IuiMixOptions): IuiMixer<string> | null {
  const fromLive = from.filter((part) => part.kind !== "text");
  const toLive = to.filter((part) => part.kind !== "text");
  if (toLive.length === 0 || fromLive.length !== toLive.length) return null;
  const fromText = from.filter((part) => part.kind === "text").map((part) => part.text.trim());
  const toText = to.filter((part) => part.kind === "text").map((part) => part.text.trim());
  if (fromText.join("|") !== toText.join("|")) return null;

  const steps: IuiMixer<string>[] = [];
  let live = 0;
  for (const part of to) {
    if (part.kind === "text") {
      steps.push(() => part.text);
      continue;
    }
    const origin = fromLive[live++]!;
    if (part.kind === "color") {
      if (origin.kind !== "color") return null;
      steps.push((t) => iuiFormatColor(iuiMixColor(origin.color, part.color, t, options.colorSpace)));
      continue;
    }
    if (origin.kind !== "number") return null;
    const a = origin.value;
    const b = part.value;
    if (origin.unit === part.unit || a === 0 || b === 0) {
      const unit = b === 0 && part.unit === "" ? origin.unit : part.unit;
      const lossless = origin.unit === part.unit || a === 0 || part.unit === "";
      steps.push((t) => print(iuiLerp(a, b, t)) + (lossless ? unit : origin.unit));
      continue;
    }
    if (origin.unit === "" || part.unit === "") {
      const unit = origin.unit || part.unit;
      steps.push((t) => print(iuiLerp(a, b, t)) + unit);
      continue;
    }
    // Different units cannot be blended as numbers, so the browser resolves both sides.
    steps.push((t) => `calc(${print(a * (1 - t))}${origin.unit} + ${print(b * t)}${part.unit})`);
  }
  return (t) => steps.map((step) => step(t)).join("");
}

const LENGTH = /^(?:[+-]?(?:\d+\.?\d*|\.\d+)(?:%|[a-z]+)|(?:calc|min|max|clamp)\(.*\))$/is;

/** Two lengths of any form can always be blended by letting the browser do the sum. */
function mixLengths(from: string, to: string): IuiMixer<string> | null {
  if (!LENGTH.test(from.trim()) || !LENGTH.test(to.trim())) return null;
  return (t) => `calc(${from.trim()} * ${print(1 - t)} + ${to.trim()} * ${print(t)})`;
}

function mixText(from: string, to: string, options: IuiMixOptions): IuiMixer<string> {
  const blend = mixParts(iuiSplitValue(from), iuiSplitValue(to), options) ?? mixLengths(from, to);
  return (t) => (t === 0 ? from : t === 1 ? to : blend ? blend(t) : t < 0.5 ? from : to);
}

/** Whether two values can move smoothly, as opposed to switching halfway. */
export function iuiCanMix(from: unknown, to: unknown): boolean {
  if (typeof from === "number" && typeof to === "number") return true;
  if (typeof from === "object" && typeof to === "object") return from !== null && to !== null;
  if (!["string", "number"].includes(typeof from) || !["string", "number"].includes(typeof to)) return false;
  const a = String(from);
  const b = String(to);
  return (mixParts(iuiSplitValue(a), iuiSplitValue(b), {}) ?? mixLengths(a, b)) !== null;
}

/**
 * Builds a blend between two values of the same shape: numbers, CSS strings, colours,
 * arrays or plain objects. Progress 0 and 1 return the authored ends untouched, and
 * progress outside that range extrapolates so overshooting curves work.
 */
export function iuiMix<T>(from: T, to: T, options: IuiMixOptions = {}): IuiMixer<T> {
  if (typeof from === "number" && typeof to === "number") {
    return ((t: number) => iuiLerp(from, to, t)) as unknown as IuiMixer<T>;
  }
  const textual = (v: unknown) => typeof v === "string" || typeof v === "number";
  if (textual(from) && textual(to)) {
    const blend = mixText(String(from), String(to), options);
    return ((t: number) => (t === 0 ? from : t === 1 ? to : blend(t))) as unknown as IuiMixer<T>;
  }
  if (Array.isArray(from) && Array.isArray(to) && from.length === to.length) {
    const mixers = to.map((item, i) => iuiMix(from[i], item, options));
    return (t) => (t === 0 ? from : t === 1 ? to : (mixers.map((mix) => mix(t)) as T));
  }
  if (isPlain(from) && isPlain(to)) {
    const mixers = Object.keys(to)
      .filter((key) => Object.hasOwn(from, key))
      .map((key) => [key, iuiMix(from[key], to[key], options)] as const);
    return (t) => {
      if (t === 0) return from;
      if (t === 1) return to;
      const result: Record<string, unknown> = { ...from };
      for (const [key, mix] of mixers) result[key] = mix(t);
      return result as T;
    };
  }
  return (t) => (t < 0.5 ? from : to);
}

function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
