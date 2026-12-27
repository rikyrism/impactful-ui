/**
 * Estimates pointer speed from recent samples. A straight-line fit over a short
 * window ignores the noise of single events, and a pause before release reads as zero.
 */
export class IuiVelocityTracker {
  readonly window: number;
  #samples: { time: number; value: number }[] = [];

  constructor(options: { window?: number } = {}) {
    this.window = Math.max(1, options.window ?? 100);
  }

  /** Time in ms, from the same clock on every call. */
  add(time: number, value: number): void {
    if (!Number.isFinite(time) || !Number.isFinite(value)) return;
    const last = this.#samples.at(-1);
    if (last && time < last.time) return;
    if (last && time === last.time) last.value = value;
    else this.#samples.push({ time, value });
    // One sample older than the window stays: it anchors a flick that starts from rest.
    while (this.#samples.length > 2 && this.#samples[1]!.time < time - this.window) this.#samples.shift();
  }

  /** Units per second as of `now`, which defaults to the last sample. */
  velocity(now?: number): number {
    const last = this.#samples.at(-1);
    if (!last) return 0;
    const edge = (now ?? last.time) - this.window;
    if (last.time <= edge) return 0;
    const recent = this.#samples.filter((sample) => sample.time > edge);
    if (recent.length === 1) {
      const anchor = this.#samples.at(-2);
      if (!anchor) return 0;
      return ((last.value - anchor.value) / Math.min(last.time - anchor.time, this.window)) * 1000;
    }
    let meanTime = 0;
    let meanValue = 0;
    for (const { time, value } of recent) {
      meanTime += time / recent.length;
      meanValue += value / recent.length;
    }
    let shared = 0;
    let spread = 0;
    for (const { time, value } of recent) {
      shared += (time - meanTime) * (value - meanValue);
      spread += (time - meanTime) ** 2;
    }
    return spread === 0 ? 0 : (shared / spread) * 1000;
  }

  reset(): void {
    this.#samples = [];
  }
}
