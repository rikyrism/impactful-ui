import { type IuiColor, iuiFormatColor, iuiFromOklch, iuiParseColor, iuiToOklch } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import { IUI_SPRINGS } from "../physics/spring.ts";
import { iuiEaseToCss } from "../timeline/easing.ts";
import { iuiContrast, iuiReadableColor } from "./contrast.ts";

/** Spacing in px on a base of four. Steps widen, so that groups stay apart from their parts. */
export const IUI_SPACE = [0, 4, 8, 12, 16, 24, 32, 48, 64, 96] as const;

/** Time in ms by purpose. */
export const IUI_DURATIONS = {
  /** Press, hover and toggle feedback. */
  instant: 120,
  /** Icon swaps, tooltips and switches. */
  quick: 200,
  /** Menus, popovers and disclosures. */
  steady: 280,
  /** Dialogs, sheets and moves across the layout. */
  broad: 400,
  /** The one moment on a page that asks for attention. */
  focal: 700,
} as const;
export type IuiDurationName = keyof typeof IUI_DURATIONS;

/** Leaving takes less time than arriving, because attention has already moved on. */
export const iuiExitDuration = (enter: number): number => Math.round(enter * 0.65);

/** Order in which layers cover each other. */
export const IUI_LAYERS = { base: 0, sticky: 100, dropdown: 200, overlay: 300, dialog: 400, toast: 500, tooltip: 600 } as const;

export interface IuiTypeScaleOptions {
  /** Body size in px. */
  base?: number;
  /** Factor between steps. About 1.2 suits tools, 1.25 and more suits pages that persuade. */
  ratio?: number;
  /** Steps above and below the body size. */
  up?: number;
  down?: number;
}

export interface IuiTypeStep {
  name: string;
  /** Size in px. */
  size: number;
  lineHeight: number;
}

/** Text sizes with line heights that tighten as text grows. Never goes below 11 px. */
export function iuiTypeScale(options: IuiTypeScaleOptions = {}): IuiTypeStep[] {
  const { base = 16, ratio = 1.2, up = 5, down = 2 } = options;
  if (!(ratio > 1 && ratio <= 2) || !(base >= 8)) throw new IuiError("invalid-argument", "a type scale needs a base of 8 px or more and a ratio between 1 and 2");
  return Array.from({ length: up + down + 1 }, (_, i) => {
    const step = i - down;
    const size = Math.max(11, Math.round(base * ratio ** step * 2) / 2);
    const lineHeight = Math.round(Math.min(1.6, Math.max(1.1, 1.6 - 0.028 * Math.max(0, size - 14))) * 100) / 100;
    return { name: step === 0 ? "body" : step > 0 ? `up-${step}` : `down-${-step}`, size, lineHeight };
  });
}

/** Radius for a box inside a rounded box, so that both curves run in parallel. */
export const iuiInnerRadius = (outer: number, inset: number): number => Math.max(0, outer - inset);

export interface IuiPaletteRoles {
  page: string;
  surface: string;
  raised: string;
  ink: string;
  inkMuted: string;
  line: string;
  /** Border that has to be seen, such as that of an input. */
  lineStrong: string;
  accent: string;
  accentInk: string;
  accentTint: string;
  focus: string;
  positive: string;
  positiveTint: string;
  caution: string;
  cautionTint: string;
  negative: string;
  negativeTint: string;
}

export interface IuiThemeOptions {
  /** Brand colour. */
  accent?: string;
  scheme?: "light" | "dark";
  /** Trace of the brand colour in greys, 0 to about 0.02. */
  tint?: number;
}

/**
 * Colours by role, worked out from one brand colour. Text roles are adjusted until they
 * are readable on every surface they may stand on.
 */
export function iuiCreatePalette(options: IuiThemeOptions = {}): IuiPaletteRoles {
  const { accent = "#0f766e", scheme = "light", tint = 0.006 } = options;
  const brand = { ...iuiParseColor(accent), a: 1 };
  const [, , hue] = iuiToOklch(brand);
  const dark = scheme === "dark";
  // Rounded to what will be written down, so that what is measured is what is shown.
  const shade = (l: number, c: number, h: number) => iuiParseColor(iuiFormatColor(iuiFromOklch([l, c, h])));
  const gray = (lightness: number) => shade(lightness, tint, hue);
  const page = gray(dark ? 0.17 : 0.985);
  const surface = gray(dark ? 0.21 : 1);
  const raised = gray(dark ? 0.255 : 1);
  const grounds = [page, surface, raised];
  // The hardest ground decides: the brightest one in the dark, the darkest one in the light.
  const readable = (color: IuiColor, ratio: number, on: readonly IuiColor[] = grounds) => {
    const worst = on.reduce((a, b) => (iuiContrast(color, a) <= iuiContrast(color, b) ? a : b));
    let result = iuiReadableColor(color, worst, ratio);
    for (const ground of on) result = iuiReadableColor(result, ground, ratio);
    return result;
  };
  const button = readable(brand, 3);
  const status = (statusHue: number) => {
    const wash = shade(dark ? 0.29 : 0.955, dark ? 0.05 : 0.035, statusHue);
    return [readable(shade(dark ? 0.78 : 0.5, 0.14, statusHue), 4.5, [...grounds, wash]), wash] as const;
  };
  const [positive, positiveTint] = status(150);
  const [caution, cautionTint] = status(75);
  const [negative, negativeTint] = status(25);
  const roles: Record<keyof IuiPaletteRoles, IuiColor> = {
    page,
    surface,
    raised,
    ink: gray(dark ? 0.94 : 0.22),
    inkMuted: readable(gray(dark ? 0.72 : 0.5), 4.5),
    line: gray(dark ? 0.33 : 0.9),
    lineStrong: readable(gray(dark ? 0.5 : 0.65), 3),
    accent: button,
    accentInk: iuiReadableColor(iuiContrast("#fff", button) >= 4.5 ? "#fff" : "#000", button, 4.5),
    accentTint: shade(dark ? 0.29 : 0.955, dark ? 0.05 : 0.03, hue),
    focus: button,
    positive,
    positiveTint,
    caution,
    cautionTint,
    negative,
    negativeTint,
  };
  return Object.fromEntries(Object.entries(roles).map(([name, color]) => [name, iuiFormatColor(color)])) as unknown as IuiPaletteRoles;
}

const dashed = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const EASES = { snappy: "snappy", soft: "soft", travel: "travel", exit: "exit" } as const;

export interface IuiThemeCssOptions extends Omit<IuiThemeOptions, "scheme"> {
  type?: IuiTypeScaleOptions;
  /** Card radius in px. */
  radius?: number;
}

/** Complete set of custom properties for light and dark, with calmer motion for those who want it. */
export function iuiThemeCss(options: IuiThemeCssOptions = {}): string {
  const { type, radius = 12, ...colors } = options;
  const palette = (scheme: "light" | "dark", indent: string) =>
    [`${indent}color-scheme: ${scheme};`, ...Object.entries(iuiCreatePalette({ ...colors, scheme })).map(([name, value]) => `${indent}--iui-${dashed(name)}: ${value};`)].join("\n");
  const rem = (px: number) => `${Number((px / 16).toFixed(4))}rem`;
  const fixed = [
    ...IUI_SPACE.map((size, i) => `--iui-space-${i}: ${size === 0 ? "0" : rem(size)};`),
    ...iuiTypeScale(type).flatMap(({ name, size, lineHeight }) => [`--iui-text-${name}: ${rem(size)};`, `--iui-leading-${name}: ${lineHeight};`]),
    `--iui-radius: ${radius}px;`,
    `--iui-radius-inner: ${iuiInnerRadius(radius, 8)}px;`,
    `--iui-radius-control: ${Math.max(0, Math.min(8, radius))}px;`,
    ...Object.entries(EASES).map(([name, ease]) => `--iui-ease-${name}: ${iuiEaseToCss(ease)};`),
    ...Object.entries(IUI_DURATIONS).map(([name, ms]) => `--iui-time-${name}: ${ms}ms;`),
    ...Object.entries(IUI_LAYERS).map(([name, z]) => `--iui-layer-${name}: ${z};`),
  ];
  const calm = Object.keys(IUI_DURATIONS).map((name) => `--iui-time-${name}: 1ms;`);
  return `:root {
${palette("light", "  ")}
  ${fixed.join("\n  ")}
}
@media (prefers-color-scheme: dark) {
  :root:not([data-iui-scheme="light"]) {
${palette("dark", "    ")}
  }
}
:root[data-iui-scheme="dark"] {
${palette("dark", "  ")}
}
@media (prefers-reduced-motion: reduce) {
  :root:not([data-iui-motion="full"]) {
    ${calm.join("\n    ")}
  }
}
:root[data-iui-motion="reduce"] {
  ${calm.join("\n  ")}
}
:where(:focus-visible) {
  outline: 2px solid var(--iui-focus);
  outline-offset: 2px;
}
`;
}

/** Names of the spring presets, for menus and docs. */
export const IUI_SPRING_NAMES = Object.keys(IUI_SPRINGS) as (keyof typeof IUI_SPRINGS)[];
