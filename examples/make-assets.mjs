import { mkdir, writeFile } from "node:fs/promises";
import * as iui from "../src/index.ts";
import { drawLogo } from "./logo.mjs";
import { drawShowcase } from "./showcase.mjs";

// Run with: node examples/make-assets.mjs
await mkdir("assets", { recursive: true });
const save = async (name, width, height, ink, build, background) => {
  const stage = new iui.IuiStage({ width, height, label: "impactful-ui", background });
  build(stage, drawLogo(iui, ink));
  await writeFile(`assets/${name}.svg`, `${stage.toSvg()}\n`);
};
const wide = (stage, { mark, word }) => {
  mark.assign({ x: 6, y: 6 });
  word.assign({ x: 76, y: 20 });
  stage.add(mark, word);
};
await save("logo-light", 404, 66, "#15171a", wide);
await save("logo-dark", 404, 66, "#f4f4f2", wide);
await save("icon", 64, 64, "#15171a", (stage, { mark }) => {
  mark.assign({ x: 8, y: 5 });
  stage.add(new iui.IuiRect({ width: 64, height: 64, radius: 14, fill: "#f4f4f2" }), mark);
});

for (const [scheme, colors] of Object.entries({
  light: { ink: "#15171a", soft: "#a9adb3", line: "#e3e4e6" },
  dark: { ink: "#f4f4f2", soft: "#666b73", line: "#2b2f36" },
})) {
  const stage = new iui.IuiStage({ width: 1200, height: 540, label: "Six drawings made with impactful-ui: springs, timelines, 3D, paths, math and themes" });
  drawShowcase(iui, stage, { ...colors, scheme });
  await writeFile(`assets/showcase-${scheme}.svg`, `${stage.toSvg()}\n`);
}
