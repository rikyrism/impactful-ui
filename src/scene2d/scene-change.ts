import { IuiError } from "../core/errors.ts";
import { iuiClamp } from "../core/math.ts";
import { type IuiEaseInput } from "../timeline/easing.ts";
import { IuiTimeline, type IuiTimelineOptions } from "../timeline/timeline.ts";
import { IuiPath } from "../vector/path.ts";
import { iuiArcPath, iuiEllipsePath, iuiRectPath } from "../vector/shapes.ts";
import type { IuiNode } from "./node.ts";

export const IUI_SCENE_CHANGES = ["fade", "push", "cover", "reveal", "wipe", "iris", "clock", "zoom", "blur"] as const;
/**
 * How one scene gives way to the next. `push` moves both, `cover` lays the new one on top,
 * `reveal` pulls the old one away, `wipe`, `iris` and `clock` uncover the new one with an edge,
 * a circle or a hand, and `zoom` and `blur` melt one into the other.
 */
export type IuiSceneChange = (typeof IUI_SCENE_CHANGES)[number];

export interface IuiSceneChangeOptions extends Pick<IuiTimelineOptions, "scheduler" | "delay"> {
  /** Size of the picture. A stage can be handed over as it is. */
  size: { width: number; height: number };
  /** Direction of travel. */
  toward?: "left" | "right" | "up" | "down";
  duration?: number;
  ease?: IuiEaseInput;
}

const TOWARD = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;
const KEYS = ["x", "y", "scaleX", "scaleY", "originX", "originY", "opacity", "visible", "clip", "blur"] as const;
type Look = { [K in (typeof KEYS)[number]]: IuiNode[K] };

const lookOf = (node: IuiNode) => Object.fromEntries(KEYS.map((key) => [key, node[key]])) as Look;

/** Shows a moment between two scenes, from 0 to 1. Both start from how they normally look. */
function showBetween(kind: IuiSceneChange, share: number, from: IuiNode, to: IuiNode, looks: [Look, Look], options: IuiSceneChangeOptions): void {
  const { width, height } = options.size;
  const [dx, dy] = TOWARD[options.toward ?? "left"];
  const [old, next] = looks;
  from.assign(old);
  to.assign(next);
  if (share <= 0) return void to.assign({ visible: false });
  if (share >= 1) return void from.assign({ visible: false });
  const [wide, high] = [dx * width, dy * height];
  const place = (node: IuiNode, look: Look, amount: number) => node.assign({ x: look.x + wide * amount, y: look.y + high * amount });
  /** Outline in the picture, brought into the coordinates of the new scene. */
  const uncover = (path: IuiPath) => {
    const { x, y, scaleX, scaleY } = to;
    if (next.clip) throw new IuiError("unsupported", `a scene that is clipped already cannot change by "${kind}"; put it into a group`);
    to.clip = path.transform([1 / (scaleX || 1), 0, 0, 1 / (scaleY || 1), -x / (scaleX || 1), -y / (scaleY || 1)]);
  };
  const around = (node: IuiNode, look: Look, size: number) =>
    node.assign({ scaleX: look.scaleX * size, scaleY: look.scaleY * size, originX: 0, originY: 0, x: width / 2 + (look.x - width / 2) * size, y: height / 2 + (look.y - height / 2) * size });
  switch (kind) {
    case "fade":
      to.opacity = next.opacity * share;
      return;
    case "push":
      place(from, old, share);
      place(to, next, share - 1);
      return;
    case "cover":
      place(from, old, share * 0.25);
      place(to, next, share - 1);
      return;
    case "reveal":
      // The new scene lies on top, so it shows only what the old one has left free.
      place(from, old, share);
      place(to, next, (share - 1) * 0.25);
      return uncover(edge(width, height, dx, dy, share));
    case "wipe":
      return uncover(edge(width, height, dx, dy, share));
    case "iris":
      return uncover(iuiEllipsePath(width / 2, height / 2, (Math.hypot(width, height) / 2) * share, (Math.hypot(width, height) / 2) * share));
    case "clock":
      return uncover(iuiArcPath(width / 2, height / 2, Math.hypot(width, height), -90, -90 + 360 * share, { closed: true }));
    case "zoom":
      around(from, old, 1 + share * 0.15);
      around(to, next, 0.85 + share * 0.15);
      to.opacity = next.opacity * share;
      return;
    case "blur": {
      const most = Math.min(width, height) / 25;
      from.blur = old.blur + most * iuiClamp(share * 2, 0, 1);
      to.blur = next.blur + most * iuiClamp(2 - share * 2, 0, 1);
      to.opacity = next.opacity * iuiClamp(share * 2 - 0.5, 0, 1);
    }
  }
}

/** Part of the picture that an edge moving in one direction has passed. */
function edge(width: number, height: number, dx: number, dy: number, share: number): IuiPath {
  const [w, h] = [dx === 0 ? width : width * share, dy === 0 ? height : height * share];
  return iuiRectPath({ x: dx < 0 ? width - w : 0, y: dy < 0 ? height - h : 0, width: w, height: h });
}

/**
 * Timeline that leads from one scene to the next. Both are nodes, usually groups, and the new
 * one has to lie above the old one. Play it, or place it in a longer timeline with `add()`.
 * It depends on nothing but the time, so it can be scrubbed and exported.
 */
export function iuiChangeScene(from: IuiNode, to: IuiNode, kind: IuiSceneChange, options: IuiSceneChangeOptions): IuiTimeline {
  if (!IUI_SCENE_CHANGES.includes(kind)) throw new IuiError("invalid-argument", `there is no scene change named "${kind}"`);
  if (from === to) throw new IuiError("invalid-argument", "a scene cannot change into itself");
  const { duration = 700, ease = "travel", scheduler, delay } = options;
  let looks: [Look, Look] | null = null;
  let shown: number | null = null;
  const target = {
    get progress(): number | null {
      return shown;
    },
    set progress(value: number | null) {
      shown = value;
      if (value !== null) showBetween(kind, value, from, to, (looks ??= [lookOf(from), lookOf(to)]), options);
      else if (looks) {
        from.assign(looks[0]);
        to.assign(looks[1]);
        looks = null;
      }
    },
  };
  return new IuiTimeline({ ...(scheduler ? { scheduler } : {}), ...(delay ? { delay } : {}) }).to(target, { progress: [0, 1] }, { duration, ease });
}
