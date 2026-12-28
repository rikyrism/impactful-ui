import type { IuiFilter } from "../scene2d/filter.ts";
import { toCssColor } from "./clip-shapes.ts";
import { type ClipContext, type Json, type Track, compileColor, compileNumber, list, record, text } from "./clip-values.ts";

export interface EffectState {
  filters: IuiFilter[];
  opacity: number;
}

const NAMES: Record<number, string> = { 22: "stroke", 23: "tritone", 24: "levels", 28: "matte", 35: "transform" };

/** Blurs, shadows and colour changes of a layer, or `null` if it has none. */
export function compileEffects(raws: readonly unknown[], context: ClipContext): Track<EffectState> | null {
  const steps: ((frame: number, state: EffectState) => void)[] = [];
  for (const raw of raws.map(record)) {
    if (raw.en === 0) continue;
    const controls = list(raw.ef).map((entry) => record(entry).v);
    const step = compileEffect(raw, controls, context);
    if (step) steps.push(step);
    // Effects that only hold numbers for scripts change nothing on their own.
    else if (typeof raw.ty === "number" && raw.ty >= 20) context.warn(`the ${NAMES[raw.ty] ?? text(raw.nm, "unknown")} effect is not shown`);
  }
  if (steps.length === 0) return null;
  return (frame) => {
    const state: EffectState = { filters: [], opacity: 1 };
    for (const step of steps) step(frame, state);
    return state;
  };
}

function compileEffect(raw: Json, controls: readonly unknown[], context: ClipContext): ((frame: number, state: EffectState) => void) | null {
  const number = (i: number, fallback: number) => compileNumber(controls[i], fallback, context);
  const color = (i: number) => compileColor(controls[i], context);
  switch (raw.ty) {
    case 20: {
      const [dark, bright, amount] = [color(0), color(1), number(2, 100)];
      return (frame, { filters }) => {
        const [from, to, share] = [dark(frame), bright(frame), amount(frame) / 100];
        const rows = [0, 1, 2].flatMap((row) => {
          const span = ((to[row] ?? 0) - (from[row] ?? 0)) * share;
          return [0.2126 * span, 0.7152 * span, 0.0722 * span, 0, (from[row] ?? 0) * share].map((value, i) => value + (i === row ? 1 - share : 0));
        });
        filters.push({ type: "color", matrix: rows });
      };
    }
    case 21: {
      const [paint, opacity] = [color(2), number(6, 1)];
      return (frame, state) => {
        state.filters.push({ type: "color", matrix: paint(frame).slice(0, 3).flatMap((channel) => [0, 0, 0, 0, channel]) });
        state.opacity *= Math.min(1, Math.max(0, opacity(frame)));
      };
    }
    case 25: {
      const [paint, opacity, direction, distance, softness] = [color(0), number(1, 255), number(2, 180), number(3, 0), number(4, 0)];
      return (frame, { filters }) => {
        const [angle, far] = [(direction(frame) * Math.PI) / 180, distance(frame)];
        filters.push({ type: "shadow", x: Math.sin(angle) * far, y: -Math.cos(angle) * far, blur: Math.max(0, softness(frame) / 2), color: toCssColor(paint(frame), opacity(frame) / 255) });
      };
    }
    case 29: {
      const [amount, direction] = [number(0, 0), number(1, 1)];
      return (frame, { filters }) => {
        const radius = Math.max(0, amount(frame) * 0.3);
        const only = direction(frame);
        filters.push(only === 2 ? { type: "blur", radius, radiusY: 0 } : only === 3 ? { type: "blur", radius: 0, radiusY: radius } : { type: "blur", radius });
      };
    }
    default:
      return null;
  }
}
