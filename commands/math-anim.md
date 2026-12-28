---
description: Plot functions and animate graphs, formulas and algebra
argument-hint: "[function or idea]"
disable-model-invocation: true
---

# math-anim

Plots, graphs and formulas that move in step with an explanation.

## Quick answers

```sh
impactful-ui math-anim plot "sin(x) / x" --from -20 --to 20 --out plot.svg
impactful-ui math-anim integrate "x^2" --from 0 --to 3
```

Expressions know `+ - * / ^`, brackets, `pi`, `tau`, `e` and functions such as `sin`, `sqrt`, `ln`, `log`, `abs`, `min`, `mod`. `2x` means `2 * x`. They are parsed, never run as code, so text from users is safe.

## Example

```ts
import { IuiAxes, IuiStage, IuiTimeline, iuiParseExpression } from "impactful-ui";

const f = iuiParseExpression("x^2 / 4");
const stage = new IuiStage({ width: 640, height: 400, label: "Graph of x squared over four" });
const axes = new IuiAxes({ x: 40, y: 30, width: 560, height: 330, xFrom: -4, xTo: 4, yFrom: -1, yTo: 5 });
const curve = axes.plot(f, { stroke: "#0f766e", strokeWidth: 3, trimEnd: 0 });
stage.add(axes);
stage.mount(document.querySelector<HTMLElement>("#plot")!);

new IuiTimeline()
  .to(curve, { trimEnd: 1 }, { duration: 900 })
  .to(axes, { xFrom: -8, xTo: 8, yTo: 17 }, { at: "after+300", duration: 700 })
  .play();
```

Changing the limits of the axes moves the curves along, because they are drawn from the function and not from a picture.

## Formulas

```ts
import { IuiStepText, IuiTimeline } from "impactful-ui";

const formula = new IuiStepText({ steps: ["2x + 4 = 10", "2x = 6", "x = 3"], size: 36 });
new IuiTimeline().to(formula, { step: 2 }, { duration: 2400, ease: "linear" }).play();
```

Parts that stay glide to their new place, so the eye can follow what changed.

Also here: `iuiDerivative`, `iuiIntegrate`, `iuiTangentLine`, `iuiAreaBars`, `iuiStreamlines`, `IuiNumber` and the graph layouts `iuiTreeLayout`, `iuiLayeredLayout`, `iuiSpringLayout`, `iuiCircleLayout`.

## Mistakes to avoid

- Two new ideas in one movement. Show one, hold still, then show the next.
- An area below the curve without a base line at zero.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
