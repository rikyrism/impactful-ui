import { iuiFormatColor, iuiTryParseColor } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import { IUI_IDENTITY, type IuiBox, type IuiMatrix, type IuiPoint, iuiMatrixApply, iuiMatrixApplyBox, iuiMatrixDecompose, iuiMatrixInvert, iuiMatrixMultiply } from "../core/matrix.ts";
import { readCss } from "../craft/css-reader.ts";
import { iuiCombinePaths } from "../vector/combine.ts";
import { IuiPath, iuiReadPath } from "../vector/path.ts";
import { iuiEllipsePath, iuiPolygonPath, iuiRectPath } from "../vector/shapes.ts";
import { IuiGroup, type IuiNode } from "./node.ts";
import { IuiImage, IuiPathShape } from "./shapes.ts";
import type { IuiGradientStop, IuiPaint } from "./surface.ts";
import { IuiText } from "./text.ts";

/** Element of a parsed file. */
interface Tag {
  name: string;
  attributes: Map<string, string>;
  children: (Tag | string)[];
}

/** Limits that keep a hostile file from eating all memory. */
const MOST_TAGS = 200_000;
const DEEPEST = 256;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (whole, hex: string, decimal: string, name: string) => {
    if (name) return ENTITIES[name] ?? whole;
    const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

/** Reads just as much XML as drawings use. Declared entities are never expanded. */
function readTags(source: string): Tag | null {
  const root: Tag = { name: "", attributes: new Map(), children: [] };
  const open: Tag[] = [root];
  let count = 0;
  let at = 0;
  while (at < source.length) {
    const next = source.indexOf("<", at);
    const text = source.slice(at, next < 0 ? source.length : next);
    if (text) open[open.length - 1]!.children.push(decode(text));
    if (next < 0) break;
    const skip = (start: string, end: string): boolean => {
      if (!source.startsWith(start, next)) return false;
      const close = source.indexOf(end, next + start.length);
      if (start === "<![CDATA[") open[open.length - 1]!.children.push(source.slice(next + 9, close < 0 ? source.length : close));
      at = close < 0 ? source.length : close + end.length;
      return true;
    };
    if (skip("<!--", "-->") || skip("<![CDATA[", "]]>") || skip("<?", "?>")) continue;
    if (source.startsWith("<!", next)) {
      // A document type may hold brackets of its own.
      const [bracket, end] = [source.indexOf("[", next), source.indexOf(">", next)];
      const close = bracket >= 0 && bracket < end ? source.indexOf("]", bracket) : next;
      const stop = source.indexOf(">", close < 0 ? source.length : close);
      at = stop < 0 ? source.length : stop + 1;
      continue;
    }
    const closing = /^<\/([\w:.-]+)\s*>/.exec(source.slice(next, next + 120));
    if (closing) {
      const index = open.findLastIndex((tag) => tag.name === closing[1]);
      if (index > 0) open.length = index;
      at = next + closing[0].length;
      continue;
    }
    const opening = /^<([A-Za-z_][\w:.-]*)/.exec(source.slice(next, next + 120));
    if (!opening) {
      at = next + 1;
      continue;
    }
    if (++count > MOST_TAGS) throw new IuiError("parse-failed", "the drawing has too many elements");
    const tag: Tag = { name: opening[1]!, attributes: new Map(), children: [] };
    at = next + opening[0].length;
    const pattern = /\s*(?:([^\s=>/"']+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'))?|(\/?>)|.)/gsy;
    pattern.lastIndex = at;
    let end = "";
    for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
      if (match[4]) {
        end = match[4];
        break;
      }
      if (match[1]) tag.attributes.set(match[1], decode(match[2] ?? match[3] ?? ""));
    }
    at = end ? pattern.lastIndex : source.length;
    open[open.length - 1]!.children.push(tag);
    if (end !== ">") continue;
    if (open.length > DEEPEST) throw new IuiError("parse-failed", "the drawing is nested too deeply");
    open.push(tag);
  }
  return tagsOf(root).find((tag) => local(tag) === "svg") ?? null;
}

const tagsOf = (tag: Tag): Tag[] => tag.children.filter((child): child is Tag => typeof child !== "string");
const local = ({ name }: Tag) => name.slice(name.indexOf(":") + 1);

/** Properties that inner elements take over from outer ones. */
const INHERITED = new Set(
  "fill fill-opacity fill-rule stroke stroke-opacity stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset color font-family font-size font-weight font-style letter-spacing text-anchor visibility clip-rule".split(" "),
);
const OWN = new Set("opacity display clip-path mask stop-color stop-opacity mix-blend-mode transform filter".split(" "));

type Look = Record<string, string>;

export interface IuiReadSvgOptions {
  /** What `currentColor` stands for. */
  color?: string;
  /**
   * Which pictures inside the file are kept. `data` allows only those written into the file,
   * `web` also addresses on the web, which tells their owner who is looking.
   */
  images?: "none" | "data" | "web";
}

export interface IuiSvgDrawing {
  /** Everything visible. Elements with an `id` are found with `node.find(id)`. */
  node: IuiGroup;
  width: number;
  height: number;
  /** What the file asks for and is not shown, each named once. */
  warnings: string[];
}

function lengthOf(text: string | undefined, whole: number, fallback = 0): number {
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(px|pt|pc|mm|cm|in|em|rem|ex|%)?\s*$/i.exec(text ?? "");
  if (!match) return fallback;
  const units: Record<string, number> = { pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, em: 16, rem: 16, ex: 8, "%": whole / 100 };
  return Number(match[1]) * (units[match[2]?.toLowerCase() ?? ""] ?? 1);
}

const numbersOf = (text: string | undefined): number[] => (text?.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? []).map(Number);

function matrixOf(text: string | undefined): IuiMatrix {
  let matrix: IuiMatrix = IUI_IDENTITY;
  for (const [, name, body] of (text ?? "").matchAll(/([a-z]+)\s*\(([^)]*)\)/gi)) {
    const n = numbersOf(body);
    const [a = 0, b = 0, c = 0] = n;
    const turn = (degrees: number): IuiMatrix => {
      const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
      return [cos, sin, -sin, cos, 0, 0];
    };
    const slant = (degrees: number) => Math.tan((degrees * Math.PI) / 180);
    const steps: Record<string, () => IuiMatrix> = {
      matrix: () => (n.length === 6 ? (n as unknown as IuiMatrix) : IUI_IDENTITY),
      translate: () => [1, 0, 0, 1, a, b],
      scale: () => [a, 0, 0, n.length > 1 ? b : a, 0, 0],
      rotate: () => iuiMatrixMultiply(iuiMatrixMultiply([1, 0, 0, 1, b, c], turn(a)), [1, 0, 0, 1, -b, -c]),
      skewX: () => [1, 0, slant(a), 1, 0, 0],
      skewY: () => [1, slant(a), 0, 1, 0, 0],
    };
    const step = steps[name!];
    if (step) matrix = iuiMatrixMultiply(matrix, step());
  }
  return matrix;
}

/** Scale and place that fit a view box into a frame. */
function fitBox(box: IuiBox, width: number, height: number, wish: string | undefined): IuiMatrix {
  if (!(box.width > 0 && box.height > 0)) return IUI_IDENTITY;
  const [sx, sy] = [width / box.width, height / box.height];
  if (/^\s*none/.test(wish ?? "")) return [sx, 0, 0, sy, -box.x * sx, -box.y * sy];
  const scale = /slice/.test(wish ?? "") ? Math.max(sx, sy) : Math.min(sx, sy);
  const place = (letter: "x" | "Y") => {
    const at = new RegExp(`${letter}(Min|Mid|Max)`).exec(wish ?? "")?.[1];
    return at === "Min" ? 0 : at === "Max" ? 1 : 0.5;
  };
  return [scale, 0, 0, scale, (width - box.width * scale) * place("x") - box.x * scale, (height - box.height * scale) * place("Y") - box.y * scale];
}

function movePaint(paint: IuiPaint, x: number, y: number): IuiPaint {
  if (typeof paint === "string") return paint;
  const move = (point: IuiPoint) => ({ x: point.x + x, y: point.y + y });
  if (paint.type === "linear") return { ...paint, from: move(paint.from), to: move(paint.to) };
  return { ...paint, center: move(paint.center), ...(paint.focus ? { focus: move(paint.focus) } : {}) };
}

class Reader {
  readonly warnings = new Set<string>();
  readonly #options: IuiReadSvgOptions;
  readonly #byId = new Map<string, Tag>();
  readonly #rules: { selector: string; weight: number; look: Look }[] = [];
  #copies = 0;

  constructor(root: Tag, options: IuiReadSvgOptions) {
    this.#options = options;
    const styles: string[] = [];
    const visit = (tag: Tag) => {
      const id = tag.attributes.get("id");
      if (id && !this.#byId.has(id)) this.#byId.set(id, tag);
      if (local(tag) === "style") styles.push(tag.children.filter((child) => typeof child === "string").join(""));
      for (const child of tagsOf(tag)) visit(child);
    };
    visit(root);
    for (const rule of styles.flatMap((css) => readCss(css).rules)) {
      const look = Object.fromEntries(rule.declarations.map(({ prop, value }) => [prop, value]));
      for (const selector of rule.selectors) {
        if (/^(?:\*|[\w-]+)?(?:[.#][\w-]+)*$/.test(selector.trim())) {
          this.#rules.push({ selector: selector.trim(), weight: (selector.match(/#/g)?.length ?? 0) * 100 + (selector.match(/\./g)?.length ?? 0) * 10 + (/^[\w-]/.test(selector.trim()) ? 1 : 0), look });
        } else this.warnings.add("some style rules");
      }
    }
    this.#rules.sort((a, b) => a.weight - b.weight);
  }

  look(tag: Tag, outer: Look): Look {
    const look: Look = {};
    for (const [name, value] of Object.entries(outer)) if (INHERITED.has(name)) look[name] = value;
    const put = (name: string, value: string) => {
      if (!INHERITED.has(name) && !OWN.has(name)) return;
      if (value.trim() !== "inherit") look[name] = value.trim();
      else if (outer[name] !== undefined) look[name] = outer[name];
    };
    for (const [name, value] of tag.attributes) if (name !== "transform") put(name, value);
    const [id, classes] = [tag.attributes.get("id"), (tag.attributes.get("class") ?? "").split(/\s+/)];
    for (const { selector, look: own } of this.#rules) {
      const [name] = /^[\w-]*/.exec(selector)!;
      const marks = selector.slice(selector[0] === "*" ? 1 : name.length).match(/[.#][\w-]+/g) ?? [];
      if (name && name !== local(tag)) continue;
      if (marks.every((mark) => (mark[0] === "#" ? mark.slice(1) === id : classes.includes(mark.slice(1))))) for (const [key, value] of Object.entries(own)) put(key, value);
    }
    for (const part of (tag.attributes.get("style") ?? "").split(";")) {
      const colon = part.indexOf(":");
      if (colon > 0) put(part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).replace(/\s*!important\s*$/, ""));
    }
    return look;
  }

  link(tag: Tag): Tag | null {
    const address = tag.attributes.get("href") ?? tag.attributes.get("xlink:href") ?? "";
    return address.startsWith("#") ? (this.#byId.get(address.slice(1)) ?? null) : null;
  }

  #reference(text: string | undefined): Tag | null {
    const id = /^url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(text ?? "")?.[1];
    return id === undefined ? null : (this.#byId.get(id) ?? null);
  }

  /** Colour or gradient, or `null` for none. */
  paint(text: string | undefined, look: Look, opacity: number, box: () => IuiBox | null): IuiPaint | null {
    const value = text ?? "";
    if (value === "" || value === "none") return null;
    const source = this.#reference(value);
    if (source) {
      const gradient = this.#gradient(source, box, opacity);
      if (gradient) return gradient;
      this.warnings.add(`${local(source)} paint`);
    }
    if (value.startsWith("url(")) return this.paint(value.slice(value.indexOf(")") + 1).trim(), look, opacity, box);
    return this.#color(value, look, opacity);
  }

  #color(text: string, look: Look, opacity: number): string | null {
    const named = /^currentcolor$/i.test(text) ? (look.color && !/^currentcolor$/i.test(look.color) ? look.color : (this.#options.color ?? "#000")) : text;
    const color = iuiTryParseColor(named);
    if (!color) {
      this.warnings.add(`the colour "${text.slice(0, 40)}"`);
      return null;
    }
    return iuiFormatColor({ ...color, a: color.a * opacity });
  }

  #gradient(tag: Tag, box: () => IuiBox | null, opacity: number): IuiPaint | null {
    const kind = local(tag);
    if (kind !== "linearGradient" && kind !== "radialGradient") return null;
    // Whatever is missing comes from the gradient that this one refers to.
    const line = [tag];
    for (let next = this.link(tag); next && !line.includes(next); next = this.link(next)) line.push(next);
    const read = (name: string) => line.find((one) => one.attributes.has(name))?.attributes.get(name);
    const holder = line.find((one) => tagsOf(one).some((child) => local(child) === "stop"));
    const stops = (holder ? tagsOf(holder) : []).filter((child) => local(child) === "stop").map((stop): IuiGradientStop => {
      const look = this.look(stop, {});
      return { at: lengthOf(stop.attributes.get("offset"), 1), color: this.#color(look["stop-color"] ?? "#000", look, lengthOf(look["stop-opacity"], 1, 1) * opacity) ?? "transparent" };
    });
    if (stops.length === 0) return null;
    if ((read("spreadMethod") ?? "pad") !== "pad") this.warnings.add("repeating gradients");
    const inBox = read("gradientUnits") !== "userSpaceOnUse";
    const area = inBox ? box() : null;
    if (inBox && !(area && area.width > 0 && area.height > 0)) return stops[stops.length - 1]!.color;
    const place = iuiMatrixMultiply(area ? [area.width, 0, 0, area.height, area.x, area.y] : IUI_IDENTITY, matrixOf(read("gradientTransform")));
    const at = (x: string, y: string, standard: [number, number]): IuiPoint => ({ x: lengthOf(read(x), 1, standard[0]), y: lengthOf(read(y), 1, standard[1]) });
    const [a, b, c, d] = place;
    if (kind === "linearGradient") {
      const [from, to] = [at("x1", "y1", [0, 0]), at("x2", "y2", [1, 0])];
      const start = iuiMatrixApply(place, from);
      // The bands stay across the line only if it is laid square to them after being stretched.
      const [nx, ny] = [-(to.y - from.y), to.x - from.x];
      const [bx, by] = [a * nx + c * ny, b * nx + d * ny];
      const end = iuiMatrixApply(place, to);
      const size = bx * bx + by * by;
      const drift = size > 0 ? ((end.x - start.x) * bx + (end.y - start.y) * by) / size : 0;
      return { type: "linear", from: start, to: { x: end.x - bx * drift, y: end.y - by * drift }, stops };
    }
    const center = at("cx", "cy", [0.5, 0.5]);
    const radius = lengthOf(read("r"), 1, 0.5);
    const [wide, high] = [Math.hypot(a, b), Math.hypot(c, d)];
    if (Math.abs(wide - high) > 0.05 * Math.max(wide, high)) this.warnings.add("stretched radial gradients");
    const focus = read("fx") === undefined && read("fy") === undefined ? undefined : iuiMatrixApply(place, at("fx", "fy", [center.x, center.y]));
    return { type: "radial", center: iuiMatrixApply(place, center), radius: radius * Math.sqrt(Math.abs(a * d - b * c)), stops, ...(focus ? { focus } : {}) };
  }

  outline(tag: Tag, frame: IuiBox): IuiPath | null {
    const get = (name: string, whole: number, fallback = 0) => lengthOf(tag.attributes.get(name), whole, fallback);
    const both = Math.hypot(frame.width, frame.height) / Math.SQRT2;
    switch (local(tag)) {
      case "path": {
        const { path, error } = iuiReadPath(tag.attributes.get("d") ?? "");
        if (error) this.warnings.add("broken path data");
        return path;
      }
      case "rect": {
        const [width, height] = [get("width", frame.width), get("height", frame.height)];
        if (!(width > 0 && height > 0)) return new IuiPath();
        const [rx, ry] = [tag.attributes.has("rx") ? get("rx", frame.width) : get("ry", frame.height), tag.attributes.has("ry") ? get("ry", frame.height) : get("rx", frame.width)];
        const [x, y] = [get("x", frame.width), get("y", frame.height)];
        if (rx <= 0 || ry <= 0) return iuiRectPath({ x, y, width, height });
        // Elliptic corners are round ones, stretched.
        const [cx, cy] = [Math.min(rx, width / 2), Math.min(ry, height / 2)];
        return iuiRectPath({ x: 0, y: 0, width, height: (height * cx) / cy }, cx).transform([1, 0, 0, cy / cx, x, y]);
      }
      case "circle":
      case "ellipse": {
        const r = get("r", both);
        const [rx, ry] = local(tag) === "circle" ? [r, r] : [get("rx", frame.width), get("ry", frame.height)];
        return rx > 0 && ry > 0 ? iuiEllipsePath(get("cx", frame.width), get("cy", frame.height), rx, ry) : new IuiPath();
      }
      case "line":
        return iuiPolygonPath([{ x: get("x1", frame.width), y: get("y1", frame.height) }, { x: get("x2", frame.width), y: get("y2", frame.height) }], { closed: false });
      case "polyline":
      case "polygon": {
        const n = numbersOf(tag.attributes.get("points"));
        const points = Array.from({ length: n.length >> 1 }, (_, i) => ({ x: n[i * 2]!, y: n[i * 2 + 1]! }));
        return points.length < 2 ? new IuiPath() : iuiPolygonPath(points, { closed: local(tag) === "polygon" });
      }
      default:
        return null;
    }
  }

  #clip(tag: Tag, outer: Look, frame: IuiBox, box: () => IuiBox | null): IuiPath | null {
    const area = tag.attributes.get("clipPathUnits") === "objectBoundingBox" ? box() : null;
    const collect = (holder: Tag, matrix: IuiMatrix, depth: number): IuiPath[] =>
      tagsOf(holder).flatMap((child) => {
        const place = iuiMatrixMultiply(matrix, matrixOf(child.attributes.get("transform")));
        if (local(child) === "use" && depth < 4) {
          const target = this.link(child);
          if (!target) return [];
          const moved: IuiMatrix = iuiMatrixMultiply(place, [1, 0, 0, 1, lengthOf(child.attributes.get("x"), frame.width), lengthOf(child.attributes.get("y"), frame.height)]);
          return collect({ name: "g", attributes: new Map(), children: [target] }, moved, depth + 1);
        }
        const path = this.outline(child, frame);
        if (!path && !/^(?:title|desc)$/.test(local(child))) this.warnings.add(`${local(child)} inside a clip path`);
        if (!path || path.isEmpty) return [];
        const rule = this.look(child, outer)["clip-rule"] === "evenodd" ? "evenodd" : "nonzero";
        return [(rule === "evenodd" ? iuiCombinePaths("union", [path], { rule }) : path).transform(place)];
      });
    const start = iuiMatrixMultiply(area ? [area.width, 0, 0, area.height, area.x, area.y] : IUI_IDENTITY, matrixOf(tag.attributes.get("transform")));
    const paths = collect(tag, start, 0);
    return paths.length > 1 ? iuiCombinePaths("union", paths) : (paths[0] ?? new IuiPath());
  }

  /** Turns one element and everything in it into nodes. */
  read(tag: Tag, outer: Look, frame: IuiBox, trail: readonly Tag[]): IuiNode | null {
    const kind = local(tag);
    if (/^(?:defs|title|desc|metadata|style|symbol|clipPath|mask|marker|linearGradient|radialGradient|pattern|filter|namedview)$/.test(kind) && !(kind === "symbol" && trail.length > 0 && local(trail[trail.length - 1]!) === "use")) return null;
    const look = this.look(tag, outer);
    if (look.display === "none" || trail.length > DEEPEST) return null;
    const node = this.#content(tag, kind, look, frame, trail);
    if (!node) return null;
    const box = () => node.bounds();
    let placed: IuiNode = node;
    const matrix = matrixOf(tag.attributes.get("transform"));
    const opacity = Math.min(1, Math.max(0, lengthOf(look.opacity, 1, 1)));
    const cut = this.#reference(look["clip-path"]);
    const cover = this.#reference(look.mask);
    const isMoved = matrix.some((value, i) => value !== IUI_IDENTITY[i]);
    // What moves already, such as a nested drawing, needs a group around it.
    if ((isMoved || cut || cover) && node.matrix.some((value, i) => value !== IUI_IDENTITY[i])) placed = new IuiGroup({ children: [node] });
    if (cut && local(cut) === "clipPath") placed.clip = this.#clip(cut, look, frame, box);
    if (cover && local(cover) === "mask" && !trail.includes(cover)) {
      const content = this.group(tagsOf(cover), this.look(cover, {}), frame, [...trail, cover]);
      const area = cover.attributes.get("maskContentUnits") === "objectBoundingBox" ? box() : null;
      if (area) content.assign({ x: area.x, y: area.y, scaleX: area.width, scaleY: area.height });
      placed.mask = content;
      placed.maskMode = "luma";
    }
    if (look.filter && look.filter !== "none") this.warnings.add("filters");
    if (/^(?:multiply|screen|overlay|darken|lighten|color-dodge|color-burn|hard-light|soft-light|difference|exclusion)$/.test(look["mix-blend-mode"] ?? "")) placed.blend = look["mix-blend-mode"] as IuiNode["blend"];
    if (isMoved) placed.assign(iuiMatrixDecompose(matrix));
    placed.opacity = opacity;
    placed.name = tag.attributes.get("id") ?? "";
    const title = tagsOf(tag).find((child) => local(child) === "title");
    placed.label = tag.attributes.get("aria-label") ?? (title && kind !== "svg" ? title.children.filter((child) => typeof child === "string").join("").trim() : "");
    return placed;
  }

  group(tags: readonly Tag[], look: Look, frame: IuiBox, trail: readonly Tag[]): IuiGroup {
    const nodes = tags.map((tag) => this.read(tag, look, frame, trail)).filter((node) => node !== null);
    return new IuiGroup({ children: nodes });
  }

  /** Part of a drawing with a coordinate system of its own. */
  frame(tag: Tag, look: Look, place: IuiBox, trail: readonly Tag[]): IuiGroup {
    const [x = 0, y = 0, width = 0, height = 0] = numbersOf(tag.attributes.get("viewBox"));
    const view = width > 0 && height > 0 ? { x, y, width, height } : null;
    const inner = this.group(tagsOf(tag), look, view ?? { x: 0, y: 0, width: place.width, height: place.height }, trail);
    const matrix = view ? fitBox(view, place.width, place.height, tag.attributes.get("preserveAspectRatio")) : IUI_IDENTITY;
    const whole = iuiMatrixMultiply([1, 0, 0, 1, place.x, place.y], matrix);
    inner.assign(iuiMatrixDecompose(whole));
    // A drawing ends at its frame.
    const shown = iuiMatrixInvert(whole);
    if (shown && tag.attributes.get("overflow") !== "visible" && !/overflow\s*:\s*visible/.test(tag.attributes.get("style") ?? "")) inner.clip = iuiRectPath(iuiMatrixApplyBox(shown, place));
    return inner;
  }

  #content(tag: Tag, kind: string, look: Look, frame: IuiBox, trail: readonly Tag[]): IuiNode | null {
    const get = (name: string, whole: number, fallback = 0) => lengthOf(tag.attributes.get(name), whole, fallback);
    const place = () => ({ x: get("x", frame.width), y: get("y", frame.height), width: get("width", frame.width, frame.width), height: get("height", frame.height, frame.height) });
    if (kind === "g" || kind === "a" || kind === "switch") return this.group(tagsOf(tag), look, frame, [...trail, tag]);
    if (kind === "svg" || kind === "symbol") return this.frame(tag, look, place(), [...trail, tag]);
    if (kind === "use") {
      const target = this.link(tag);
      if (!target || trail.includes(target)) return null;
      if (++this.#copies > 20_000) throw new IuiError("parse-failed", "the drawing repeats its parts too often");
      const sized = local(target) === "symbol" || local(target) === "svg";
      const source = sized ? { ...target, attributes: new Map([...target.attributes, ...["width", "height"].flatMap((name) => (tag.attributes.has(name) ? [[name, tag.attributes.get(name)!] as const] : []))]) } : target;
      const node = this.read(source, look, frame, [...trail, target, tag]);
      return node && new IuiGroup({ x: get("x", frame.width), y: get("y", frame.height), children: [node] });
    }
    if (kind === "text") return this.#text(tag, look, frame);
    if (kind === "image") {
      const address = (tag.attributes.get("href") ?? tag.attributes.get("xlink:href") ?? "").trim();
      const { images = "data" } = this.#options;
      const isData = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp)[;,]/i.test(address);
      if (images === "none" || !(isData || (images === "web" && /^https?:\/\//i.test(address)))) {
        this.warnings.add("pictures");
        return null;
      }
      return new IuiImage({ source: address, ...place() });
    }
    const path = this.outline(tag, frame);
    if (!path) {
      this.warnings.add(/^(?:script|foreignObject|animate|set|animateTransform|animateMotion)$/.test(kind) ? `${kind} elements` : `"${kind.slice(0, 40)}" elements`);
      return null;
    }
    if (path.isEmpty || look.visibility === "hidden") return null;
    const box = () => path.bounds();
    const share = (name: string) => Math.min(1, Math.max(0, lengthOf(look[name], 1, 1)));
    const width = lengthOf(look["stroke-width"], Math.hypot(frame.width, frame.height) / Math.SQRT2, 1);
    const dash = look["stroke-dasharray"] && look["stroke-dasharray"] !== "none" ? numbersOf(look["stroke-dasharray"]) : null;
    if (tag.attributes.has("marker-end") || tag.attributes.has("marker-start")) this.warnings.add("markers");
    return new IuiPathShape({
      path,
      fill: kind === "line" ? null : this.paint(look.fill ?? "#000", look, share("fill-opacity"), box),
      fillRule: look["fill-rule"] === "evenodd" ? "evenodd" : "nonzero",
      stroke: width > 0 ? this.paint(look.stroke, look, share("stroke-opacity"), box) : null,
      strokeWidth: Math.max(0, width),
      cap: oneOf(look["stroke-linecap"], ["butt", "round", "square"]),
      join: oneOf(look["stroke-linejoin"], ["miter", "round", "bevel"]),
      miterLimit: lengthOf(look["stroke-miterlimit"], 1, 4),
      dash: dash && dash.some((length) => length > 0) ? dash : null,
      dashOffset: lengthOf(look["stroke-dashoffset"], 1),
    });
  }

  #text(tag: Tag, look: Look, frame: IuiBox): IuiNode | null {
    const lines: IuiText[] = [];
    let [x, y] = [0, 0];
    const walk = (holder: Tag, outer: Look, isRoot: boolean) => {
      const own = isRoot ? outer : this.look(holder, outer);
      if (own.display === "none" || own.visibility === "hidden") return;
      const [px, py] = [holder.attributes.get("x"), holder.attributes.get("y")];
      if (px !== undefined) x = lengthOf(px.split(/[\s,]+/)[0], frame.width);
      if (py !== undefined) y = lengthOf(py.split(/[\s,]+/)[0], frame.height);
      const size = lengthOf(own["font-size"], 16, 16);
      const step = (name: string) => {
        const text = holder.attributes.get(name);
        return text === undefined ? 0 : /em\s*$/.test(text) ? Number.parseFloat(text) * size || 0 : lengthOf(text, frame.width);
      };
      x += step("dx");
      y += step("dy");
      for (const child of holder.children) {
        if (typeof child !== "string") {
          if (local(child) === "tspan" || local(child) === "a") walk(child, own, false);
          else if (local(child) !== "title") this.warnings.add(`${local(child)} inside text`);
          continue;
        }
        const words = child.replace(/\s+/g, " ");
        const text = lines.length === 0 || holder.attributes.has("x") ? words.trimStart() : words;
        if (text.trim() === "") continue;
        const anchor = own["text-anchor"];
        const weight = own["font-weight"] === "bold" ? 700 : lengthOf(own["font-weight"], 1, 400);
        const line = new IuiText({
          text: text.trimEnd(),
          x,
          y,
          size,
          font: own["font-family"] ?? "sans-serif",
          weight,
          italic: /italic|oblique/.test(own["font-style"] ?? ""),
          letterSpacing: lengthOf(own["letter-spacing"], size),
          align: anchor === "middle" ? "center" : anchor === "end" ? "right" : "left",
        });
        const paint = this.paint(own.fill ?? "#000", own, Math.min(1, Math.max(0, lengthOf(own["fill-opacity"], 1, 1))), () => line.bounds());
        if (!paint) continue;
        line.fill = movePaint(paint, -line.x, -line.y);
        lines.push(line);
        if (line.align === "left") x += line.lines[0]!.width + (/\s$/.test(text) ? size * 0.27 : 0);
      }
    };
    walk(tag, look, true);
    return lines.length === 0 ? null : lines.length === 1 ? lines[0]! : new IuiGroup({ children: lines });
  }
}

const oneOf = <T extends string>(text: string | undefined, names: readonly [T, ...T[]]): T => (names.includes(text as T) ? (text as T) : names[0]);

/**
 * Reads a whole SVG file into nodes, on a page or on a server. It takes over what it knows and
 * nothing else: scripts, event handlers, foreign content and outside addresses never get
 * through, so files from strangers are safe to show. `warnings` tells what was left out.
 */
export function iuiReadSvg(source: string, options: IuiReadSvgOptions = {}): IuiSvgDrawing {
  const root = readTags(source);
  if (!root) throw new IuiError("parse-failed", "there is no svg element in this text");
  const reader = new Reader(root, options);
  const [, , boxWidth = 0, boxHeight = 0] = numbersOf(root.attributes.get("viewBox"));
  const size = (name: "width" | "height", whole: number, standard: number) => {
    const text = root.attributes.get(name);
    const value = text === undefined || /%\s*$/.test(text) ? 0 : lengthOf(text, whole);
    return value > 0 ? value : standard;
  };
  let [width, height] = [size("width", boxWidth, 0), size("height", boxHeight, 0)];
  // One given side and the view box tell the other one.
  if (!width) width = height && boxHeight > 0 ? (height * boxWidth) / boxHeight : boxWidth || 300;
  if (!height) height = boxWidth > 0 ? (width * boxHeight) / boxWidth : boxHeight || 150;
  const node = reader.frame(root, reader.look(root, {}), { x: 0, y: 0, width, height }, [root]);
  return { node, width, height, warnings: [...reader.warnings] };
}
