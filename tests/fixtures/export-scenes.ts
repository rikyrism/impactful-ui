import { IuiRect, IuiStage } from "../../src/scene2d/index.ts";
import { IuiTimeline } from "../../src/timeline/index.ts";

/** Square that crosses a small picture. */
export const exportScenes = {
  square: ({ color }: { color: string }) => {
    const stage = new IuiStage({ width: 40, height: 20, background: "#ffffff" });
    const square = new IuiRect({ y: 5, width: 10, height: 10, fill: color });
    stage.add(square);
    return { stage, timeline: new IuiTimeline().to(square, { x: [0, 30] }, { duration: 1000, ease: "linear" }) };
  },
  broken: () => {
    throw new Error("no such drawing");
  },
};
