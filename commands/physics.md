---
description: Tune springs, throws and dragging, or get a CSS easing
argument-hint: "[element or feel]"
disable-model-invocation: true
---

# physics

Movement that comes from forces: springs, coasting, limits. For several things in order, see [timeline](timeline.md).

## Quick answers

```sh
impactful-ui physics spring snappy
impactful-ui physics spring --duration 500 --bounce 0.2 --json
impactful-ui physics throw --velocity 1800 --min 0 --max 600
```

`spring` prints a `linear()` curve and its duration, ready for CSS. Use both together. The curve alone, on another duration, is no longer that spring.

## Pick a movement

| Situation | Use |
| --- | --- |
| The target can change while it moves | `IuiMover` with `.to()` |
| It has to arrive at a known time | `IuiMover` with `.glide()` |
| Let go of by a hand | `IuiMover` with `.release()` |
| Plain CSS, never interrupted | `iuiEaseToCss(iuiSpringEase(...).ease)` |
| A page element that people drag | `iuiDragElement` |

## Example

```ts
import { IuiMover } from "impactful-ui";

const x = new IuiMover(0, { spring: { duration: 350, bounce: 0.1 } });
x.onChange((value) => {
  document.querySelector<HTMLElement>(".card")!.style.translate = `${value}px`;
});
x.to(200);
x.to(-50); // keeps the present speed, so nothing jumps
```

Describe a spring by `duration` and `bounce`, or by `stiffness`, `damping` and `mass`, never by both. Ready ones: `snappy` for controls, `gentle` for panels, `lively` for small playful things, `heavy` for large areas.

## Dragging

```ts
import { iuiDragElement } from "impactful-ui";

const card = document.querySelector<HTMLElement>(".card")!;
const drag = iuiDragElement(card, { axis: "x", bounds: card.parentElement! });
drag.moveTo({ x: 120 }); // for buttons and arrow keys
drag.dispose();
```

Dragging alone shuts out keyboards. Always offer buttons or keys that do the same.

## Sorting and zooming by hand

```ts
import { iuiPinchZoom, iuiSortable } from "impactful-ui";

iuiSortable(document.querySelector<HTMLElement>("#tasks")!, { handle: ".grip", onSort: ({ from, to }) => console.log(from, to) });
iuiPinchZoom(document.querySelector<HTMLElement>(".photo img")!, { max: 5 });
```

Entries can also be sorted with the keyboard: space, arrows, space. `say` translates what is read aloud meanwhile.

## Mistakes to avoid

- Bounce on dialogs, forms or data. It reads as a toy.
- Velocity is in units per second, time in milliseconds.
- A spring started anew on every pointer move. Call `track(value, velocity)` while held and `release()` afterwards.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
