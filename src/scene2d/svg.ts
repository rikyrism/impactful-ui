import { iuiPngAddress } from "../export/png.ts";
import { iuiFormatColor, iuiTryParseColor } from "../core/color.ts";
import { IuiError } from "../core/errors.ts";
import { iuiRound } from "../core/math.ts";
import { type IuiBox, type IuiMatrix, iuiMatrixMultiply } from "../core/matrix.ts";
import type { IuiPath } from "../vector/path.ts";
import { type IuiFilter, iuiActiveFilters } from "./filter.ts";
import {
  type IuiAccess,
  type IuiFillRule,
  type IuiGroupState,
  type IuiImagePiece,
  type IuiImageSource,
  type IuiPaint,
  type IuiStroke,
  type IuiSurface,
  type IuiTextRun,
  iuiCleanStops,
  iuiIsBlank,
  iuiSettlePaint,
} from "./surface.ts";

type Attributes = Record<string, string | number | undefined>;

/** Plain description of an SVG element, good for text output and for updating a live page. */
export interface IuiSvgNode {
  tag: string;
  attributes: Record<string, string>;
  children: (IuiSvgNode | string)[];
}

/** States of a node as attributes. Names that are none are left out. */
export function iuiAriaAttributes({ aria }: Pick<IuiAccess, "aria">): Record<string, string> {
  return Object.fromEntries(Object.entries(aria).flatMap(([name, value]) => (/^[a-z]+$/.test(name) ? [[`aria-${name}`, String(value)]] : [])));
}

/** Rounded for the eye, but tiny values keep their first digits, since a group may enlarge them again. */
function short(value: number, digits: number): string {
  const size = Math.abs(value);
  if (size < 1e-12) return "0";
  return String(size < 10 ** (2 - digits) ? Number(value.toPrecision(4)) : iuiRound(value, digits));
}

const node = (tag: string, attributes: Attributes = {}, children: IuiSvgNode["children"] = []): IuiSvgNode => {
  const clean: Record<string, string> = {};
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined) clean[name] = typeof value === "number" ? short(value, 4) : value;
  }
  return { tag, attributes: clean, children };
};

const matrixText = (matrix: IuiMatrix) => `matrix(${matrix.map((value) => short(value, 6)).join(" ")})`;

/** Area large enough for whatever a drawing holds. */
const FLOOD = { x: "-10000", y: "-10000", width: "30000", height: "30000" };

function filterStep(filter: IuiFilter): IuiSvgNode {
  if (filter.type === "blur") return node("feGaussianBlur", { stdDeviation: filter.radiusY === undefined ? filter.radius : `${iuiRound(filter.radius, 4)} ${iuiRound(filter.radiusY, 4)}` });
  if (filter.type === "color") return node("feColorMatrix", { type: "matrix", values: [...filter.matrix, 0, 0, 0, 1, 0].map((value) => iuiRound(value, 5)).join(" ") });
  const { x, y, blur, color } = filter;
  return node("feDropShadow", { dx: x, dy: y, stdDeviation: blur / 2, ...colorAttributes("flood-color", "flood-opacity", color) });
}

export class IuiSvgSurface implements IuiSurface {
  #prefix: string;
  #defs = new Map<string, IuiSvgNode>();
  #root: IuiSvgNode = node("g");
  #stack: { parent: IuiSvgNode; group: IuiSvgNode }[] = [];
  #current = this.#root;
  /** Enlargement at every level, which decides how exact path data has to be. */
  #zooms = [1];
  #focus: ((access: IuiAccess) => string) | undefined;
  #described = false;
  #images = new Map<IuiImageSource, string>();
  /** Ids of pictures that are shown in pieces. */
  #pieces = new Map<string, string>();

  /**
   * `prefix` keeps ids apart when a page holds several drawings. `focus` makes nodes reachable
   * by keyboard and gives each a name to be found by, which only makes sense on a live page.
   */
  constructor(prefix = "iui", options: { focus?: (access: IuiAccess) => string } = {}) {
    this.#prefix = prefix;
    this.#focus = options.focus;
  }

  push(state: IuiGroupState): void {
    const { matrix, opacity = 1, blend = "normal", clip, mask } = state;
    const attributes: Attributes = {};
    if (opacity < 1) attributes.opacity = Math.max(0, opacity);
    if (blend !== "normal") attributes.style = `mix-blend-mode:${blend === "add" ? "plus-lighter" : blend}`;
    if (state.access) {
      const { access } = state;
      this.#described = true;
      Object.assign(attributes, { role: access.role, "aria-label": access.label }, iuiAriaAttributes(access));
      if (this.#focus) Object.assign(attributes, { "data-iui-node": this.#focus(access) }, access.focusable ? { tabindex: "0" } : {});
    }
    const outer = node("g", attributes);
    const inner = matrix ? node("g", { transform: matrixText(matrix) }) : outer;
    if (clip) {
      const shape = node("path", { d: this.#data(clip.path) || "M0 0", "clip-rule": clip.rule });
      inner.attributes["clip-path"] = this.#define(node("clipPath", {}, [shape]));
    }
    const filters = iuiActiveFilters(state.filters);
    if (filters.length > 0) inner.attributes.filter = this.#define(node("filter", { filterUnits: "userSpaceOnUse", ...FLOOD, "color-interpolation-filters": "sRGB" }, filters.map(filterStep)));
    if (mask) {
      const cover = new IuiSvgSurface(`${this.#prefix}-m${this.#defs.size}`);
      cover.#zooms = [this.#zooms[this.#zooms.length - 1]!];
      mask.draw(cover);
      const inverse = mask.mode.startsWith("inverse");
      const content = cover.#root.children;
      const luma = mask.mode.endsWith("luma");
      for (const [key, value] of cover.#defs) this.#defs.set(`${cover.#prefix}/${key}`, value);
      const flipped = luma
        ? node("g", { style: "filter:invert(1)" }, content)
        : node("g", { style: "filter:brightness(0)" }, content);
      const children = inverse ? [node("rect", { ...FLOOD, fill: "#fff" }), flipped] : content;
      inner.attributes.mask = this.#define(
        node(
          "mask",
          { maskUnits: "userSpaceOnUse", ...FLOOD, style: `mask-type:${luma || inverse ? "luminance" : "alpha"}` },
          children,
        ),
      );
    }
    if (inner !== outer) outer.children.push(inner);
    this.#current.children.push(outer);
    const [a, b, c, d] = matrix ?? [1, 0, 0, 1];
    this.#zooms.push(this.#zooms[this.#zooms.length - 1]! * Math.max(Math.hypot(a, b), Math.hypot(c, d)));
    this.#stack.push({ parent: this.#current, group: inner });
    this.#current = inner;
  }

  pop(): void {
    const frame = this.#stack.pop();
    if (!frame) throw new IuiError("invalid-state", "pop() without a matching push()");
    this.#current = frame.parent;
    this.#zooms.pop();
  }

  #data(path: IuiPath): string {
    const zoom = this.#zooms[this.#zooms.length - 1]!;
    return path.toString(3 + Math.min(9, Math.max(0, Math.ceil(Math.log10(zoom || 1)))));
  }

  fill(path: IuiPath, paint: IuiPaint, rule: IuiFillRule = "nonzero"): void {
    if (path.isEmpty) return;
    const attributes: Attributes = { d: this.#data(path), ...this.#paint("fill", paint) };
    if (rule === "evenodd") attributes["fill-rule"] = rule;
    this.#current.children.push(node("path", attributes));
  }

  stroke(path: IuiPath, stroke: IuiStroke): void {
    if (path.isEmpty || !(stroke.width > 0)) return;
    const dash = (stroke.dash ?? []).map((length) => Math.max(0, length));
    const attributes: Attributes = {
      d: this.#data(path),
      fill: "none",
      ...this.#paint("stroke", stroke.paint),
      "stroke-width": stroke.width,
    };
    if (stroke.cap && stroke.cap !== "butt") attributes["stroke-linecap"] = stroke.cap;
    if (stroke.join && stroke.join !== "miter") attributes["stroke-linejoin"] = stroke.join;
    if (stroke.miterLimit !== undefined) attributes["stroke-miterlimit"] = stroke.miterLimit;
    if (dash.some((length) => length > 0)) {
      attributes["stroke-dasharray"] = dash.map((length) => iuiRound(length, 4)).join(" ");
      if (stroke.dashOffset) attributes["stroke-dashoffset"] = stroke.dashOffset;
    }
    this.#current.children.push(node("path", attributes));
  }

  text(run: IuiTextRun): void {
    if (run.text === "") return;
    const attributes: Attributes = {
      x: run.x,
      y: run.y,
      "font-family": run.font.family,
      "font-size": run.font.size,
      ...this.#paint("fill", run.paint),
      style: "white-space:pre",
    };
    if (run.font.weight !== undefined && run.font.weight !== 400) attributes["font-weight"] = run.font.weight;
    if (run.font.italic) attributes["font-style"] = "italic";
    if (run.letterSpacing) attributes["letter-spacing"] = run.letterSpacing;
    this.#current.children.push(node("text", attributes, [run.text]));
  }

  image(source: IuiImageSource, box: IuiBox, piece?: IuiImagePiece): void {
    const href = this.#images.get(source) ?? imageAddress(source);
    this.#images.set(source, href);
    if (!href || !isSafeImage(href)) return;
    if (!piece) {
      this.#current.children.push(node("image", { href, x: box.x, y: box.y, width: box.width, height: box.height, preserveAspectRatio: "none" }));
      return;
    }
    // Written down once with sides of one, however many pieces are shown.
    let id = this.#pieces.get(href);
    if (id === undefined) {
      id = this.#define(node("image", { href, width: 1, height: 1, preserveAspectRatio: "none" })).slice(5, -1);
      this.#pieces.set(href, id);
    }
    const placed = iuiMatrixMultiply(piece.matrix, [box.width, 0, 0, box.height, box.x, box.y]);
    const cut = this.#define(node("clipPath", {}, [node("path", { d: this.#data(piece.within) || "M0 0" })]));
    this.#current.children.push(node("g", { "clip-path": cut }, [node("use", { href: `#${id}`, transform: matrixText(placed) })]));
  }

  /** The finished drawing. */
  toNode(width: number, height: number, options: { title?: string; background?: string } = {}): IuiSvgNode {
    const children: IuiSvgNode[] = [];
    if (options.title) children.push(node("title", {}, [options.title]));
    if (this.#defs.size > 0) children.push(node("defs", {}, [...this.#defs.values()]));
    if (options.background) children.push(node("rect", { width, height, ...this.#paint("fill", options.background) }));
    children.push(...(this.#root.children as IuiSvgNode[]));
    const attributes: Attributes = {
      xmlns: "http://www.w3.org/2000/svg",
      width,
      height,
      viewBox: `0 0 ${iuiRound(width, 4)} ${iuiRound(height, 4)}`,
    };
    // Whatever is inside a picture is left out by screen readers, so described content needs another role.
    if (options.title || this.#described) attributes.role = this.#described ? "group" : "img";
    return node("svg", attributes, children);
  }

  #define(definition: IuiSvgNode): string {
    const key = iuiSvgToString(definition);
    let known = this.#defs.get(key);
    if (!known) {
      known = { ...definition, attributes: { id: `${this.#prefix}-${this.#defs.size}`, ...definition.attributes } };
      this.#defs.set(key, known);
    }
    return `url(#${known.attributes.id})`;
  }

  #paint(kind: "fill" | "stroke", given: IuiPaint): Attributes {
    const paint = iuiSettlePaint(given);
    if (typeof paint === "string") return colorAttributes(kind, `${kind}-opacity`, paint);
    const stops = iuiCleanStops(paint.stops).map(({ at, color }) =>
      node("stop", { offset: at, ...colorAttributes("stop-color", "stop-opacity", color) }),
    );
    const gradient =
      paint.type === "linear"
        ? node("linearGradient", { gradientUnits: "userSpaceOnUse", x1: paint.from.x, y1: paint.from.y, x2: paint.to.x, y2: paint.to.y }, stops)
        : node(
            "radialGradient",
            {
              gradientUnits: "userSpaceOnUse",
              cx: paint.center.x,
              cy: paint.center.y,
              r: paint.radius,
              fx: paint.focus?.x,
              fy: paint.focus?.y,
            },
            stops,
          );
    return { [kind]: this.#define(gradient) };
  }
}

/** Older SVG readers know no alpha inside colours, so it goes into its own attribute. */
function colorAttributes(name: string, alphaName: string, color: string): Attributes {
  const parsed = iuiTryParseColor(color);
  if (!parsed) return { [name]: color };
  const attributes: Attributes = { [name]: iuiFormatColor({ ...parsed, a: 1 }) };
  if (parsed.a < 1) attributes[alphaName] = parsed.a;
  return attributes;
}

/** Address of any image. Pixels and canvases are written into the drawing itself. */
function imageAddress(source: IuiImageSource): string {
  if (typeof source === "string") return source;
  if (iuiIsBlank(source)) return "";
  if ("data" in source && source.data instanceof Uint8ClampedArray) return iuiPngAddress({ width: source.width, height: source.height, data: source.data });
  if ("currentSrc" in source) return source.currentSrc || (source as HTMLImageElement).src;
  // Reading a canvas fails when it holds pictures from another site.
  try {
    return "toDataURL" in source ? source.toDataURL() : "";
  } catch {
    return "";
  }
}

function isSafeImage(address: string): boolean {
  const scheme = /^\s*([a-z][a-z0-9+.-]*):/i.exec(address)?.[1]?.toLowerCase();
  if (scheme === undefined || scheme === "http" || scheme === "https" || scheme === "blob") return true;
  return scheme === "data" && /^\s*data:image\/(?:png|jpeg|gif|webp|avif|bmp)[;,]/i.test(address);
}

/** Characters that no XML file may contain, not even escaped. */
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

const escape = (text: string) =>
  text.replace(FORBIDDEN, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function iuiSvgToString({ tag, attributes, children }: IuiSvgNode): string {
  const text = Object.entries(attributes)
    .map(([name, value]) => ` ${name}="${escape(value)}"`)
    .join("");
  if (children.length === 0) return `<${tag}${text}/>`;
  return `<${tag}${text}>${children.map((child) => (typeof child === "string" ? escape(child) : iuiSvgToString(child))).join("")}</${tag}>`;
}

/** Brings a live element in line with a description, touching only what differs. Its own `style` belongs to the page. */
export function iuiPatchSvg(element: Element, wanted: IuiSvgNode): void {
  patch(element, wanted, true);
}

function patch(element: Element, wanted: IuiSvgNode, isRoot: boolean): void {
  for (const name of element.getAttributeNames()) {
    if (isRoot && name === "style") continue;
    // What the page has added stays. Descriptions below the root are ours, and must not outlive their node.
    const isForeign = name === "class" || (name.startsWith("data-") && name !== "data-iui-node") || (isRoot && name.startsWith("aria-"));
    if (!(name in wanted.attributes) && !isForeign) element.removeAttribute(name);
  }
  for (const [name, value] of Object.entries(wanted.attributes)) {
    if (name !== "xmlns" && element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
  wanted.children.forEach((child, i) => {
    const present = element.childNodes[i];
    if (typeof child === "string") {
      if (present?.nodeType === 3) {
        if (present.nodeValue !== child) present.nodeValue = child;
      } else replaceAt(element, present, element.ownerDocument.createTextNode(child));
      return;
    }
    let target = present;
    if (present?.nodeType !== 1 || (present as Element).localName !== child.tag) {
      target = element.ownerDocument.createElementNS("http://www.w3.org/2000/svg", child.tag);
      replaceAt(element, present, target);
    }
    patch(target as Element, child, false);
  });
  while (element.childNodes.length > wanted.children.length) element.lastChild!.remove();
}

function replaceAt(parent: Element, present: ChildNode | undefined, next: Node): void {
  if (present) parent.replaceChild(next, present);
  else parent.appendChild(next);
}
