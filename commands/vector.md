---
description: Measure, morph and combine SVG paths, or play JSON clips
argument-hint: "[path or file]"
disable-model-invocation: true
---

# vector

Paths: measuring, trimming, following, morphing, combining. And vector clips stored as JSON.

## Quick answers

```sh
impactful-ui vector path "M0 0 H100 V50 Z"
impactful-ui vector morph "M0 0H10V10H0Z" "M5 0L10 10H0Z" --steps 5
impactful-ui vector combine subtract "M0 0H40V40H0Z" "M20 20H60V60H20Z"
impactful-ui vector offset "M0 0H40V40H0Z" --by 4 --join round
impactful-ui vector clip animation.json
```

`path` exits with 2 when the data is broken, and still measures the part before the mistake. `clip` lists what the player cannot show. Read that list before promising anything.

## Paths

```ts
import { IuiPath, IuiPathShape, IuiTimeline, iuiMorphPath } from "impactful-ui";

const route = IuiPath.parse("M20 80 C80 10 160 10 220 80");
const half = route.at(0.5); // a share of the length: { x, y, angle }
const shorter = route.slice(0.1, 0.9).toString();

const line = new IuiPathShape({ path: route, stroke: "#111", strokeWidth: 3, trimEnd: 0 });
const draw = new IuiTimeline().to(line, { trimEnd: 1 }, { duration: 700 });

const morph = iuiMorphPath("M0 0H40V40H0Z", "M20 0L40 40H0Z");
const between = morph(0.5);
```

Shapes with the same number of parts morph best. Parts without a partner grow out of a point.

## Combining

```ts
import { IuiCombinedShape, IuiEllipse, IuiPath, IuiRect, iuiCombinePaths, iuiOffsetPath } from "impactful-ui";

const square = IuiPath.parse("M0 0H40V40H0Z");
const bite = IuiPath.parse("M20 20H60V60H20Z");
const cut = iuiCombinePaths("subtract", [square, bite]); // or union, intersect, exclude
const halo = iuiOffsetPath(cut, 6, { join: "round" });

// The same as a node whose parts can move.
const moon = new IuiCombinedShape({
  kind: "subtract",
  fill: "#f04e23",
  parts: [new IuiEllipse({ x: 60, y: 60, radius: 40 }), new IuiRect({ x: 60, y: 20, width: 60, height: 80 })],
});
```

## Whole SVG files

`iuiReadSvg` turns a file into nodes, which can then be animated, changed and exported. Scripts, event handlers and unknown elements are dropped. `warnings` says what is missing.

```ts
import { IuiStage, iuiReadSvg } from "impactful-ui";

const { node, width, height, warnings } = iuiReadSvg(await (await fetch("/icon.svg")).text(), { color: "#0f766e" });
const stage = new IuiStage({ width, height, label: "Icon" });
stage.add(node);
if (warnings.length > 0) console.warn(warnings);
```

## Clips

```ts
import { IuiClipNode, IuiStage, IuiVectorClip } from "impactful-ui";

const clip = new IuiVectorClip(await (await fetch("/hello.json")).json());
if (clip.warnings.length > 0) console.warn(clip.warnings);
const node = new IuiClipNode({ source: clip });
const stage = new IuiStage({ width: clip.width, height: clip.height, label: "Hello" });
stage.add(node);
stage.mount(document.querySelector<HTMLElement>("#clip")!);
node.timeline({ repeat: Infinity }).play();
```

Scripts inside clip files are never run. Tint, fill, shadow and blur effects are shown, text can move letter by letter and run along a line, and masks can grow. Other effects and 3D layers are left out and listed in `warnings`.

## Mistakes to avoid

- Morphing between unrelated drawings. The middle is a blob. A quick cross-fade is clearer.
- A clip for something four lines of a timeline can do.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
