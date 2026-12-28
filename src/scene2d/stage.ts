import { iuiHasDom } from "../core/env.ts";
import { IuiError } from "../core/errors.ts";
import { iuiClamp } from "../core/math.ts";
import { type IuiPoint, iuiMatrixApply, iuiMatrixInvert } from "../core/matrix.ts";
import { type IuiScheduler, iuiDefaultScheduler } from "../core/scheduler.ts";
import { iuiOwn } from "../core/scope.ts";
import { listenToSvg, mirrorCanvas } from "./access.ts";
import { IuiCanvasSurface, type IuiContext2D, iuiCreateContext } from "./canvas.ts";
import { IuiGroup, type IuiNode } from "./node.ts";
import { type IuiPointerInput, IuiPointerRouter } from "./pointer.ts";
import { type IuiPixels, type IuiRasterOptions, IuiRasterSurface } from "./raster.ts";
import { PictureFinder, PictureStore } from "./pictures.ts";
import type { IuiAccess, IuiSurface } from "./surface.ts";
import { type IuiSvgNode, IuiSvgSurface, iuiPatchSvg, iuiSvgToString } from "./svg.ts";

export interface IuiStageOptions {
  width: number;
  height: number;
  background?: string;
  /** What the picture shows, for people who cannot see it. */
  label?: string;
  scheduler?: IuiScheduler;
}

export interface IuiMountOptions {
  renderer?: "canvas" | "svg";
  /** How the scene fits its container. `none` keeps its own size. */
  fit?: "contain" | "none";
  /** Upper limit for device pixels per CSS pixel. */
  maxRatio?: number;
  /** Listens for mouse, touch and pen. */
  pointer?: boolean;
}

let stageCount = 0;

/** Root of a scene. Redraws itself once per frame when something changed, and never otherwise. */
export class IuiStage extends IuiGroup {
  readonly pointer = new IuiPointerRouter(this);
  readonly #id = ++stageCount;
  #size: { width: number; height: number };
  #background: string | undefined;
  #label: string | undefined;
  #scheduler: IuiScheduler | undefined;
  #cancelRedraw: (() => void) | null = null;
  #mounted: { element: HTMLCanvasElement | SVGSVGElement; render(): void; unmount(): void } | null = null;
  #pictures: PictureStore | null = null;
  #attached = new Map<(element: HTMLCanvasElement | SVGSVGElement) => void | (() => void), void | (() => void)>();

  constructor(options: IuiStageOptions) {
    super();
    this.#size = { width: checkSize(options.width), height: checkSize(options.height) };
    this.#background = options.background;
    this.#label = options.label;
    this.#scheduler = options.scheduler;
    iuiOwn(() => this.unmount());
  }

  get width(): number {
    return this.#size.width;
  }

  get height(): number {
    return this.#size.height;
  }

  get scheduler(): IuiScheduler {
    return (this.#scheduler ??= iuiDefaultScheduler());
  }

  get background(): string | undefined {
    return this.#background;
  }

  set background(value: string | undefined) {
    this.#background = value;
    this.changed("paint");
  }

  resize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.#size = { width: checkSize(width), height: checkSize(height) };
    this.changed("paint");
  }

  /** Paints the content onto any surface, without background. */
  render(surface: IuiSurface): void {
    this.draw(surface);
  }

  /** Paints into a canvas context at a given scale. The caller keeps control of the context. */
  renderToContext(context: IuiContext2D, scale = 1): void {
    context.save();
    try {
      context.scale(scale, scale);
      if (this.#background) {
        context.fillStyle = this.#background;
        context.fillRect(0, 0, this.width, this.height);
      }
      this.render(new IuiCanvasSurface(context, iuiCreateContext, (address) => this.#store.get(address)));
    } finally {
      context.restore();
    }
  }

  get #store(): PictureStore {
    return (this.#pictures ??= new PictureStore(() => this.changed("paint")));
  }

  /**
   * Settles once every picture given by address is there. Wait for it before exporting from a
   * canvas, where a picture that is still on its way would be missing.
   */
  async loaded(): Promise<void> {
    this.render(new PictureFinder((source) => typeof source === "string" && this.#store.get(source)));
    await this.#pictures?.settled();
  }

  /** Pixels without any browser. `skipped` names content that could not be drawn. */
  toPixels(options: IuiRasterOptions = {}): IuiPixels & { skipped: string[] } {
    const scale = options.scale ?? 1;
    const background = options.background ?? this.#background;
    const surface = new IuiRasterSurface(Math.max(1, Math.round(this.width * scale)), Math.max(1, Math.round(this.height * scale)), {
      ...options,
      ...(background ? { background } : {}),
    });
    this.render(surface);
    return { ...surface.pixels(), skipped: [...surface.skipped] };
  }

  toSvgNode(): IuiSvgNode {
    return this.#describe(new IuiSvgSurface(`iui${this.#id}`));
  }

  #describe(surface: IuiSvgSurface): IuiSvgNode {
    this.render(surface);
    return surface.toNode(this.width, this.height, {
      ...(this.#label ? { title: this.#label } : {}),
      ...(this.#background ? { background: this.#background } : {}),
    });
  }

  toSvg(): string {
    return iuiSvgToString(this.toSvgNode());
  }

  /** Shows the scene inside a page element and keeps it up to date. */
  mount(container: HTMLElement, options: IuiMountOptions = {}): this {
    if (!iuiHasDom()) throw new IuiError("unsupported", "mount() needs a browser; use toSvg() or toPixels() on a server");
    this.unmount();
    const view = options.renderer === "svg" ? this.#mountSvg(container) : this.#mountCanvas(container, options);
    if (options.fit !== "none") Object.assign(view.element.style, { width: "100%", height: "auto" });
    view.element.style.display = "block";
    const stopPointer = options.pointer === false ? () => {} : this.#listen(view.element);
    this.#mounted = {
      element: view.element,
      render: view.render,
      unmount: () => {
        for (const [run, end] of this.#attached) {
          end?.();
          this.#attached.set(run, undefined);
        }
        stopPointer();
        view.stop();
        view.element.remove();
      },
    };
    view.render();
    for (const run of [...this.#attached.keys()]) this.#attached.set(run, run(view.element));
    return this;
  }

  /** The canvas or SVG on the page while the stage is mounted. */
  get element(): HTMLCanvasElement | SVGSVGElement | null {
    return this.#mounted?.element ?? null;
  }

  /**
   * Calls `run` with the element on the page, now or as soon as there is one, and again after
   * every later mount. What it returns runs when the stage is unmounted.
   */
  onMount(run: (element: HTMLCanvasElement | SVGSVGElement) => void | (() => void)): () => void {
    // Wrapped, so that a function added twice is kept twice.
    const entry = (element: HTMLCanvasElement | SVGSVGElement) => run(element);
    this.#attached.set(entry, this.element ? entry(this.element) : undefined);
    return () => {
      const end = this.#attached.get(entry);
      this.#attached.delete(entry);
      end?.();
    };
  }

  /** Turns a place in the page's window, such as that of a mouse event, into scene coordinates. */
  fromPage(at: IuiPoint): IuiPoint | null {
    const box = this.element?.getBoundingClientRect();
    if (!box) return null;
    return { x: ((at.x - box.left) / (box.width || 1)) * this.width, y: ((at.y - box.top) / (box.height || 1)) * this.height };
  }

  unmount(): void {
    this.#cancelRedraw?.();
    this.#cancelRedraw = null;
    const mounted = this.#mounted;
    this.#mounted = null;
    mounted?.unmount();
  }

  /** Topmost interactive node at a point of the picture, whatever transform the stage itself has. */
  override pick(point: IuiPoint): IuiNode | null {
    if (!this.visible || this.opacity <= 0) return null;
    const back = iuiMatrixInvert(this.matrix);
    return back && super.pick(iuiMatrixApply(back, point));
  }

  protected override onDescendantChange(_node: IuiNode): void {
    // The base class reports changes while it is still being constructed.
    if (!this.#mounted || this.#cancelRedraw) return;
    this.#cancelRedraw = this.scheduler.once("render", () => {
      // Cleared first, so a change made while drawing asks for another frame.
      this.#cancelRedraw = null;
      this.#mounted?.render();
    });
  }

  #mountSvg(container: HTMLElement) {
    const element = container.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
    container.appendChild(element);
    const keys = new Map<string, IuiNode>();
    const names = new WeakMap<object, string>();
    let count = 0;
    const focus = ({ node }: IuiAccess) => {
      let name = names.get(node);
      if (name === undefined) names.set(node, (name = `n${++count}`));
      keys.set(name, node as IuiNode);
      return name;
    };
    const render = () => {
      keys.clear();
      iuiPatchSvg(element, this.#describe(new IuiSvgSurface(`iui${this.#id}`, { focus })));
    };
    return { element, render, stop: listenToSvg(this, element, (key) => keys.get(key)) };
  }

  #mountCanvas(container: HTMLElement, options: IuiMountOptions) {
    const page = container.ownerDocument.defaultView ?? window;
    const element = container.ownerDocument.createElement("canvas");
    const context = element.getContext("2d");
    if (!context) throw new IuiError("unsupported", "the browser gave no 2d canvas context");
    if (this.#label) {
      element.setAttribute("aria-label", this.#label);
    }
    container.appendChild(element);
    const mirror = mirrorCanvas(this, element, this.#label);
    const render = () => {
      const shown = options.fit === "none" ? this.width : element.clientWidth || this.width;
      const ratio = iuiClamp(page.devicePixelRatio || 1, 1, options.maxRatio ?? 3);
      const scale = (shown / this.width) * ratio;
      const width = Math.max(1, Math.round(this.width * scale));
      const height = Math.max(1, Math.round(this.height * scale));
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
        if (options.fit === "none") Object.assign(element.style, { width: `${this.width}px`, height: `${this.height}px` });
      } else context.clearRect(0, 0, width, height);
      this.renderToContext(context, scale);
      mirror.sync();
      mirror.paintFocus(context, scale);
    };
    const observer = typeof page.ResizeObserver === "function" ? new page.ResizeObserver(render) : null;
    observer?.observe(element);
    // Fires when the window moves to a screen with another density.
    let density: MediaQueryList | null = null;
    const watchDensity = () => {
      density?.removeEventListener("change", watchDensity);
      density = page.matchMedia?.(`(resolution: ${page.devicePixelRatio}dppx)`) ?? null;
      density?.addEventListener("change", watchDensity);
      render();
    };
    watchDensity();
    return {
      element,
      render,
      stop: () => {
        observer?.disconnect();
        density?.removeEventListener("change", watchDensity);
      },
    };
  }

  #listen(element: HTMLCanvasElement | SVGSVGElement): () => void {
    const input = (event: PointerEvent): IuiPointerInput => {
      const box = element.getBoundingClientRect();
      return {
        id: event.pointerId,
        x: ((event.clientX - box.left) / (box.width || 1)) * this.width,
        y: ((event.clientY - box.top) / (box.height || 1)) * this.height,
        time: event.timeStamp,
        button: event.button,
        source: event,
      };
    };
    const showCursor = (at: IuiPoint) => {
      let node: IuiNode | null = this.pick(at);
      while (node && node.cursor === "") node = node.parent;
      element.style.cursor = node?.cursor ?? "";
    };
    const listeners: Record<string, (event: PointerEvent) => void> = {
      pointerdown: (event) => {
        const at = input(event);
        this.pointer.down(at);
        if (!this.pointer.isBusy(event.pointerId)) return;
        try {
          element.setPointerCapture(event.pointerId);
        } catch {
          // The pointer is already gone; its cancel event follows.
        }
      },
      pointermove: (event) => {
        const at = input(event);
        this.pointer.move(at);
        showCursor(at);
      },
      pointerup: (event) => this.pointer.up(input(event), { leaves: event.pointerType !== "mouse" }),
      pointercancel: (event) => this.pointer.cancel(input(event)),
      pointerleave: (event) => this.pointer.leave(input(event)),
    };
    // Only a press on something draggable may keep the page from scrolling.
    const holdScroll = (event: TouchEvent) => {
      if (this.pointer.isDragging && event.cancelable) event.preventDefault();
    };
    for (const [type, listener] of Object.entries(listeners)) element.addEventListener(type, listener as EventListener);
    element.addEventListener("touchmove", holdScroll as EventListener, { passive: false });
    return () => {
      for (const [type, listener] of Object.entries(listeners)) element.removeEventListener(type, listener as EventListener);
      element.removeEventListener("touchmove", holdScroll as EventListener);
    };
  }
}

function checkSize(value: number): number {
  if (!Number.isFinite(value) || value <= 0) throw new IuiError("invalid-argument", "a stage needs a width and height above zero");
  return value;
}
