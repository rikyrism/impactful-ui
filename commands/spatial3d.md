---
description: Place things in 3D space with cameras, solids and layouts
argument-hint: "[what to build]"
disable-model-invocation: true
---

# spatial3d

Depth for a purpose: showing an object from several sides, or placing items around the viewer.

## Quick answers

```sh
impactful-ui spatial3d layout ring --count 8 --width 220 --gap 24
impactful-ui spatial3d layout grid --count 9 --columns 3 --json
```

This prints one CSS transform per item. Put `perspective` on the parent and `transform-style: preserve-3d` on the layer that holds them.

## Pick a way to draw

| Content | Use |
| --- | --- |
| Real page elements, links, text | `IuiCssSpace` |
| A few solids, also in SVG and exports | `IuiSpaceView` inside a stage |
| Many faces, or solids that cut through each other | `IuiWebglSpace` |

All three use the same nodes and camera. The origin is the middle of the view, x goes right, y goes **down** and z comes toward the viewer.

## Example

```ts
import { IuiCamera, IuiMesh, IuiOrbit, IuiSpaceView, IuiStage, IuiTimeline, iuiBoxGeometry } from "impactful-ui";

const camera = new IuiCamera({ perspective: 800 });
const view = new IuiSpaceView({ width: 480, height: 320, camera });
const box = new IuiMesh({ geometry: iuiBoxGeometry(120, 120, 120), fill: "#0f766e", rotateX: -20 });
view.world.add(box);
const stage = new IuiStage({ width: 480, height: 320, label: "A turning box" });
stage.add(view);
const host = document.querySelector<HTMLElement>("#space")!;
stage.mount(host);
new IuiTimeline({ repeat: Infinity }).to(box, { rotateY: 360 }, { duration: 9000, ease: "linear" }).play();
new IuiOrbit(camera).bind(host);
```

## Page elements in space

```ts
import { IuiCamera, IuiCssSpace, IuiSpaceNode, iuiRingLayout } from "impactful-ui";

const host = document.querySelector<HTMLElement>("#ring")!;
const space = new IuiCssSpace(host, new IuiCamera({ perspective: 1000, z: 900 }));
const layout = iuiRingLayout(220, { gap: 24 });
const cards = [...host.querySelectorAll<HTMLElement>(".card")];
cards.forEach((card, i) => space.attach(card, new IuiSpaceNode(layout(i, cards.length))));
```

## Mistakes to avoid

- Endless turning next to text. Stop it for less motion, and give any loop longer than five seconds a pause button.
- `IuiSpaceView` for solids that cross. It sorts whole faces. Use `IuiWebglSpace`.
- Starting WebGL far below the fold. Wrap it in `iuiWhenVisible`.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
