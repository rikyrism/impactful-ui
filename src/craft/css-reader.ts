export interface CssDeclaration {
  prop: string;
  value: string;
  line: number;
  important: boolean;
}

export interface CssRule {
  /** Full selectors, with nesting already worked in. */
  selectors: string[];
  declarations: CssDeclaration[];
  /** Conditions around the rule, such as `@media (hover: hover)`. */
  conditions: string[];
  line: number;
  /** Contains something that cannot be read here, such as a mixin, so nothing may be concluded from what is missing. */
  opaque: boolean;
}

export interface CssKeyframes {
  name: string;
  line: number;
  conditions: string[];
  /** Every declaration of every frame. */
  declarations: CssDeclaration[];
}

export interface CssSheet {
  rules: CssRule[];
  keyframes: CssKeyframes[];
}

/** Replaces comments by spaces, so that every position and line stays the same. */
export function blankCssComments(source: string, lineComments: boolean): string {
  let result = "";
  for (let i = 0; i < source.length; ) {
    const two = source.slice(i, i + 2);
    const char = source[i]!;
    if (char === '"' || char === "'") {
      const end = stringEnd(source, i);
      result += source.slice(i, end);
      i = end;
    } else if (char === "(" && /(?:^|[^\w-])url$/i.test(source.slice(Math.max(0, i - 4), i)) && !/^\(\s*["']/.test(source.slice(i, i + 20))) {
      // An address without quotes may contain slashes and stars that start no comment.
      const close = source.slice(i, i + 200_000).search(/[)\n]/);
      const end = close < 0 ? i + 1 : i + close;
      result += source.slice(i, end);
      i = end;
    } else if (two === "/*") {
      const close = source.indexOf("*/", i + 2);
      const end = close < 0 ? source.length : close + 2;
      result += source.slice(i, end).replace(/[^\n]/g, " ");
      i = end;
    } else if (lineComments && two === "//" && source[i - 1] !== ":") {
      const close = source.indexOf("\n", i);
      const end = close < 0 ? source.length : close;
      result += " ".repeat(end - i);
      i = end;
    } else {
      result += char;
      i++;
    }
  }
  return result;
}

/** Position after a quoted string. An open string ends with its line, so one stray quote cannot swallow the rest. */
export function stringEnd(source: string, start: number): number {
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === "\\") i++;
    else if (source[i] === source[start]) return i + 1;
    else if (source[i] === "\n" && source[start] !== "`") return i;
  }
  return source.length;
}

/** Splits at a separator outside of brackets and quotes. */
export function splitOutside(text: string, separator: "," | " "): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '"' || char === "'") i = stringEnd(text, i) - 1;
    else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) depth--;
    else if (depth === 0 && (char === separator || (separator === " " && /\s/.test(char)))) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

const DESCEND = /^@(media|supports|container|layer|scope|starting-style)\b/;
const MOST_SELECTORS = 64;
const DEEPEST = 100;

/** Reads plain CSS and the parts of its dialects that look the same. Never fails. */
export function readCss(source: string, options: { firstLine?: number; dialect?: boolean } = {}): CssSheet {
  const text = blankCssComments(source, options.dialect ?? false);
  const sheet: CssSheet = { rules: [], keyframes: [] };
  const lines = lineFinder(text, options.firstLine ?? 1);
  let at = 0;
  let depth = 0;

  const block = (selectors: string[], conditions: string[], frames: CssKeyframes | null, line: number): void => {
    let rule: CssRule | null = null;
    const own = () => {
      if (!rule) sheet.rules.push((rule = { selectors, declarations: [], conditions, line, opaque: false }));
      return rule;
    };
    const statement = (raw: string, start: number) => {
      const body = raw.trim();
      if (body === "") return;
      const colon = body.indexOf(":");
      const prop = colon < 0 ? "" : body.slice(0, colon).trim();
      if (!/^(--[\w-]+|-?[a-z][a-z-]*)$/i.test(prop)) {
        if (selectors.length > 0 && !/^[$@][\w-]+\s*:/.test(body)) own().opaque = true;
        return;
      }
      let value = body.slice(colon + 1).trim();
      const important = /!\s*important$/i.test(value);
      if (important) value = value.replace(/!\s*important$/i, "").trim();
      const declaration = { prop: prop.startsWith("--") ? prop : prop.toLowerCase(), value, line: lines(start + raw.search(/\S/)), important };
      if (frames) frames.declarations.push(declaration);
      else if (selectors.length > 0) own().declarations.push(declaration);
    };
    let from = at;
    while (at < text.length) {
      const char = text[at]!;
      if (char === '"' || char === "'") at = stringEnd(text, at);
      else if (char === "(") at = bracketEnd(text, at);
      else if (char === "#" && text[at + 1] === "{") at = bracketEnd(text, at + 1);
      else if (char === "$" && text[at + 1] === "{") at = bracketEnd(text, at + 1);
      else if (char === ";") {
        statement(text.slice(from, at), from);
        from = ++at;
      } else if (char === "}") {
        statement(text.slice(from, at), from);
        at++;
        return;
      } else if (char === "{") {
        const head = text.slice(from, at).trim();
        const headLine = lines(from + Math.max(0, text.slice(from, at).search(/\S/)));
        if (depth >= DEEPEST) {
          at = from = bracketEnd(text, at);
          continue;
        }
        at++;
        depth++;
        const keyframes = /^@(?:-\w+-)?keyframes\s+["']?([^\s"'{]+)/.exec(head);
        if (keyframes) {
          const entry: CssKeyframes = { name: keyframes[1]!, line: headLine, conditions, declarations: [] };
          sheet.keyframes.push(entry);
          block([], conditions, entry, headLine);
        } else if (frames) block([], conditions, frames, headLine);
        else if (DESCEND.test(head)) block(selectors, [...conditions, head.replace(/\s+/g, " ")], null, headLine);
        else if (head.startsWith("@")) {
          // Fonts, pages, mixins and loops say nothing about elements.
          if (selectors.length > 0) own().opaque = true;
          block([], conditions, null, headLine);
        } else block(nest(selectors, head), conditions, null, headLine);
        depth--;
        from = at;
      } else at++;
    }
    statement(text.slice(from), from);
  };
  while (at < text.length) block([], [], null, 1);
  sheet.rules = sheet.rules.filter((rule) => rule.declarations.length > 0 || rule.opaque);
  return sheet;
}

function nest(parents: readonly string[], head: string): string[] {
  const own = splitOutside(head.replace(/\s+/g, " "), ",");
  if (parents.length === 0) return own.slice(0, MOST_SELECTORS);
  return parents.flatMap((parent) => own.map((part) => (part.includes("&") ? part.replaceAll("&", parent) : `${parent} ${part}`))).slice(0, MOST_SELECTORS);
}

export function bracketEnd(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i]!;
    if (char === '"' || char === "'" || char === "`") i = stringEnd(text, i) - 1;
    else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char) && --depth === 0) return i + 1;
  }
  return text.length;
}

export function lineFinder(text: string, firstLine: number): (index: number) => number {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (index) => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle]! <= index) low = middle;
      else high = middle - 1;
    }
    return firstLine + low;
  };
}
