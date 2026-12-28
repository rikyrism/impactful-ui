import { IuiError } from "../core/errors.ts";
import { iuiMotionGuard } from "../craft/preference.ts";
import type { IuiProperties } from "./keyframes.ts";
import { type IuiTargets, iuiCollectTargets } from "./target.ts";
import { type IuiPlaybackOptions, IuiTimeline, type IuiTimelineOptions, type IuiTweenOptions } from "./timeline.ts";

export const IUI_ACCENTS = ["pulse", "pop", "wiggle", "shake", "bounce", "flash", "highlight"] as const;
export type IuiAccent = (typeof IUI_ACCENTS)[number];

export interface IuiAccentOptions extends IuiPlaybackOptions, Pick<IuiTimelineOptions, "scheduler"> {
  /** How strong it is. 1 is made for buttons and labels, large things need less. */
  strength?: number;
  duration?: number;
  /** Colour of a highlight. */
  color?: string;
  stagger?: IuiTweenOptions["delay"];
  autoplay?: boolean;
}

/** Swings that grow weaker: `count` turns within `reach`, ending where they began. */
const swing = (reach: number, count: number, rest = 0): number[] => [
  rest,
  ...Array.from({ length: count }, (_, i) => rest + reach * (i % 2 === 0 ? 1 : -1) * (1 - i / count)),
  rest,
];

/**
 * Draws attention to something that is already there, and leaves it exactly as it was. Works on
 * page elements and scene nodes. With less motion wanted, anything that travels becomes a soft fade.
 */
export function iuiAccent(targets: IuiTargets, kind: IuiAccent, options: IuiAccentOptions = {}): IuiTimeline {
  const { strength = 1, duration, color = "#fde047", stagger, autoplay = true, ...playback } = options;
  if (!IUI_ACCENTS.includes(kind)) throw new IuiError("invalid-argument", `there is no accent named "${kind}"`);
  const list = iuiCollectTargets(targets);
  const calm = !iuiMotionGuard.plan("move").run;
  const timeline = new IuiTimeline(playback);
  const shown = calm && kind !== "highlight" ? "fade" : kind;
  const add = (target: object, index: number) => {
    const isNode = "rotation" in target;
    const angle = isNode ? "rotation" : "rotate";
    const rest = (key: string, fallback: number) => (isNode ? Number((target as Record<string, unknown>)[key] ?? fallback) : fallback);
    const [turn, x, y] = [rest("rotation", 0), rest("x", 0), rest("y", 0)];
    const grow = (...sizes: number[]): IuiProperties => ({
      scaleX: sizes.map((size) => rest("scaleX", 1) * (1 + size * strength)),
      scaleY: sizes.map((size) => rest("scaleY", 1) * (1 + size * strength)),
    });
    const dim = (low: number) => {
      const full = isNode ? rest("opacity", 1) : Number(getComputedStyle(target as Element).opacity);
      return [full, full * (1 - (1 - low) * Math.min(1, strength)), full];
    };
    const [properties, length, ease]: [IuiProperties, number, string] = (() => {
      switch (shown) {
        case "pulse":
          return [grow(0, 0.06, 0), 600, "sine-in-out"];
        case "pop":
          return [grow(0, 0.12, -0.03, 0), 420, "ease-out"];
        case "wiggle":
          return [{ [angle]: swing(6 * strength, 5, turn) }, 600, "sine-in-out"];
        case "shake":
          return [{ x: swing(8 * strength, 5, x) }, 450, "sine-in-out"];
        case "bounce":
          return [{ y: [y, y - 14 * strength, y, y - 5 * strength, y] }, 700, "sine-in-out"];
        // One dip per run: more than three flashes a second can cause seizures.
        case "flash":
          return [{ opacity: dim(0.15) }, 500, "sine-in-out"];
        case "fade":
          return [{ opacity: dim(0.55) }, 500, "sine-in-out"];
        case "highlight":
          return [highlight(target, isNode, color), 1200, "ease-in-out"];
      }
    })();
    const delay = typeof stagger === "function" ? stagger(target, index, list.length) : (stagger ?? 0) * index;
    timeline.to(target, properties, { duration: duration ?? length, ease, at: 0, delay });
  };
  list.forEach(add);
  // Nothing stays behind, so that a later change of theme or state still shows.
  timeline.on("complete", () => void timeline.revert());
  return autoplay ? timeline.play() : timeline;
}

/** Colour comes quickly and leaves slowly. */
function highlight(target: object, isNode: boolean, color: string): IuiProperties {
  const key = isNode ? "fill" : "backgroundColor";
  const own = isNode ? (target as { fill?: unknown }).fill : getComputedStyle(target as Element).backgroundColor;
  if (typeof own !== "string") throw new IuiError("unsupported", "a highlight needs something filled with a plain colour");
  return { [key]: [own, { to: color, duration: 220 }, { to: color, duration: 250 }, own] };
}
