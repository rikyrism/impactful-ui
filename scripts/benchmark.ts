import * as iui from "../src/index.ts";

/** Time per call. Takes the median of several rounds, since the fastest and slowest say little. */
function measure(name: string, run: () => unknown, calls: number): void {
  let kept: unknown;
  const times: number[] = [];
  for (let round = 0; round < 9; round++) {
    const start = performance.now();
    for (let i = 0; i < calls; i++) kept = run();
    times.push((performance.now() - start) / calls);
  }
  if (kept === Symbol.for("never")) console.log(kept);
  const median = times.sort((a, b) => a - b)[4]!;
  console.log(`${name.padEnd(44)} ${(median >= 1 ? `${median.toFixed(2)} ms` : `${(median * 1000).toFixed(2)} µs`).padStart(12)}   ${((median / 16.667) * 100).toFixed(2).padStart(7)}% of a frame`);
}

const spring = iui.iuiSpringMotion({ from: 0, to: 1, duration: 500, bounce: 0.3 });
let t = 0;
measure("sample a spring", () => spring.at((t = (t + 7) % 600)), 200_000);

const targets = Array.from({ length: 1000 }, () => ({ x: 0, y: 0 }));
const timeline = new iui.IuiTimeline().to(targets, { x: 100, y: 50 }, { duration: 1000 });
measure("move 1000 objects, two properties each", () => timeline.seek((t = (t + 7) % 1000), { silent: true }), 50);

const heart = iui.IuiPath.parse("M50 90 C10 60 0 30 25 15 C40 5 50 20 50 30 C50 20 60 5 75 15 C100 30 90 60 50 90 Z");
const morph = iui.iuiMorphPath(heart, "M10 10 H90 V90 H10 Z");
measure("morph between two shapes", () => morph((t = (t + 0.01) % 1)), 2000);

const stage = new iui.IuiStage({ width: 320, height: 180, background: "#ffffff" });
for (let i = 0; i < 100; i++) stage.add(new iui.IuiEllipse({ x: (i % 20) * 16 + 8, y: Math.floor(i / 20) * 36 + 18, radius: 7, fill: "#0f766e" }));
measure("draw 100 circles in software, 320 by 180", () => stage.toPixels(), 5);
measure("write 100 circles as SVG", () => stage.toSvg(), 20);

const css = Array.from({ length: 500 }, (_, i) => `.item-${i}:hover { color: #333; background: #fff; padding: ${i % 40}px; transition: color .2s }`).join("\n");
measure("audit 500 rules of CSS", () => iui.iuiAudit([{ path: "a.css", text: css }]), 5);
