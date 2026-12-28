import { IuiError } from "../core/errors.ts";
import type { IuiPixels } from "../scene2d/raster.ts";
import { iuiCreateContext } from "../scene2d/canvas.ts";
import type { IuiStage } from "../scene2d/stage.ts";
import type { IuiTimeline } from "../timeline/timeline.ts";
import type { IuiPaletteOptions } from "./palette.ts";
import { iuiEncodePng } from "./png.ts";
import { type IuiGifExportOptions, type IuiRenderOptions, iuiExportGif, iuiRenderFrames } from "./render.ts";

/** One end of a connection: a worker, the inside of one, or a message port. Those of Node.js fit too. */
export interface IuiMessagePort {
  postMessage(message: any, transfer?: any): void;
  addEventListener?(type: string, listener: (event: any) => void): void;
  removeEventListener?(type: string, listener: (event: any) => void): void;
  on?(type: string, listener: (...message: any[]) => void): unknown;
  off?(type: string, listener: (...message: any[]) => void): unknown;
  start?(): void;
}

export interface IuiExportScene {
  stage: IuiStage;
  timeline: IuiTimeline;
  /** Runs once the export is over. */
  dispose?: () => void;
}

export type IuiExportOptions = Omit<IuiRenderOptions, "signal" | "onProgress" | "capture"> &
  Pick<IuiGifExportOptions, "repeat" | "dither"> &
  IuiPaletteOptions & {
    /** `canvas` draws with the browser, which knows real fonts. The built-in renderer gives the same bytes everywhere. */
    renderer?: "software" | "canvas";
  };

export interface IuiExportRequest<F extends "gif" | "png" | "pixels" = "gif" | "png" | "pixels"> {
  /** Name under which the worker offers the scene. */
  scene: string;
  format: F;
  /** Handed to the function that builds the scene. Has to be plain data. */
  input?: unknown;
  options?: IuiExportOptions;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Told what the built-in renderer could not draw, such as `text`. Choose the `canvas` renderer for it. */
  onSkipped?: (kinds: string[]) => void;
}

export interface IuiExportResults {
  gif: Uint8Array;
  /** One file per frame. */
  png: Uint8Array[];
  pixels: IuiPixels[];
}

type Ask = { iui: "export"; id: number; scene: string; format: "gif" | "png" | "pixels"; input: unknown; options: IuiExportOptions };
type Message =
  | Ask
  | { iui: "abort"; id: number }
  | { iui: "progress"; id: number; done: number; total: number }
  | { iui: "done"; id: number; result: unknown; skipped: string[] }
  | { iui: "failed"; id: number; code: string; message: string };

function hear(port: IuiMessagePort, run: (message: Message) => void): () => void {
  const accept = (data: unknown) => {
    if (typeof data === "object" && data !== null && "iui" in data) run(data as Message);
  };
  if (port.addEventListener) {
    const listener = (event: MessageEvent) => accept(event.data);
    port.addEventListener("message", listener);
    port.start?.();
    return () => port.removeEventListener?.("message", listener);
  }
  port.on?.("message", accept);
  return () => void port.off?.("message", accept);
}

const send = (port: IuiMessagePort, message: Message, transfer: ArrayBufferLike[] = []) => port.postMessage(message, transfer);

/**
 * Offers scenes for export from within a worker, where rendering does not hold up the page:
 * `iuiServeExports({ intro: () => ({ stage, timeline }) })`. Returns a function that ends it.
 */
export function iuiServeExports(
  scenes: Record<string, (input: never) => IuiExportScene | Promise<IuiExportScene>>,
  port: IuiMessagePort = globalThis as unknown as IuiMessagePort,
): () => void {
  const running = new Map<number, AbortController>();
  const work = async (ask: Ask) => {
    const { id, format, options } = ask;
    const control = new AbortController();
    running.set(id, control);
    let scene: IuiExportScene | null = null;
    try {
      const build = Object.hasOwn(scenes, ask.scene) ? scenes[ask.scene] : undefined;
      if (!build) throw new IuiError("invalid-argument", `the worker offers no scene named "${ask.scene}"`);
      scene = await build(ask.input as never);
      const { stage, timeline } = scene;
      const { renderer = "software", ...rest } = options;
      const skipped = new Set<string>();
      const look = { scale: rest.scale ?? 1, ...(rest.background === undefined ? {} : { background: rest.background }) };
      let told = 0;
      const settings: IuiGifExportOptions = {
        ...rest,
        signal: control.signal,
        onProgress: (done, total) => {
          // Often enough to follow, without a flood of messages.
          if (done < total && Date.now() - told < 50) return;
          told = Date.now();
          send(port, { iui: "progress", id, done, total });
        },
        capture:
          renderer === "canvas"
            ? await canvasCapture(stage, rest)
            : () => {
                const pixels = stage.toPixels(look);
                for (const kind of pixels.skipped) skipped.add(kind);
                return pixels;
              },
      };
      let result: Uint8Array | Uint8Array[] | IuiPixels[];
      if (format === "gif") result = await iuiExportGif(stage, timeline, settings);
      else {
        const files: Uint8Array[] = [];
        const pictures: IuiPixels[] = [];
        for await (const { pixels } of iuiRenderFrames(stage, timeline, settings)) {
          if (format === "png") files.push(await iuiEncodePng(pixels));
          else pictures.push({ width: pixels.width, height: pixels.height, data: pixels.data });
        }
        result = format === "png" ? files : pictures;
      }
      const buffers = (Array.isArray(result) ? result : [result]).map((item) => ("data" in item ? item.data.buffer : item.buffer));
      send(port, { iui: "done", id, result, skipped: [...skipped] }, [...new Set(buffers)]);
    } catch (error) {
      const { code = "failed", message = String(error) } = error as Partial<IuiError>;
      send(port, { iui: "failed", id, code: String(code), message: message.replace(/^\[impactful-ui\] /, "") });
    } finally {
      running.delete(id);
      scene?.dispose?.();
    }
  };
  const stop = hear(port, (message) => {
    if (message.iui === "export") void work(message);
    else if (message.iui === "abort") running.get(message.id)?.abort();
  });
  return () => {
    stop();
    for (const control of running.values()) control.abort();
  };
}

async function canvasCapture(stage: IuiStage, { scale = 1, background }: IuiRenderOptions): Promise<NonNullable<IuiRenderOptions["capture"]>> {
  const [width, height] = [Math.max(1, Math.round(stage.width * scale)), Math.max(1, Math.round(stage.height * scale))];
  const context = iuiCreateContext(width, height);
  if (!context) throw new IuiError("unsupported", "this worker has no canvas; use the software renderer");
  await stage.loaded();
  return () => {
    context.clearRect(0, 0, width, height);
    if (background !== undefined) {
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
    }
    stage.renderToContext(context, scale);
    const { data } = context.getImageData(0, 0, width, height);
    return { width, height, data };
  };
}

let count = 0;

/**
 * Asks a worker that runs `iuiServeExports` for a finished export. One worker can take several
 * requests. The page stays smooth meanwhile, and `signal` stops the work.
 */
export function iuiAskExport<F extends "gif" | "png" | "pixels">(worker: IuiMessagePort, request: IuiExportRequest<F>): Promise<IuiExportResults[F]> {
  const { scene, format, input, options = {}, signal, onProgress, onSkipped } = request;
  const id = ++count;
  return new Promise((resolve, reject) => {
    const aborted = () => new IuiError("aborted", "rendering was aborted", { cause: signal?.reason });
    if (signal?.aborted) return void reject(aborted());
    const finish = () => {
      stop();
      signal?.removeEventListener("abort", abort);
      worker.removeEventListener?.("error", broken);
      worker.off?.("error", broken);
    };
    const abort = () => {
      finish();
      send(worker, { iui: "abort", id });
      reject(aborted());
    };
    // The worker's own file may be missing or contain a mistake.
    const broken = (event: unknown) => {
      finish();
      reject(new IuiError("failed", `the export worker broke down: ${(event as Partial<Error>)?.message ?? "no reason given"}`));
    };
    const stop = hear(worker, (message) => {
      if (message.id !== id) return;
      if (message.iui === "progress") return onProgress?.(message.done, message.total);
      if (message.iui !== "done" && message.iui !== "failed") return;
      finish();
      if (message.iui === "done" && message.skipped.length > 0) onSkipped?.(message.skipped);
      if (message.iui === "done") resolve(message.result as IuiExportResults[F]);
      else reject(new IuiError(message.code as IuiError["code"], message.message));
    });
    signal?.addEventListener("abort", abort);
    if (worker.addEventListener) worker.addEventListener("error", broken);
    else worker.on?.("error", broken);
    try {
      send(worker, { iui: "export", id, scene, format, input, options });
    } catch (error) {
      finish();
      reject(new IuiError("invalid-argument", "input and options must be plain data to reach a worker", { cause: error }));
    }
  });
}
