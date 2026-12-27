import { bracketEnd, lineFinder, stringEnd } from "./css-reader.ts";

export interface MarkupElement {
  tag: string;
  line: number;
  /** `null` for a value worked out by code, which is not known here. */
  attributes: Map<string, string | null>;
  /** Attributes are also added by code, so a missing one may be there after all. */
  spread: boolean;
  /** Plain text directly after the opening tag, up to the next tag. */
  text: string;
  /** The text continues with something worked out by code. */
  dynamicText: boolean;
  parent: MarkupElement | null;
  children: MarkupElement[];
}

export interface MarkupStyle {
  css: string;
  line: number;
}

export interface Markup {
  elements: MarkupElement[];
  styles: MarkupStyle[];
}

const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
const KNOWN = new Set(
  ("a abbr address article aside audio b blockquote body br button canvas caption cite code col colgroup dd details dialog div dl dt em " +
    "fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hr html i iframe img input kbd label legend li link main mark meta " +
    "nav ol optgroup option output p picture pre progress q s samp script section select small source span strong style sub summary sup svg " +
    "table tbody td template textarea tfoot th thead time title tr u ul var video wbr").split(" "),
);

/**
 * Finds elements in HTML, component files and JSX. In code only real page elements count,
 * so generic types and comparisons are not mistaken for tags.
 */
export function readMarkup(source: string, code: boolean): Markup {
  const text = code ? blankCodeComments(source) : source.replace(/<!--[\s\S]*?(?:-->|$)/g, (comment) => comment.replace(/[^\n]/g, " "));
  const lines = lineFinder(text, 1);
  const elements: MarkupElement[] = [];
  const styles: MarkupStyle[] = [];
  const open: MarkupElement[] = [];
  for (let at = text.indexOf("<"); at >= 0; at = text.indexOf("<", at)) {
    const closing = /^<\/([a-zA-Z][\w.:-]*)\s*>/.exec(text.slice(at, at + 80));
    if (closing) {
      const index = open.findLastIndex((element) => element.tag === closing[1]!.toLowerCase());
      if (index >= 0) open.length = index;
      at += closing[0].length;
      continue;
    }
    const opening = /^<([a-zA-Z][\w.:-]*)(?=[\s/>])/.exec(text.slice(at, at + 80));
    if (!opening || (code && !KNOWN.has(opening[1]!))) {
      at++;
      continue;
    }
    const element: MarkupElement = {
      tag: opening[1]!.toLowerCase(),
      line: lines(at),
      attributes: new Map(),
      spread: false,
      text: "",
      dynamicText: false,
      parent: open[open.length - 1] ?? null,
      children: [],
    };
    const end = readAttributes(text, at + opening[0].length, element);
    if (end < 0) {
      at++;
      continue;
    }
    elements.push(element);
    element.parent?.children.push(element);
    at = end;
    const selfClosed = text[end - 2] === "/";
    if (element.tag === "style" || element.tag === "script") {
      const close = text.toLowerCase().indexOf(`</${element.tag}`, end);
      const stop = close < 0 ? text.length : close;
      if (!selfClosed && element.tag === "style") styles.push({ css: text.slice(end, stop).replace(/^(\s*)\{`|`\}(\s*)$/g, "$1  $2"), line: lines(end) });
      if (!selfClosed && !(code && element.tag === "script")) at = stop;
      continue;
    }
    const next = text.indexOf("<", end);
    const inner = text.slice(end, next < 0 ? text.length : next);
    element.dynamicText = /\{/.test(inner);
    element.text = inner.replace(/\{[^}]*\}?/g, " ").replace(/\s+/g, " ").trim();
    if (!selfClosed && !VOID.has(element.tag)) open.push(element);
  }
  if (code) {
    for (const match of text.matchAll(/\b(?:css|styled(?:\.\w+|\([^)]*\))(?:<[^>`]*>)?|createGlobalStyle|keyframes)\s*`((?:[^`\\]|\\[\s\S])*)`/g)) {
      const start = match.index + match[0].length - match[1]!.length - 1;
      const own = /^(?:css|styled|keyframes)/.test(match[0]);
      // The component stands in for a selector, on the same line, so that line numbers hold.
      const body = match[0].startsWith("keyframes") ? `@keyframes styled {${match[1]}}` : own ? `.styled {${match[1]}}` : match[1]!;
      styles.push({ css: body, line: lines(start) });
    }
  }
  return { elements, styles };
}

/** Returns the position after the tag, or -1 when this is no tag after all. */
function readAttributes(text: string, start: number, element: MarkupElement): number {
  let at = start;
  while (at < text.length) {
    const rest = /^[\s/]*/.exec(text.slice(at, at + 2000))![0].length;
    at += rest;
    const char = text[at];
    if (char === ">") return at + 1;
    if (char === "{") {
      element.spread = true;
      at = bracketEnd(text, at);
      continue;
    }
    const name = /^[^\s=>/{}"'<]+/.exec(text.slice(at, at + 200))?.[0];
    if (!name) return -1;
    at += name.length;
    const equals = /^\s*=\s*/.exec(text.slice(at, at + 50))?.[0];
    let value: string | null = "";
    if (equals) {
      at += equals.length;
      const quote = text[at];
      if (quote === '"' || quote === "'") {
        const close = text.indexOf(quote, at + 1);
        if (close < 0) return -1;
        value = text.slice(at + 1, close);
        at = close + 1;
      } else if (quote === "{") {
        const end = bracketEnd(text, at);
        const inner = text.slice(at + 1, end - 1).trim();
        const literal = /^(["'`])([^"'`$]*)\1$/.exec(inner);
        value = literal ? literal[2]! : /^-?\d+(?:\.\d+)?$/.test(inner) ? inner : name === "style" || name === "className" || name === "class" ? inner : null;
        if (name === "style" && value !== null) element.attributes.set("style-object", value);
        if ((name === "className" || name === "class") && !literal) {
          value = [...inner.matchAll(/(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g)].map((match) => match[2]).join(" ");
          element.attributes.set("class-dynamic", "");
        }
        if (name === "style") {
          at = end;
          continue;
        }
        at = end;
      } else {
        value = /^[^\s>]*/.exec(text.slice(at, at + 2000))![0];
        at += value.length;
      }
    }
    // Frameworks bind values with a sign before the name.
    const bound = /^(?::|v-bind:|bind:|\[)([\w-]+)\]?$/.exec(name);
    if (bound) element.attributes.set(attributeName(bound[1]!), null);
    else if (name === "v-bind" || name.startsWith("...")) element.spread = true;
    else element.attributes.set(attributeName(name), value !== null && /\{\{|\{/.test(value) && !name.startsWith("on") ? null : value);
  }
  return -1;
}

const attributeName = (name: string): string =>
  ({ classname: "class", htmlfor: "for", tabindex: "tabindex" })[name.toLowerCase()] ?? (name.startsWith("@") ? `on${name.slice(1)}` : name.replace(/^on:/, "on").toLowerCase());

/** Blanks comments in code but leaves strings, templates and addresses alone. */
function blankCodeComments(source: string): string {
  let result = "";
  for (let i = 0; i < source.length; ) {
    const char = source[i]!;
    const two = source.slice(i, i + 2);
    if (char === '"' || char === "'") {
      const end = stringEnd(source, i);
      result += source.slice(i, end);
      i = end;
    } else if (two === "/*" || (two === "//" && source[i - 1] !== ":")) {
      const close = two === "/*" ? source.indexOf("*/", i + 2) : source.indexOf("\n", i);
      const end = close < 0 ? source.length : close + (two === "/*" ? 2 : 0);
      result += source.slice(i, end).replace(/[^\n]/g, " ");
      i = end;
    } else {
      result += char;
      i++;
    }
  }
  return result;
}
