import type { IuiBox, IuiPoint } from "../core/matrix.ts";
import { IuiError } from "../core/errors.ts";
import { IuiTimeline, type IuiTimelineOptions } from "../timeline/timeline.ts";
import type { IuiVectorClip } from "../vector/clip.ts";
import { iuiDefineProps } from "../core/props.ts";
import { IuiNode, type IuiNodeOptions } from "./node.ts";
import type { IuiSurface } from "./surface.ts";

export interface IuiClipPlayOptions extends Pick<IuiTimelineOptions, "repeat" | "gap" | "alternate" | "delay" | "scheduler"> {
  /** Plays only the stretch under this marker. */
  marker?: string;
  /** Start and end in ms. An end before the start plays backwards. */
  from?: number;
  to?: number;
  /** 2 is twice as fast. */
  speed?: number;
}

/** Shows an animated drawing. Its `time` can be driven by a timeline, a scrubber or by hand. */
export class IuiClipNode extends IuiNode {
  declare source: IuiVectorClip | null;
  /** Moment shown, in ms. */
  declare time: number;

  constructor(options: IuiNodeOptions & { source?: IuiVectorClip | null; time?: number } = {}) {
    super();
    this.assign(options);
  }

  get layers(): number {
    return this.source ? 2 : 0;
  }

  localBounds(): IuiBox | null {
    return this.source && { x: 0, y: 0, width: this.source.width, height: this.source.height };
  }

  hits({ x, y }: IuiPoint): boolean {
    return this.source !== null && x >= 0 && y >= 0 && x <= this.source.width && y <= this.source.height;
  }

  protected paint(surface: IuiSurface): void {
    this.source?.draw(surface, this.time);
  }

  /** Timeline that runs the clip at its own pace. Play it, or place it inside another timeline. */
  timeline(options: IuiClipPlayOptions = {}): IuiTimeline {
    const { source } = this;
    if (!source) throw new IuiError("invalid-state", "set a source before playing");
    const { marker, speed = 1, from: givenFrom, to: givenTo, ...playback } = options;
    if (!(speed > 0)) throw new IuiError("invalid-argument", "speed must be above zero; swap from and to for playing backwards");
    const range = marker === undefined ? { time: 0, duration: source.duration } : source.marker(marker);
    const from = givenFrom ?? range.time;
    const to = givenTo ?? range.time + range.duration;
    return new IuiTimeline(playback).to(this, { time: [from, to] }, { duration: Math.abs(to - from) / speed, ease: "linear" });
  }
}
iuiDefineProps(IuiClipNode, "shape", { source: null });
iuiDefineProps(IuiClipNode, "paint", { time: 0 });
