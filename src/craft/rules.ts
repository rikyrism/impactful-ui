import { type IuiColor, iuiToOklch, iuiTryParseColor } from "../core/color.ts";
import { iuiContrast, iuiFormatContrast, iuiNeededContrast } from "./contrast.ts";
import { type CssDeclaration, type CssRule, type CssSheet, splitOutside } from "./css-reader.ts";
import type { MarkupElement } from "./markup-reader.ts";

export type IuiSeverity = "error" | "warning" | "advisory";

export interface AuditFile {
  path: string;
  sheets: CssSheet[];
  elements: MarkupElement[];
  /** Components and slots, whose content is not known. */
  components: MarkupElement[];
  /** A whole page rather than a part of one. */
  isPage: boolean;
}

/** Facts gathered from all files before any rule runs. */
export interface AuditProject {
  /** Custom properties for the light and the dark look. */
  light: Map<string, string>;
  dark: Map<string, string>;
  /** Some stylesheet calms all motion for people who ask for it. */
  calmsEverything: boolean;
  /** Custom properties that change for people who ask for less motion. */
  calmed: Set<string>;
  /** Some file outlines whatever has the focus. */
  outlinesFocus: boolean;
  /** Fields that a label points to. */
  labelled: Set<string>;
}

export type Report = (line: number, detail: string, value?: string) => void;

export interface IuiAuditRule {
  id: string;
  title: string;
  /** What to do instead. */
  help: string;
  severity: IuiSeverity;
  /** `quality` harms people, `habit` is a look that seems automatic. */
  category: "quality" | "habit";
  check(file: AuditFile, project: AuditProject, report: Report): void;
}

// Reading values. Whatever cannot be known gives null, and null never leads to a finding.

export function resolveVars(value: string, vars: ReadonlyMap<string, string>, depth = 0): string | null {
  if (!value.includes("var(")) return value;
  if (depth > 8) return null;
  const start = value.indexOf("var(");
  let level = 0;
  let end = start + 3;
  for (; end < value.length; end++) {
    if (value[end] === "(") level++;
    if (value[end] === ")" && --level === 0) break;
  }
  const [name = "", ...rest] = splitOutside(value.slice(start + 4, end), ",");
  const found = vars.get(name) ?? (rest.length > 0 ? rest.join(", ") : null);
  if (found === null) return null;
  return resolveVars(value.slice(0, start) + found + value.slice(end + 1), vars, depth + 1);
}

function pixels(value: string | null): number | null {
  const match = value === null ? null : /^(-?(?:\d+\.?\d*|\.\d+))(px|rem)?$/.exec(value.trim());
  if (!match) return null;
  const size = Number(match[1]);
  if (match[2] === undefined) return size === 0 ? 0 : null;
  return match[2] === "rem" ? size * 16 : size;
}

function milliseconds(value: string): number | null {
  const match = /^(\d*\.?\d+)(ms|s)$/.exec(value);
  return match ? Number(match[1]) * (match[2] === "s" ? 1000 : 1) : null;
}

const spread = ({ r, g, b }: IuiColor) => (Math.max(r, g, b) - Math.min(r, g, b)) * 255;
const last = (rule: CssRule, ...props: string[]): CssDeclaration | undefined => rule.declarations.findLast(({ prop }) => props.includes(prop));
const rulesOf = (file: AuditFile) => file.sheets.flatMap((sheet) => sheet.rules);
const inCalm = (conditions: readonly string[]) => conditions.some((condition) => /prefers-reduced-motion/.test(condition));
/** Cuts a selector where one element ends and the next begins. */
function compounds(selector: string): string[] {
  const parts: string[] = [];
  let [depth, from] = [0, 0];
  for (let i = 0; i <= selector.length; i++) {
    const char = selector[i] ?? " ";
    if (char === "(" || char === "[") depth++;
    else if ((char === ")" || char === "]") && depth > 0) depth--;
    else if ((depth === 0 && /[\s>+~]/.test(char)) || i === selector.length) {
      if (i > from) parts.push(selector.slice(from, i));
      from = i + 1;
    }
  }
  return parts;
}
/** The element a selector is about, without what stands before it. */
const subject = (selector: string) => compounds(selector).at(-1) ?? selector;
/** Whether a rule belongs to the dark look, judged by a word of its own such as `.dark` or `[data-theme=dark]`. */
export const isDarkLook = ({ conditions, selectors }: CssRule): boolean =>
  [...conditions, ...selectors].some((text) => /scheme:\s*dark|(?:^|[^\w-])(?:(?:theme|mode|is)-)?dark(?:-(?:theme|mode))?(?![\w-])/.test(text) && !/not\([^)]*dark/.test(text));
const names = (selector: string) => subject(selector).replace(/:(?:not|is|where|has)\([^)]*\)/g, "");

interface Shadow {
  inset: boolean;
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: IuiColor | null;
}

function readShadows(value: string): Shadow[] {
  return splitOutside(value, ",").flatMap((layer) => {
    const parts = splitOutside(layer, " ");
    const sizes = parts.map(pixels).filter((size) => size !== null);
    if (sizes.length < 2) return [];
    const color = parts.map((part) => iuiTryParseColor(part)).find((candidate) => candidate !== null) ?? null;
    return [{ inset: parts.includes("inset"), x: sizes[0]!, y: sizes[1]!, blur: sizes[2] ?? 0, spread: sizes[3] ?? 0, color }];
  });
}

/** Colours inside a gradient. */
function gradientColors(value: string): IuiColor[] {
  const found = value.match(/#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lch|lab|color)\([^()]*\)|\b[a-z]+\b/gi) ?? [];
  return found.map((text) => iuiTryParseColor(text)).filter((color) => color !== null);
}

interface Move {
  name: string;
  duration: number | null;
  infinite: boolean;
}

function readAnimations(rule: CssRule): Move[] {
  const short = last(rule, "animation");
  const moves = short
    ? splitOutside(short.value, ",").map((layer): Move => {
        const parts = splitOutside(layer, " ");
        const words = parts.filter((part) => /^-?[a-z_][\w-]*$/i.test(part) && !/^(?:infinite|linear|ease|ease-in|ease-out|ease-in-out|both|forwards|backwards|normal|reverse|alternate|alternate-reverse|running|paused|none|step-start|step-end|initial|inherit|unset)$/.test(part));
        return { name: words[0] ?? "", duration: parts.map(milliseconds).find((time) => time !== null) ?? null, infinite: parts.includes("infinite") };
      })
    : [];
  const name = last(rule, "animation-name")?.value;
  if (name && name !== "none") moves.push({ name, duration: null, infinite: false });
  if (last(rule, "animation-iteration-count")?.value === "infinite") for (const move of moves) move.infinite = true;
  return moves.filter((move) => move.name !== "");
}

const TRAVEL = /^(?:transform|translate|scale|rotate|offset-distance|left|right|top|bottom|margin.*|background-position.*)$/;
const LAYOUT = /^(?:width|height|min-width|min-height|max-width|max-height|top|left|right|bottom|margin(?:-.*)?|padding(?:-.*)?|border-width|font-size|line-height)$/;

interface TransitionPart {
  /** Empty when it cannot be known. */
  prop: string;
  duration: number | null;
  line: number;
}

function transitionParts(rule: CssRule, vars: ReadonlyMap<string, string>): TransitionPart[] {
  const known = (value: string) => {
    const text = resolveVars(value, vars);
    return text === null || /[$@]|#\{/.test(text) ? null : text;
  };
  const shared = known(last(rule, "transition-duration")?.value ?? "");
  const time = shared ? milliseconds(splitOutside(shared, ",")[0] ?? "") : null;
  return rule.declarations.flatMap(({ prop, value, line }): TransitionPart[] => {
    if (prop !== "transition" && prop !== "transition-property") return [];
    const text = known(value);
    if (text === null) return [{ prop: "", duration: null, line }];
    if (prop === "transition-property") return splitOutside(text, ",").map((name) => ({ prop: name, duration: time, line }));
    return splitOutside(text, ",").map((layer) => {
      const parts = splitOutside(layer, " ");
      const name = parts.find((part) => /^(?:all|-{0,2}[a-z][\w-]*)$/i.test(part) && !/^(?:ease.*|linear|step.*|none|allow-discrete|normal|inherit|initial|unset|revert.*)$/.test(part));
      const duration = parts.map(milliseconds).find((time) => time !== null) ?? time;
      // Without a name everything moves, but only if it takes any time at all.
      return { prop: name ?? (duration !== null && duration > 0 ? "all" : ""), duration, line };
    });
  });
}

const classes = (element: MarkupElement) => (element.attributes.get("class") ?? "").split(/\s+/).filter(Boolean);
const own = (element: MarkupElement, name: string) => element.attributes.has(name) || element.spread;
const inline = (text: string) => (text.length > 60 ? `${text.slice(0, 57)}…` : text);

/** Name that assistive technology would read. `null` when code decides. */
function accessibleName(element: MarkupElement, depth = 0): string | null {
  if (depth > 30) return null;
  for (const attribute of ["aria-label", "aria-labelledby", "title", "alt"]) {
    if (!element.attributes.has(attribute)) continue;
    const value = element.attributes.get(attribute)!;
    if (value === null) return null;
    if (value.trim() !== "") return value;
  }
  // A picture only speaks through its title.
  if (element.tag === "svg") return element.children.filter(({ tag }) => tag === "title").map(({ text, dynamicText }) => (dynamicText ? "?" : text)).join("");
  if (element.opaque || element.spread || element.dynamicText || element.attributes.has("dangerouslysetinnerhtml") || element.attributes.has("v-html") || element.attributes.has("v-text")) return null;
  let name = element.text;
  for (const child of element.children) {
    if (child.attributes.get("aria-hidden") === "true") continue;
    const inner = accessibleName(child, depth + 1);
    if (inner === null) return null;
    name += inner;
  }
  return name;
}

const css = (check: (rule: CssRule, report: Report, project: AuditProject, file: AuditFile) => void): IuiAuditRule["check"] =>
  (file, project, report) => {
    for (const rule of rulesOf(file)) check(rule, report, project, file);
  };
const markup = (check: (element: MarkupElement, report: Report, project: AuditProject, file: AuditFile) => void): IuiAuditRule["check"] =>
  (file, project, report) => {
    for (const element of file.elements) check(element, report, project, file);
  };

export const IUI_AUDIT_RULES: readonly IuiAuditRule[] = [
  {
    id: "contrast-text",
    title: "Text is hard to read on its background",
    help: "Move the lightness of one colour until the ratio is reached. iuiReadableColor() finds the nearest colour that works.",
    severity: "error",
    category: "quality",
    check: css((rule, report, project) => {
      const [ink, ground] = [last(rule, "color"), last(rule, "background-color", "background")];
      if (!ink || !ground || /text/.test(last(rule, "background-clip", "-webkit-background-clip")?.value ?? "")) return;
      if (rule.selectors.every((selector) => /:disabled|\[disabled|aria-disabled|::selection/.test(selector))) return;
      const sizeText = last(rule, "font-size")?.value;
      const size = sizeText === undefined ? 16 : pixels(resolveVars(sizeText, project.light));
      const weight = { bold: 700, normal: 400 }[last(rule, "font-weight")?.value ?? ""] ?? (Number(last(rule, "font-weight")?.value) || 400);
      const needed = iuiNeededContrast(size ?? 24, weight);
      const isDark = isDarkLook(rule);
      const usesVars = ink.value.includes("var(") && ground.value.includes("var(");
      const looks = isDark ? [project.dark] : usesVars && project.dark.size > 0 ? [project.light, project.dark] : [project.light];
      for (const vars of looks) {
        const [front, back] = [ink, ground].map(({ value }) => iuiTryParseColor(resolveVars(value, vars) ?? ""));
        if (!front || !back || back.a < 0.99 || front.a <= 0.02) continue;
        const ratio = iuiContrast(front, back);
        if (ratio >= needed || ratio < 1.02) continue;
        const look = vars === project.dark && !isDark ? " in the dark look" : "";
        report(ink.line, `${iuiFormatContrast(ratio)}${look}, needs ${needed}:1 (${ink.value} on ${ground.value})`);
        return;
      }
    }),
  },
  {
    id: "focus-hidden",
    title: "Keyboard focus is made invisible",
    help: "Keep an outline on :focus-visible, for example 2px solid with an offset of 2px.",
    severity: "error",
    category: "quality",
    check(file, project, report) {
      const rules = rulesOf(file);
      const shows = (rule: CssRule) =>
        rule.opaque ||
        rule.declarations.some(
          ({ prop, value }) =>
            (/^outline(?:-style|-color|-width)?$/.test(prop) && !/^(?:none|0(?:px)?)\b/.test(value) && value !== "transparent") ||
            (prop === "box-shadow" && value !== "none") ||
            /^(?:border|border-color|background|background-color|text-decoration)$/.test(prop),
        );
      for (const rule of rules) {
        const outline = last(rule, "outline", "outline-style", "outline-width");
        if (!outline || !/^(?:none|0(?:px)?)$/.test(outline.value) || shows(rule)) continue;
        // Headings and regions only take focus from scripts, after a jump within the page.
        const exposed = rule.selectors.filter((selector) => !/:not\(:focus-visible\)|\[tabindex=["']?-1/.test(selector) && !/^(?:h[1-6]|main|section|article)\b/.test(subject(selector)));
        const bare = exposed.filter((selector) => /:focus/.test(selector) || /^(?:\*|a|button|input|select|textarea|:root|html|body)$/.test(subject(selector)) || /btn|button|input|link/i.test(subject(selector)));
        const replaced = project.outlinesFocus ? [] : bare.filter((selector) => {
          const stem = names(selector).replace(/:{1,2}[\w-]+/g, "");
          const around = compounds(selector).slice(0, -1);
          if (rules.some((other) => shows(other) && other.selectors.some((candidate) => candidate.includes(":focus-within") && around.includes(candidate.replace(/:focus-within/g, ""))))) return false;
          return !rules.some((other) => other !== rule && shows(other) && other.selectors.some((candidate) => /:focus/.test(candidate) && (names(candidate).replace(/:{1,2}[\w-]+/g, "") === stem || /^(?:\*|:where\()?:focus/.test(candidate) || candidate === ":focus-visible")));
        });
        if (replaced.length > 0) report(outline.line, inline(replaced[0]!));
      }
      for (const element of file.elements) {
        const list = classes(element);
        const removes = list.some((name) => /^(?:focus(?:-visible)?:)?outline-(?:none|hidden|0)$/.test(name));
        const replaces = list.some((name) => /^(?:group-)?(?:peer-)?focus(?:-visible|-within)?:(?!outline-(?:none|hidden|0)$)/.test(name));
        let isShownAround = false;
        for (let up = element.parent; up && !isShownAround; up = up.parent) isShownAround = up.opaque || classes(up).some((name) => /^focus-within:/.test(name));
        if (removes && !replaces && !isShownAround && !element.attributes.has("class-dynamic") && element.attributes.get("tabindex") !== "-1") report(element.line, `<${element.tag}> with ${list.find((name) => /outline-/.test(name))}`);
      }
    },
  },
  {
    id: "motion-unguarded",
    title: "Motion ignores people who asked for less of it",
    help: "Add @media (prefers-reduced-motion: reduce) that replaces travel by a short fade, or use iuiMotionGuard in scripts.",
    severity: "warning",
    category: "quality",
    check(file, project, report) {
      if (project.calmsEverything) return;
      const rules = rulesOf(file);
      if (rules.some((rule) => inCalm(rule.conditions)) || file.sheets.some((sheet) => sheet.keyframes.some((frames) => inCalm(frames.conditions)))) return;
      const frames = new Map(file.sheets.flatMap((sheet) => sheet.keyframes.map((entry) => [entry.name, entry])));
      for (const rule of rules) {
        const moving = readAnimations(rule).find(({ name, infinite }) => frames.get(name)?.declarations.some(({ prop }) => TRAVEL.test(prop)) || (infinite && !frames.has(name)));
        const scroll = rule.declarations.find(({ prop, value }) => prop === "scroll-behavior" && value === "smooth");
        const travel = transitionParts(rule, project.light).find(({ prop, duration, line }) => TRAVEL.test(prop) && duration !== null && duration > 200 && !rule.declarations.some((entry) => entry.line === line && [...project.calmed].some((name) => entry.value.includes(name))));
        const line = moving ? last(rule, "animation", "animation-name")!.line : (scroll?.line ?? travel?.line);
        if (line === undefined) continue;
        report(line, moving ? `animation "${moving.name}"` : scroll ? "smooth scrolling" : `transition of ${travel!.prop}`);
        return;
      }
    },
  },
  {
    id: "text-tiny",
    title: "Text is too small to read",
    help: "Use 16px for reading and nothing below 11px.",
    severity: "warning",
    category: "quality",
    check(file, project, report) {
      for (const rule of rulesOf(file)) {
        const size = last(rule, "font-size");
        const px = size ? pixels(resolveVars(size.value, project.light)) : null;
        if (px === null || px <= 0 || px >= 10.9) continue;
        if (rule.selectors.every((selector) => /\b(?:sub|sup|code|kbd|svg|text|icon)\b|sr-only|visually-hidden/i.test(subject(selector)))) continue;
        report(size!.line, `${size!.value} on ${inline(rule.selectors[0]!)}`);
      }
      for (const element of file.elements) {
        const small = classes(element).find((name) => /^text-\[(\d+(?:\.\d+)?)px\]$/.test(name) && Number(/\d+(?:\.\d+)?/.exec(name)![0]) < 11);
        if (small) report(element.line, small);
      }
    },
  },
  {
    id: "field-zooms-page",
    title: "Phones zoom the page when this field is tapped",
    help: "Give form fields a font size of at least 16px on touch screens.",
    severity: "advisory",
    category: "quality",
    check: css((rule, report, project) => {
      if (!rule.selectors.some((selector) => /^(?:input|textarea|select)\b/.test(subject(selector)))) return;
      if (rule.conditions.some((condition) => /pointer:\s*fine|min-width|hover:\s*hover/.test(condition))) return;
      const size = last(rule, "font-size");
      const px = size ? pixels(resolveVars(size.value, project.light)) : null;
      if (px !== null && px >= 10.9 && px < 16) report(size!.line, size!.value);
    }),
  },
  {
    id: "target-small",
    title: "Control is too small to hit",
    help: "Make it at least 24px, better 44px, or widen the reachable area with a pseudo-element.",
    severity: "warning",
    category: "quality",
    check: css((rule, report, project, file) => {
      const control = rule.selectors.find((selector) => /^(?:button|a|summary|\[role=["']?button)|(?:^|[.-])(?:btn|button|icon-button|close)(?![\w-])/i.test(names(selector)) && !/::/.test(selector));
      if (!control || rule.opaque) return;
      const [width, height] = [last(rule, "width"), last(rule, "height")].map((entry) => (entry ? pixels(resolveVars(entry.value, project.light)) : null));
      if (width == null || height == null || Math.min(width, height) <= 0 || Math.max(width, height) >= 24 || last(rule, "padding")) return;
      const stem = names(control);
      if (rulesOf(file).some((other) => other.selectors.some((selector) => selector.includes(`${stem}::`)))) return;
      report(rule.line, `${width} by ${height}px on ${inline(control)}`);
    }),
  },
  {
    id: "hover-only",
    title: "Content appears only on hover",
    help: "Show it on :focus-within or :focus-visible as well, so that keyboards and touch can reach it.",
    severity: "advisory",
    category: "quality",
    check(file, _project, report) {
      const rules = rulesOf(file);
      for (const rule of rules) {
        const reveals = rule.declarations.find(({ prop, value }) => (prop === "display" && value !== "none") || (prop === "visibility" && value === "visible") || (prop === "opacity" && value === "1"));
        if (!reveals || rule.selectors.some((selector) => /:focus/.test(selector))) continue;
        const selector = rule.selectors.find((text) => /[\s>+~]/.test(text.includes(":hover") ? text.slice(text.indexOf(":hover")) : ""));
        if (!selector) continue;
        const target = subject(selector);
        if (rules.some((other) => other.selectors.some((text) => /:focus/.test(text) && subject(text) === target))) continue;
        report(reveals.line, inline(selector));
      }
    },
  },
  {
    id: "hover-shifts",
    title: "Hovering moves the layout",
    help: "Reserve the space beforehand, for example with a transparent border, or use transform and shadow.",
    severity: "advisory",
    category: "quality",
    check(file, _project, report) {
      const rules = rulesOf(file);
      for (const rule of rules) {
        if (!rule.selectors.every((selector) => /:hover$/.test(selector))) continue;
        const shift = rule.declarations.find(({ prop, value }) => /^(?:border(?:-width)?|padding(?:-.*)?|margin(?:-.*)?|font-weight|font-size|letter-spacing)$/.test(prop) && !/^(?:none|0)$/.test(value));
        if (!shift) continue;
        const stem = rule.selectors[0]!.replace(/:hover$/, "");
        const base = rules.filter((other) => other.selectors.includes(stem));
        const family = shift.prop.split("-")[0]!;
        const reserved = base.find((other) => other.declarations.some(({ prop }) => prop === shift.prop || (family === "border" && prop.startsWith("border"))));
        if (base.length === 0 || base.some((other) => other.opaque) || (family === "border" && reserved)) continue;
        const before = reserved ? last(reserved, shift.prop)?.value : undefined;
        if (before !== shift.value) report(shift.line, `${shift.prop} on ${inline(rule.selectors[0]!)}`);
      }
    },
  },
  {
    id: "motion-layout",
    title: "Animation forces the page to be laid out again",
    help: "Animate transform or opacity instead, or use iuiFlip for moves across the layout.",
    severity: "advisory",
    category: "quality",
    check(file, project, report) {
      for (const rule of rulesOf(file)) {
        const part = transitionParts(rule, project.light).find(({ prop }) => LAYOUT.test(prop));
        if (part) report(part.line, `transition of ${part.prop}`);
      }
      for (const { name, declarations } of file.sheets.flatMap((sheet) => sheet.keyframes)) {
        const part = declarations.find(({ prop }) => LAYOUT.test(prop));
        if (part) report(part.line, `${part.prop} in keyframes "${name}"`);
      }
    },
  },
  {
    id: "transition-all",
    title: "Every property is animated",
    help: "Name the properties that should change. Otherwise layout and theme changes animate too.",
    severity: "advisory",
    category: "quality",
    check(file, project, report) {
      for (const rule of rulesOf(file)) {
        const part = transitionParts(rule, project.light).find(({ prop }) => prop === "all");
        if (part) report(part.line, inline(rule.selectors[0]!));
      }
      for (const element of file.elements) if (classes(element).includes("transition-all")) report(element.line, `<${element.tag}> with transition-all`);
    },
  },
  {
    id: "motion-slow",
    title: "Feedback takes too long",
    help: "Answer presses and hovers within 100 to 200ms.",
    severity: "advisory",
    category: "quality",
    check: css((rule, report, project) => {
      if (!rule.selectors.some((selector) => /:hover|:active|^(?:button|a)$|btn|button/i.test(subject(selector)))) return;
      const slow = transitionParts(rule, project.light).find(({ duration }) => duration !== null && duration > 500);
      if (slow) report(slow.line, `${slow.duration}ms on ${inline(rule.selectors[0]!)}`);
    }),
  },
  {
    id: "motion-overshoot",
    title: "Movement bounces past its end",
    help: "Keep overshoot for small playful things. Use a curve that slows down, such as cubic-bezier(.22, 1, .36, 1).",
    severity: "advisory",
    category: "habit",
    check(file, _project, report) {
      for (const rule of rulesOf(file)) {
        const swing = rule.declarations.find(({ prop, value }) => {
          const [, first = "", , second = ""] = /cubic-bezier\(([^()]*)\)/.exec(value)?.[1]?.split(",") ?? [];
          return /^(?:transition|animation)/.test(prop) && [first, second].some((y) => y.trim() !== "" && (Number(y) < -0.1 || Number(y) > 1.1));
        });
        const named = readAnimations(rule).find(({ name }) => /bounce|elastic|wobble|jiggle|rubber/i.test(name));
        if (swing || named) report((swing ?? last(rule, "animation", "animation-name")!).line, named ? `animation "${named.name}"` : "curve leaves the range 0 to 1");
      }
      for (const element of file.elements) if (classes(element).includes("animate-bounce")) report(element.line, "animate-bounce");
    },
  },
  {
    id: "motion-from-nothing",
    title: "Things grow out of nothing",
    help: "Start from a scale of about 0.96 together with a fade.",
    severity: "advisory",
    category: "habit",
    check(file, _project, report) {
      for (const { name, declarations } of file.sheets.flatMap((sheet) => sheet.keyframes)) {
        const part = declarations.find(({ prop, value }) => (prop === "transform" && /\bscale\(\s*0(?:\.0+)?\s*\)/.test(value)) || (prop === "scale" && /^0$/.test(value)));
        if (part && !/ping|ripple|spin|pulse|load/i.test(name)) report(part.line, `keyframes "${name}"`);
      }
    },
  },
  {
    id: "pulsing-dot",
    title: "A pulsing dot asks for attention without end",
    help: "Use a still dot with a word next to it. Waive this if the dot shows something that is really live.",
    severity: "warning",
    category: "habit",
    check: css((rule, report, project) => {
      const pulse = readAnimations(rule).find(({ name, infinite }) => infinite && /pulse|ping|blink|breath|beat/i.test(name));
      if (!pulse || inCalm(rule.conditions)) return;
      const [width, height] = [last(rule, "width"), last(rule, "height")].map((entry) => (entry ? pixels(resolveVars(entry.value, project.light)) : null));
      if (width != null && height != null && width >= 2 && width <= 16 && Math.abs(width - height) <= width / 2 && last(rule, "border-radius")) report(rule.line, `${width}px, "${pulse.name}"`);
    }),
  },
  {
    id: "gradient-text",
    title: "Text is filled with a gradient",
    help: "Use one colour, and make the words stand out by size or weight.",
    severity: "warning",
    category: "habit",
    check(file, project, report) {
      for (const rule of rulesOf(file)) {
        const clip = last(rule, "background-clip", "-webkit-background-clip");
        const fill = last(rule, "background", "background-image");
        if (!clip || !/\btext\b/.test(clip.value) || !fill || !/gradient\(/.test(fill.value) || readAnimations(rule).length > 0) continue;
        const colors = gradientColors(resolveVars(fill.value, project.light) ?? "");
        const [first] = colors;
        if (!first || colors.length < 2 || colors.every(({ r, g, b }) => Math.max(Math.abs(r - first.r), Math.abs(g - first.g), Math.abs(b - first.b)) * 255 <= 12)) continue;
        report(clip.line, inline(rule.selectors[0]!));
      }
      for (const element of file.elements) {
        const list = classes(element);
        if (list.includes("bg-clip-text") && list.some((name) => /^bg-(?:gradient-to|linear|radial|conic)/.test(name))) report(element.line, `<${element.tag}> with bg-clip-text`);
      }
    },
  },
  {
    id: "violet-gradient",
    title: "Violet gradient looks like a default",
    help: "Choose a colour from the subject itself. Turn this rule off when violet is the brand.",
    severity: "warning",
    category: "habit",
    check(file, project, report) {
      for (const rule of rulesOf(file)) {
        const fill = rule.declarations.find(({ prop, value }) => /^background(?:-image)?$/.test(prop) && /gradient\(/.test(value));
        if (!fill) continue;
        const colors = gradientColors(resolveVars(fill.value, project.light) ?? "");
        const violet = colors.filter((color) => color.a >= 0.15 && spread(color) >= 50 && iuiToOklch(color)[2] >= 272 && iuiToOklch(color)[2] <= 320);
        if (violet.length > 0 && violet.length * 2 >= colors.length) report(fill.line, inline(rule.selectors[0]!));
      }
      for (const element of file.elements) {
        const tones = classes(element).filter((name) => /^(?:from|via|to)-/.test(name));
        if (tones.length >= 2 && tones.filter((name) => /-(?:violet|purple|indigo|fuchsia)-/.test(name)).length * 2 >= tones.length) report(element.line, tones.join(" "));
      }
    },
  },
  {
    id: "colored-glow",
    title: "Coloured glow around a box",
    help: "Use a neutral shadow with an offset, or a border.",
    severity: "warning",
    category: "habit",
    check: css((rule, report, project) => {
      const entry = last(rule, "box-shadow");
      if (!entry || rule.selectors.every((selector) => /:focus/.test(selector))) return;
      const glow = readShadows(resolveVars(entry.value, project.light) ?? "").find(
        ({ inset, x, y, blur, spread: size, color }) => !inset && x === 0 && y === 0 && color !== null && spread(color) >= 30 && blur > 4 && blur * color.a >= 3 && blur / 2 + size > 0,
      );
      if (glow) report(entry.line, inline(entry.value));
    }),
  },
  {
    id: "hard-shadow",
    title: "Hard offset shadow",
    help: "Soften it, or drop it in favour of a border, unless the whole design is built on this look.",
    severity: "advisory",
    category: "habit",
    check: css((rule, report, project) => {
      const entry = last(rule, "box-shadow");
      const hard = entry && readShadows(resolveVars(entry.value, project.light) ?? "").find(({ inset, x, y, blur, color }) => !inset && blur === 0 && Math.abs(x) >= 4 && Math.abs(y) >= 4 && (color?.a ?? 0) > 0.1);
      if (hard) report(entry.line, inline(entry.value));
    }),
  },
  {
    id: "edge-stripe",
    title: "Coloured stripe along one edge of a rounded box",
    help: "Use a full thin border, a tinted ground, an icon or more weight.",
    severity: "warning",
    category: "habit",
    check: css((rule, report, project) => {
      const radius = last(rule, "border-radius");
      const round = radius ? pixels(resolveVars(radius.value.split(/[\s/]/)[0]!, project.light)) : null;
      if (round === null || round < 3) return;
      if (rule.selectors.every((selector) => /quote|code|pre\b|nav|tab|input|button|btn|active|selected|current|spinner|loader|:hover|:focus/i.test(selector))) return;
      const sides = (["left", "right", "top"] as const).flatMap((side) => {
        const entry = last(rule, `border-${side}`);
        const parts = entry ? splitOutside(resolveVars(entry.value, project.light) ?? "", " ") : [];
        const width = parts.map(pixels).find((size) => size !== null);
        const color = parts.map((part) => iuiTryParseColor(part)).find((candidate) => candidate !== null);
        return entry && width !== undefined && width >= 2 && width <= 12 && color && spread(color) >= 30 && color.a > 0.1 ? [{ side, entry }] : [];
      });
      // Stripes on two sides are a frame.
      if (sides.length === 1) report(sides[0]!.entry.line, `border-${sides[0]!.side}: ${sides[0]!.entry.value}`);
    }),
  },
  {
    id: "grid-backdrop",
    title: "Drawn grid as a background",
    help: "Leave the ground plain, or use a picture that says something about the subject.",
    severity: "advisory",
    category: "habit",
    check: css((rule, report) => {
      const fill = last(rule, "background", "background-image");
      if (!fill || !(last(rule, "background-size") || /\/\s*[\d.]+(?:px|rem)/.test(fill.value))) return;
      if ((fill.value.match(/linear-gradient\([^;]*?\b1px\b/g) ?? []).length > 0 && (fill.value.match(/linear-gradient\(/g) ?? []).length >= 2 && !/chart|graph|plot|canvas|editor/i.test(rule.selectors[0]!)) report(fill.line, inline(rule.selectors[0]!));
    }),
  },
  {
    id: "spacing-monotone",
    title: "Every gap has the same size",
    help: "Keep related things close and give groups clearly more room.",
    severity: "advisory",
    category: "quality",
    check(file, project, report) {
      const found: { px: number; line: number }[] = [];
      for (const rule of rulesOf(file)) {
        for (const { prop, value, line } of rule.declarations) {
          if (!/^(?:padding|margin|gap|row-gap|column-gap)(?:-.*)?$/.test(prop)) continue;
          for (const part of splitOutside(resolveVars(value, project.light) ?? "", " ")) {
            const px = pixels(part);
            if (px !== null && px > 0 && px <= 200) found.push({ px: Math.round(px / 4) * 4, line });
          }
        }
      }
      const counts = new Map<number, number>();
      for (const { px } of found) counts.set(px, (counts.get(px) ?? 0) + 1);
      const [top] = [...counts].sort((a, b) => b[1] - a[1]);
      if (found.length >= 10 && top && top[1] / found.length > 0.6 && counts.size <= 3) report(found.find(({ px }) => px === top[0])!.line, `${top[1]} of ${found.length} values are about ${top[0]}px`);
    },
  },
  {
    id: "tracking-odd",
    title: "Letters are spaced too far apart or too close",
    help: "Stay between -0.04em and 0.05em for mixed-case text. Small capitals may be wider.",
    severity: "advisory",
    category: "quality",
    check: css((rule, report) => {
      const entry = last(rule, "letter-spacing");
      const em = /^(-?[\d.]+)em$/.exec(entry?.value ?? "");
      if (!entry || !em) return;
      const wide = Number(em[1]) > 0.05 && !/uppercase|small-caps/.test(`${last(rule, "text-transform")?.value} ${last(rule, "font-variant")?.value} ${last(rule, "font-variant-caps")?.value}`);
      const isReading = rule.selectors.some((selector) => /^(?:p|li|body|article|main|h[1-6])\b/.test(subject(selector)));
      if (Number(em[1]) < -0.07 || (wide && isReading)) report(entry.line, `${entry.value} on ${inline(rule.selectors[0]!)}`);
    }),
  },
  {
    id: "leading-tight",
    title: "Lines of text stand too close",
    help: "Use a line height of 1.5 to 1.7 for reading.",
    severity: "advisory",
    category: "quality",
    check: css((rule, report, project) => {
      if (!rule.selectors.some((selector) => /^(?:p|li|body|article|dd|blockquote)$/.test(subject(selector)))) return;
      const [leading, size] = [last(rule, "line-height"), last(rule, "font-size")];
      const ratio = leading && /^[\d.]+$/.test(leading.value) ? Number(leading.value) : null;
      const px = size ? pixels(resolveVars(size.value, project.light)) : 16;
      if (ratio !== null && ratio > 0 && ratio < 1.3 && px !== null && px < 24) report(leading!.line, leading!.value);
    }),
  },
  {
    id: "text-justified",
    title: "Justified text without hyphens tears holes into lines",
    help: "Align to the start, or add hyphens: auto and set the page language.",
    severity: "advisory",
    category: "quality",
    check: css((rule, report) => {
      const entry = last(rule, "text-align");
      if (entry?.value === "justify" && last(rule, "hyphens", "-webkit-hyphens")?.value !== "auto" && !rule.opaque) report(entry.line, inline(rule.selectors[0]!));
    }),
  },
  {
    id: "layer-race",
    title: "Very high layer number",
    help: "Name a few layers and give them fixed numbers, such as IUI_LAYERS, or use the top layer of dialog and popover.",
    severity: "advisory",
    category: "quality",
    check: css((rule, report) => {
      const entry = last(rule, "z-index");
      if (entry && Number(entry.value) >= 9999) report(entry.line, entry.value);
    }),
  },
  {
    id: "page-language",
    title: "The page does not say which language it is in",
    help: 'Add lang to the html element, for example lang="en".',
    severity: "error",
    category: "quality",
    check: markup((element, report) => {
      if (element.tag === "html" && !own(element, "lang")) report(element.line, "<html>");
    }),
  },
  {
    id: "page-zoom-blocked",
    title: "Zooming is switched off",
    help: "Remove user-scalable=no and maximum-scale from the viewport.",
    severity: "error",
    category: "quality",
    check: markup((element, report) => {
      if (element.tag !== "meta" || element.attributes.get("name") !== "viewport") return;
      const content = element.attributes.get("content") ?? "";
      const most = /maximum-scale\s*=\s*([\d.]+)/.exec(content);
      if (/user-scalable\s*=\s*(?:no|0)/.test(content) || (most && Number(most[1]) < 2)) report(element.line, inline(content));
    }),
  },
  {
    id: "image-text",
    title: "Image has no text for people who cannot see it",
    help: 'Describe what the image tells. Use alt="" when it only decorates.',
    severity: "error",
    category: "quality",
    check: markup((element, report) => {
      if (element.tag === "img" && !own(element, "alt") && !own(element, "aria-label") && element.attributes.get("aria-hidden") !== "true" && !/^(?:presentation|none)$/.test(element.attributes.get("role") ?? "")) {
        report(element.line, inline(element.attributes.get("src") || "<img>"));
      }
    }),
  },
  {
    id: "image-source",
    title: "Image has no source",
    help: "Point it to a real file, or leave the element out.",
    severity: "warning",
    category: "quality",
    check: markup((element, report) => {
      if (element.tag !== "img" || element.spread) return;
      const source = element.attributes.get("src");
      if (source === "" || source === "#" || (source === undefined && !["srcset", "data-src"].some((name) => element.attributes.has(name)))) report(element.line, "<img>");
    }),
  },
  {
    id: "control-name",
    title: "Control has no name",
    help: "Add visible text or an aria-label that says what it does.",
    severity: "error",
    category: "quality",
    check: markup((element, report) => {
      const isControl = element.tag === "button" || (element.tag === "a" && element.attributes.has("href")) || element.attributes.get("role") === "button";
      if (!isControl || accessibleName(element)?.trim() !== "") return;
      // Hidden parts and templates with an id are filled by code before anyone sees them.
      for (let up: MarkupElement | null = element; up; up = up.parent) if (up.attributes.has("hidden") || (up.tag === "template" && up.attributes.has("id"))) return;
      report(element.line, `<${element.tag}>`);
    }),
  },
  {
    id: "field-label",
    title: "Form field has no label",
    help: "Connect a label with for and id. A placeholder disappears while typing and does not count.",
    severity: "warning",
    category: "quality",
    check: markup((element, report, project) => {
      if (!/^(?:input|select|textarea)$/.test(element.tag) || element.spread) return;
      if (/^(?:hidden|submit|button|reset|image)$/.test(element.attributes.get("type") ?? "")) return;
      if (["aria-label", "aria-labelledby", "title"].some((name) => element.attributes.has(name))) return;
      // A component around it may well bring the label.
      for (let up = element.parent; up; up = up.parent) if (up.tag === "label" || (up.opaque && /label|field|control/i.test(up.tag))) return;
      const id = element.attributes.get("id");
      if (id === null || (id && project.labelled.has(id)) || (id && project.labelled.has("*"))) return;
      report(element.line, element.attributes.has("placeholder") ? `<${element.tag}> with only a placeholder` : `<${element.tag}>`);
    }),
  },
  {
    id: "click-without-keyboard",
    title: "Only a mouse can use this",
    help: "Use a button. It brings focus, keys and the right role along.",
    severity: "warning",
    category: "quality",
    check: markup((element, report) => {
      if (!/^(?:div|span|li|p|section|article|img)$/.test(element.tag) || element.spread || !element.attributes.has("onclick")) return;
      const keys = [...element.attributes.keys()].some((name) => /^onkey/.test(name));
      if (!(element.attributes.has("role") && element.attributes.has("tabindex")) && !keys && element.attributes.get("aria-hidden") !== "true") report(element.line, `<${element.tag}> with a click handler`);
    }),
  },
  {
    id: "tab-order",
    title: "Tab order is forced",
    help: "Order the elements in the document instead, and use only 0 or -1.",
    severity: "warning",
    category: "quality",
    check: markup((element, report) => {
      const order = Number(element.attributes.get("tabindex") ?? 0);
      if (order > 0) report(element.line, `tabindex ${order}`);
    }),
  },
  {
    id: "heading-skip",
    title: "A heading level is left out",
    help: "Go down one level at a time and set the size with CSS.",
    severity: "warning",
    category: "quality",
    check(file, _project, report) {
      if (!file.isPage) return;
      let before = 0;
      for (const element of file.elements) {
        const level = Number(/^h([1-6])$/.exec(element.tag)?.[1] ?? 0);
        if (level === 0) continue;
        if (before > 0 && level > before + 1) report(element.line, `h${before} is followed by h${level}`);
        before = level;
      }
    },
  },
  {
    id: "video-autoplay",
    title: "Video starts on its own without a way to stop it",
    help: "Add controls or a pause button, and keep it muted.",
    severity: "warning",
    category: "quality",
    check: markup((element, report) => {
      if (element.tag === "video" && element.attributes.has("autoplay") && !own(element, "controls") && !element.attributes.has("muted")) report(element.line, "<video autoplay>");
    }),
  },
  {
    id: "svg-endless",
    title: "Animation inside SVG ignores the wish for less motion",
    help: "Run it from CSS or a script that checks the preference.",
    severity: "advisory",
    category: "quality",
    check: markup((element, report) => {
      if (/^animate(?:transform|motion)?$/.test(element.tag) && element.attributes.get("repeatcount") === "indefinite") report(element.line, `<${element.tag}>`);
    }),
  },
];
