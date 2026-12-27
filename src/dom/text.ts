import { IuiError } from "../core/errors.ts";
import { iuiOwned } from "../core/scope.ts";
import { iuiGraphemes } from "../scene2d/text.ts";

export interface IuiSplitText {
  /** One element per word or letter, in reading order. */
  readonly parts: HTMLElement[];
  /** Parts grouped by the line they stand on right now. */
  lines(): HTMLElement[][];
  /** Puts the original content back. */
  revert(): void;
}

/** Letters of these scripts join or stack, so cutting between them would break the words. */
const JOINED = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Mongolian}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Thai}\p{Script=Lao}\p{Script=Javanese}\p{Script=Balinese}]/u;

/** Cuts text into words with their spaces kept apart. */
export function iuiWordsOf(text: string): string[] {
  return text.match(/\s+|\S+/gu) ?? [];
}

/** Text as it is heard: a line break or a block in between separates words like a space does. */
function readAloud(node: Node): string {
  if (node.nodeType === 3) return (node as Text).data;
  if (node.nodeType !== 1 || /^(?:script|style)$/i.test(node.nodeName)) return "";
  const text = [...node.childNodes].map(readAloud).join("");
  return node.nodeName === "BR" || !/^(?:inline|contents|none)/.test(getComputedStyle(node as Element).display) ? ` ${text} ` : text;
}

/**
 * Wraps words or letters in elements, so they can be animated one by one. Links and
 * emphasis inside stay in place. Screen readers still hear one text instead of pieces.
 */
export function iuiSplitText(element: HTMLElement, by: "word" | "letter" = "word"): IuiSplitText {
  if (element.dataset.iuiSplit !== undefined) throw new IuiError("invalid-state", "this element is already split; revert it first");
  const page = element.ownerDocument;
  const parts: HTMLElement[] = [];
  const undo: (() => void)[] = [];
  const spokenText = readAloud(element).replace(/\s+/g, " ").trim();
  const piece = (text: string, kind: string) => {
    const span = page.createElement("span");
    span.style.display = "inline-block";
    span.style.whiteSpace = "pre";
    span.dataset.iuiPart = kind;
    span.textContent = text;
    return span;
  };
  const cut = (text: Text) => {
    const pieces = iuiWordsOf(text.data).map((word): Node => {
      if (/^\s/.test(word)) return page.createTextNode(word);
      if (by === "word" || JOINED.test(word)) {
        const part = piece(word, "word");
        parts.push(part);
        return part;
      }
      // Letters stay inside their word, otherwise lines could break within it.
      const holder = piece("", "holder");
      for (const letter of iuiGraphemes(word)) {
        const part = piece(letter, "letter");
        parts.push(part);
        holder.append(part);
      }
      return holder;
    });
    if (pieces.length === 0) return;
    // The text nodes are kept, so that whoever made them finds them again after a revert.
    text.replaceWith(...pieces);
    undo.push(() => {
      (pieces[0] as ChildNode).before(text);
      for (const node of pieces) (node as ChildNode).remove();
    });
  };
  const collect = (node: Node): Text[] =>
    [...node.childNodes].flatMap((child) => {
      if (child.nodeType === 3) return [child as Text];
      return child.nodeType === 1 && !/^(?:script|style|svg|math|textarea)$/i.test(child.nodeName) ? collect(child) : [];
    });
  for (const text of collect(element)) cut(text);
  if (!element.querySelector("a, button, input, select, textarea, [tabindex]")) {
    // Reading the pieces one by one would sound like spelling.
    const visual = page.createElement("span");
    visual.setAttribute("aria-hidden", "true");
    visual.append(...element.childNodes);
    const spoken = page.createElement("span");
    spoken.textContent = spokenText;
    Object.assign(spoken.style, { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" });
    element.append(spoken, visual);
    undo.push(() => {
      element.append(...visual.childNodes);
      spoken.remove();
      visual.remove();
    });
  }
  element.dataset.iuiSplit = by;
  const revert = iuiOwned(() => {
    for (const step of undo.splice(0).reverse()) step();
    delete element.dataset.iuiSplit;
  });
  return {
    parts,
    lines() {
      const lines: { top: number; bottom: number; parts: HTMLElement[] }[] = [];
      for (const part of parts) {
        const [top, height] = [part.offsetTop, part.offsetHeight];
        const line = lines[lines.length - 1];
        const middle = top + height / 2;
        if (line && middle > line.top && middle < line.bottom) line.parts.push(part);
        else lines.push({ top, bottom: top + height, parts: [part] });
      }
      return lines.map((line) => line.parts);
    },
    revert,
  };
}
