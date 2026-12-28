import { ACCENT } from "./logo.mjs";

/** Six drawings on one sheet, one for each large part of the library. Everything is worked out, nothing is drawn by hand. */
const TILE = { width: 400, height: 270 };
const LABELS = ["Springs", "Timelines", "3D", "Paths", "Math", "Themes"];

export function drawShowcase(iui, stage, { ink, soft, line, scheme }) {
  const { IuiEllipse, IuiGroup, IuiLine, IuiPathShape, IuiRect, IuiText } = iui;
  const stroke = (path, color, width = 3) => new IuiPathShape({ path, stroke: color, strokeWidth: width, cap: "round", join: "round", fill: null });

  const springs = () => {
    const curve = (bounce) => {
      const motion = iui.iuiSpringMotion({ from: 176, to: 76, duration: 420, bounce });
      const points = Array.from({ length: 81 }, (_, i) => `${36 + i * 4.1} ${motion.at(i * 15).value.toFixed(2)}`);
      return `M${points.join("L")}`;
    };
    return [new IuiLine({ points: [{ x: 36, y: 76 }, { x: 364, y: 76 }], stroke: line, strokeWidth: 2, dash: [2, 8], cap: "round" }), stroke(curve(0), soft), stroke(curve(0.35), soft), stroke(curve(0.65), ACCENT, 5)];
  };

  const timelines = () => {
    const delay = iui.iuiStagger(39, { from: "center" });
    return Array.from({ length: 7 }, (_, i) => {
      const x = 36 + delay(null, i, 7);
      return [new IuiRect({ x: 36, y: 40 + i * 22, width: 328, height: 10, radius: 5, fill: line }), new IuiRect({ x, y: 40 + i * 22, width: 210, height: 10, radius: 5, fill: i === 3 ? ACCENT : soft })];
    }).flat();
  };

  const space = () => {
    const view = new iui.IuiSpaceView({ width: 400, height: 220, camera: new iui.IuiCamera({ perspective: 700 }) });
    view.world.add(new iui.IuiMesh({ geometry: iui.iuiTorusGeometry(66, 27, 40, 18), fill: ACCENT, rotateX: 58, rotateY: 24 }));
    return [view];
  };

  const paths = () => {
    const blend = iui.iuiMorphPath(iui.iuiStarPath(0, 0, 26, 24, 5), iui.iuiStarPath(0, 0, 84, 40, 5));
    const steps = [0, 0.25, 0.5, 0.75, 1].map((t) => stroke(blend(t), t === 1 ? ACCENT : soft, t === 1 ? 5 : 2.5));
    return [new IuiGroup({ x: 200, y: 118, children: steps })];
  };

  const math = () => {
    const plane = { x: iui.iuiLinearScale([-7, 7], [36, 364]), y: iui.iuiLinearScale([-0.45, 1.15], [190, 36]) };
    const f = iui.iuiParseExpression("sin(2x) / (2x)");
    const wave = (x) => (x === 0 ? 1 : f(x));
    const zero = plane.y.toRange(0);
    return [
      new IuiPathShape({ path: iui.iuiPlotArea(plane, wave, -Math.PI / 2, Math.PI / 2), fill: ACCENT, opacity: 0.22 }),
      new IuiLine({ points: [{ x: 36, y: zero }, { x: 364, y: zero }], stroke: line, strokeWidth: 2, cap: "round" }),
      new IuiLine({ points: [{ x: 200, y: 30 }, { x: 200, y: 196 }], stroke: line, strokeWidth: 2, cap: "round" }),
      stroke(iui.iuiPlotFunction(plane, wave), ACCENT, 5),
    ];
  };

  const themes = () => {
    const accents = [ACCENT, "#0f766e", "#6d5bd0", "#b7791f"];
    return accents.flatMap((accent, i) => {
      const roles = iui.iuiCreatePalette({ accent, scheme });
      return ["accent", "ink", "inkMuted", "lineStrong", "accentTint"].map((role, j) => new IuiEllipse({ x: 53 + j * 73.5, y: 48 + i * 46, radius: 17, fill: roles[role], stroke: line, strokeWidth: 1.5 }));
    });
  };

  [springs, timelines, space, paths, math, themes].forEach((draw, i) => {
    const label = new IuiText({ x: 36, y: 238, text: LABELS[i], size: 21, weight: 600, fill: ink, font: "system-ui, -apple-system, 'Segoe UI', sans-serif", baseline: "middle" });
    stage.add(new IuiGroup({ x: (i % 3) * TILE.width, y: Math.floor(i / 3) * TILE.height, children: [...draw(), label] }));
  });
  stage.add(...[1, 2].map((n) => new IuiLine({ points: [{ x: n * TILE.width, y: 20 }, { x: n * TILE.width, y: 520 }], stroke: line, strokeWidth: 1.5 })), new IuiLine({ points: [{ x: 20, y: TILE.height }, { x: 1180, y: TILE.height }], stroke: line, strokeWidth: 1.5 }));
}
