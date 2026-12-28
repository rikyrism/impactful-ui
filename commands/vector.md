---
description: Measure, trim and morph SVG paths, or play JSON clips
argument-hint: "[path or file]"
disable-model-invocation: true
---

# vector

Paths: measuring, trimming, following, morphing. And vector clips stored as JSON.

## Quick answers

```sh
impactful-ui vector path "M0 0 H100 V50 Z"
impactful-ui vector morph "M0 0H10V10H0Z" "M5 0L10 10H0Z" --steps 5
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

Scripts inside clip files are never run. Effects, 3D layers, text along a path and text animators are not drawn.

## Mistakes to avoid

- Morphing between unrelated drawings. The middle is a blob. A quick cross-fade is clearer.
- A clip for something four lines of a timeline can do.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
