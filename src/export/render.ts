import { IuiError } from "../core/errors.ts";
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
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Replaces the built-in rasteriser, for example to read back a browser canvas with real fonts. */
  capture?: (stage: IuiStage, frame: IuiFrameTime) => IuiPixels | Promise<IuiPixels>;
}

export interface IuiRenderedFrame extends IuiFrameTime {
  pixels: IuiPixels;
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
  const resume = timeline.time;
  const { isPlaying: wasPlaying, direction } = timeline;
  if (wasPlaying) timeline.pause();
  try {
    for (const frame of times) {
      if (signal?.aborted) throw new IuiError("aborted", "rendering was aborted", { cause: signal.reason });
      timeline.seek(start + frame.time, { silent: true });
      const pixels = options.capture ? await options.capture(stage, frame) : stage.toPixels(raster);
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
