---
description: Draw and animate a scene on canvas or as SVG
argument-hint: "[what to draw]"
disable-model-invocation: true
---

# scene2d

Drawn scenes that look the same on canvas, in SVG and as pixels without a browser.

## Quick answers

```sh
impactful-ui scene2d render scene.mjs --out still.svg --time 400
impactful-ui scene2d render scene.mjs --out still.png --scale 2
```

## A scene module

The tool loads a module whose default export gets the library and returns a stage with a timeline. The tool runs that file, so only pass files you trust.

```js
export default ({ IuiStage, IuiRect, IuiTimeline }) => {
  const stage = new IuiStage({ width: 320, height: 180, background: "#ffffff", label: "A box moves" });
  const box = new IuiRect({ x: 20, y: 70, width: 40, height: 40, radius: 8, fill: "#0f766e" });
  stage.add(box);
  return { stage, timeline: new IuiTimeline().to(box, { x: 260 }, { duration: 800 }) };
};
```

## On a page

```ts
import { IuiEllipse, IuiStage, IuiText, iuiDraggable } from "impactful-ui";

const stage = new IuiStage({ width: 480, height: 270, label: "Drag the dot" });
const dot = new IuiEllipse({ x: 240, y: 135, radius: 18, fill: "#f04e23", cursor: "grab" });
stage.add(dot, new IuiText({ x: 240, y: 40, text: "Drag me", size: 18, align: "center" }));
iuiDraggable(dot, stage);
stage.mount(document.querySelector<HTMLElement>("#scene")!, { renderer: "canvas" });
```

Setting a property is all it takes. The stage redraws once in the next frame, and not at all while nothing changes.

## Canvas or SVG

| | Canvas | SVG |
| --- | --- | --- |
| Many moving things | better | slow beyond a few hundred |
| Sharp when zoomed | redrawn at the device ratio | always |
| Styled or read by the page | no | yes |

Nodes: `IuiGroup`, `IuiRect`, `IuiEllipse`, `IuiArc`, `IuiStar`, `IuiLine`, `IuiPathShape`, `IuiText`, `IuiImage`, `IuiClipNode`. Later children lie on top. Positions belong to the parent, angles are degrees and grow clockwise.

Also `IuiPathText` for text along a line, and `IuiCombinedShape` for shapes that cut each other. Every node takes `filter`, `shadow`, `blur`, `blend`, `clip` and `mask`, with the same result on every surface.

## Working in a scene

```ts
import { IuiGroup, IuiRect, IuiStage, IuiTransformFrame, iuiChangeScene, iuiPanZoom } from "impactful-ui";

const stage = new IuiStage({ width: 640, height: 360, label: "Floor plan" });
const map = new IuiGroup();
const desk = new IuiRect({ x: 80, y: 60, width: 120, height: 60, fill: "#0f766e", label: "Desk", role: "button" });
map.add(desk);
stage.add(map);
stage.mount(document.querySelector<HTMLElement>("#plan")!);

const view = iuiPanZoom(stage, map, { min: 0.5, max: 8 });
view.fit(desk, { padding: 40, duration: 400 });

const frame = new IuiTransformFrame(stage); // resize, turn and move by hand
stage.add(frame);
desk.on("click", () => void frame.attach(desk));

const next = new IuiGroup();
stage.add(next);
iuiChangeScene(map, next, "wipe", { size: stage, toward: "left" }).play();
```

Give nodes that can be clicked a `label` and a `role`. They can then be reached with Tab, pressed with Enter or Space, and are read aloud, also on canvas.

## Mistakes to avoid

- A stage without `label`. Nobody can guess what a canvas shows.
- Important text or controls that exist only inside a canvas.
- Text in files rendered without a browser. The software renderer has no fonts and tells you what it left out. Use paths there.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
