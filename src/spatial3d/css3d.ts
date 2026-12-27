import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { iuiOwn } from "../core/scope.ts";
import type { IuiCamera } from "./camera.ts";
import { iuiMatrix4ToCss } from "./matrix4.ts";
import type { IuiSpaceNode } from "./node.ts";

/**
 * Places real page elements in the same space as everything else, so text stays selectable
 * and buttons stay clickable. Elements are centred on their node.
 */
export class IuiCssSpace {
  readonly host: HTMLElement;
  readonly camera: IuiCamera;
  readonly layer: HTMLElement;
  #items = new Map<HTMLElement, { node: IuiSpaceNode; style: string | null; parent: ParentNode | null; next: ChildNode | null; last: string }>();
  #hostStyle: string | null;
  #stop: () => void;

  #forget: () => void;

  constructor(host: HTMLElement, camera: IuiCamera, options: { scheduler?: IuiScheduler } = {}) {
    this.host = host;
    this.camera = camera;
    this.#hostStyle = host.getAttribute("style");
    this.layer = host.ownerDocument.createElement("div");
    Object.assign(this.layer.style, {
      position: "absolute",
      left: "50%",
      top: "50%",
      width: "0",
      height: "0",
      transformStyle: "preserve-3d",
      transformOrigin: "0 0",
    });
    const { position, overflow } = host.ownerDocument.defaultView!.getComputedStyle(host);
    if (position === "static") host.style.position = "relative";
    if (overflow === "visible") host.style.overflow = "hidden";
    host.appendChild(this.layer);
    this.#stop = (options.scheduler ?? iuiDefaultScheduler()).every("render", () => this.update());
    this.#forget = iuiOwn(() => this.dispose());
  }

  /** Moves an element into the space and ties it to a node. */
  attach(element: HTMLElement, node: IuiSpaceNode): this {
    const known = this.#items.get(element);
    if (known) {
      // It already left its place, which has to stay remembered.
      known.node = node;
      this.update();
      return this;
    }
    const { parentNode: parent, nextSibling: next } = element;
    this.#items.set(element, { node, style: element.getAttribute("style"), parent, next, last: "" });
    Object.assign(element.style, { position: "absolute", left: "0", top: "0", margin: "0", transformOrigin: "50% 50%" });
    this.layer.appendChild(element);
    this.update();
    return this;
  }

  /** Puts an element back where it came from. */
  detach(element: HTMLElement): this {
    const item = this.#items.get(element);
    if (!item) return this;
    this.#items.delete(element);
    if (item.style === null) element.removeAttribute("style");
    else element.setAttribute("style", item.style);
    if (item.parent) item.parent.insertBefore(element, item.next?.parentNode === item.parent ? item.next : null);
    else element.remove();
    return this;
  }

  update(): void {
    const { camera } = this;
    const { perspective, flat, zoom } = camera;
    setStyle(this.host, "perspective", flat ? "none" : `${perspective}px`);
    const lens = flat ? `scale(${zoom})` : `scale(${zoom}) translateZ(${perspective}px)`;
    setStyle(this.layer, "transform", `${lens} ${iuiMatrix4ToCss(camera.viewMatrix)}`);
    for (const [element, item] of this.#items) {
      const text = `translate(-50%, -50%) ${iuiMatrix4ToCss(item.node.worldMatrix)}`;
      if (text !== item.last) element.style.transform = item.last = text;
      let [opacity, visible] = [1, true];
      for (let node: IuiSpaceNode | null = item.node; node; node = node.parent) {
        opacity *= node.opacity;
        visible &&= node.visible;
      }
      setStyle(element, "opacity", String(opacity));
      setStyle(element, "visibility", visible ? "visible" : "hidden");
    }
  }

  dispose(): void {
    this.#forget();
    this.#stop();
    for (const element of [...this.#items.keys()]) this.detach(element);
    this.layer.remove();
    if (this.#hostStyle === null) this.host.removeAttribute("style");
    else this.host.setAttribute("style", this.#hostStyle);
  }
}

function setStyle(element: HTMLElement, name: "perspective" | "transform" | "opacity" | "visibility", value: string): void {
  if (element.style[name] !== value) element.style[name] = value;
}
