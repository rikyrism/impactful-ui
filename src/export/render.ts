import { IuiError } from "../core/errors.ts";
import { iuiClamp } from "../core/math.ts";
import type { IuiPixels } from "../scene2d/raster.ts";
import type { IuiStage } from "../scene2d/stage.ts";
import type { IuiTimeline } from "../timeline/timeline.ts";
import { IuiGifWriter, type IuiGifOptions } from "./gif.ts";
import { IuiPaletteBuilder, type IuiPaletteOptions } from "./palette.ts";

export interface IuiFrameSpec {
  /** Length in ms. */
  duration: number;
  /** Frames per second. */
  fps?: number;
}

export interface IuiFrameTime {
  index: number;
  /** Moment to show, in ms. */
  time: number;
  /** How long it stays, in ms. */
  duration: number;
}

/** Moments to render. Each is worked out from its index, so nothing drifts over long clips. */
export function iuiFrameTimes({ duration, fps = 30 }: IuiFrameSpec): IuiFrameTime[] {
  if (!Number.isFinite(duration) || duration < 0) throw new IuiError("invalid-argument", "the duration must be finite; pick a range for endless timelines");
  if (!(fps > 0) || fps > 1000) throw new IuiError("invalid-argument", "fps must be between 0 and 1000");
  const count = Math.max(1, Math.ceil((duration * fps) / 1000 - 1e-6));
  return Array.from({ length: count }, (_, index) => ({ index, time: (index * 1000) / fps, duration: 1000 / fps }));
}

export interface IuiRenderOptions {
  fps?: number;
  /** Defaults to the whole timeline, or one pass of an endless one. */
  duration?: number;
  /** Where to begin, in ms. */
  start?: number;
  scale?: number;
  background?: string;
  /**
   * Smears what moves fast, as a camera does. The number is the share of each frame during
   * which light comes in: 0.5 is usual in films, 1 leaves no gaps.
   */
  shutter?: number;
  /** Moments that are mixed into one frame when there is a `shutter`. Default 8. */
  samples?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Replaces the built-in rasteriser, for example to read back a browser canvas with real fonts. */
  capture?: (stage: IuiStage, frame: IuiFrameTime) => IuiPixels | Promise<IuiPixels>;
}

export interface IuiRenderedFrame extends IuiFrameTime {
  pixels: IuiPixels;
}

/** Average of several pictures of the same size. */
class FrameMixer {
  #sum: Float32Array | null = null;
  #size = { width: 0, height: 0 };
  #count = 0;

  add({ width, height, data }: IuiPixels): void {
    this.#sum ??= new Float32Array(data.length);
    this.#size = { width, height };
    this.#count++;
    const sum = this.#sum;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3]!;
      // Colour counts only as far as it can be seen.
      for (let k = 0; k < 3; k++) sum[i + k]! += data[i + k]! * alpha;
      sum[i + 3]! += alpha;
    }
  }

  finish(): IuiPixels {
    const sum = this.#sum!;
    const data = new Uint8ClampedArray(sum.length);
    for (let i = 0; i < sum.length; i += 4) {
      const alpha = sum[i + 3]!;
      if (alpha === 0) continue;
      for (let k = 0; k < 3; k++) data[i + k] = Math.round(sum[i + k]! / alpha);
      data[i + 3] = Math.round(alpha / this.#count);
    }
    return { ...this.#size, data };
  }
}

/**
 * Renders a scene frame by frame at exact times, independent of how fast the machine is.
 * The timeline returns to where it was, even if rendering stops half way.
 */
export async function* iuiRenderFrames(
  stage: IuiStage,
  timeline: IuiTimeline,
  options: IuiRenderOptions = {},
): AsyncGenerator<IuiRenderedFrame, void, void> {
  const { fps = 30, start = 0, scale = 1, signal, onProgress } = options;
  const whole = timeline.totalDuration === Infinity ? timeline.duration : timeline.totalDuration;
  const times = iuiFrameTimes({ duration: options.duration ?? Math.max(0, whole - start), fps });
  const raster = options.background === undefined ? { scale } : { scale, background: options.background };
  const { shutter = 0, samples = 8 } = options;
  if (!(shutter >= 0 && shutter <= 1)) throw new IuiError("invalid-argument", "the shutter must be between 0 and 1");
  if (!(Number.isInteger(samples) && samples >= 1 && samples <= 256)) throw new IuiError("invalid-argument", "samples must be a whole number between 1 and 256");
  const count = shutter > 0 ? samples : 1;
  // An endless timeline goes on after its first pass.
  const last = Math.max(0, timeline.totalDuration - start);
  const shoot = (frame: IuiFrameTime) => {
    timeline.seek(start + frame.time, { silent: true });
    return options.capture ? options.capture(stage, frame) : stage.toPixels(raster);
  };
  const resume = timeline.time;
  const { isPlaying: wasPlaying, direction } = timeline;
  if (wasPlaying) timeline.pause();
  try {
    for (const frame of times) {
      if (signal?.aborted) throw new IuiError("aborted", "rendering was aborted", { cause: signal.reason });
      let pixels: IuiPixels;
      if (count === 1) pixels = await shoot(frame);
      else {
        const mix = new FrameMixer();
        for (let i = 0; i < count; i++) {
          // Spread evenly around the moment itself, so that nothing seems to run early or late.
          const time = iuiClamp(frame.time + ((i + 0.5) / count - 0.5) * shutter * frame.duration, -start, last);
          mix.add(await shoot({ ...frame, time }));
        }
        pixels = mix.finish();
      }
      yield { ...frame, pixels };
      onProgress?.(frame.index + 1, times.length);
      // Lets the host breathe, so progress shows and aborting works.
      if (frame.index % 8 === 7) await new Promise((resume) => setTimeout(resume, 0));
    }
  } finally {
    timeline.seek(resume, { silent: true });
    if (wasPlaying) direction === 1 ? timeline.play() : timeline.reverse();
  }
}

export interface IuiGifExportOptions extends IuiRenderOptions, Pick<IuiGifOptions, "repeat" | "dither">, IuiPaletteOptions {}

/** Renders a scene to an animated GIF with one palette for the whole clip, so colours never flicker. */
export async function iuiExportGif(stage: IuiStage, timeline: IuiTimeline, options: IuiGifExportOptions = {}): Promise<Uint8Array> {
  const frames: IuiRenderedFrame[] = [];
  const builder = new IuiPaletteBuilder();
  for await (const frame of iuiRenderFrames(stage, timeline, { ...options, fps: options.fps ?? 25 })) {
    builder.add(frame.pixels);
    frames.push(frame);
  }
  const palette = builder.build({ ...options, colors: Math.min(255, options.colors ?? 255) });
  const { width, height } = frames[0]!.pixels;
  const encoder = new IuiGifWriter(width, height, {
    palette,
    ...(options.repeat === undefined ? {} : { repeat: options.repeat }),
    ...(options.dither === undefined ? {} : { dither: options.dither }),
  });
  for (const frame of frames) encoder.add(frame.pixels, frame.duration);
  return encoder.finish();
}
