# Rendering budget

At 60 frames per second a frame has 16.7 ms, at 120 it has 8.3. The browser needs a good part of that, so plan 4 to 6 ms for scripts.

## What costs how much

| Change | Cost |
| --- | --- |
| `transform`, `opacity` | small, usually no new layout or paint |
| `color`, `background`, `box-shadow`, small `filter` | paint |
| `width`, `height`, `top`, `margin`, `font-size` | layout of everything that depends on it |

Blur costs area times radius. Large blurred layers, and `backdrop-filter` above moving content, are common reasons for stutter.

## Habits

1. Read first, write afterwards. In one frame: read in `measure`, write in `render`.

```ts
import { iuiDefaultScheduler } from "impactful-ui";

const scheduler = iuiDefaultScheduler();
const box = document.querySelector<HTMLElement>(".box")!;
scheduler.once("measure", () => {
  const { width } = box.getBoundingClientRect();
  scheduler.once("render", () => box.style.setProperty("--width", `${width}px`));
});
```

2. Move things with `iuiFlip` instead of animating their size.
3. Stop what nobody sees: `iuiPlayWhenVisible`.
4. Set `will-change` shortly before a movement and remove it afterwards.
5. Keep React out of it. `useIuiSpring` with `useIuiStyle` writes styles without rendering. Use `useIuiValue` only where the number itself is shown.
6. Let the browser run simple entrances: `iuiAnimateNative` stays smooth while scripts are busy.
7. Limit device pixels with `maxRatio` on large canvases.

## Which surface

| Moving things | Use |
| --- | --- |
| up to about a hundred page elements | page elements |
| hundreds, with text or links | SVG at the low end, else canvas |
| thousands | canvas |
| many lit faces | `IuiWebglSpace` |
| thousands of equal solids, or particles | `IuiSwarm` and `IuiParticles` in `IuiWebglSpace` |

These are starting points. Measure on a slow phone.

## Finding the cause

1. Record with the browser's performance panel while it stutters.
2. Long purple bars mean layout, green ones paint, yellow ones scripts.
3. Remove effects one at a time until it is smooth. The last one removed is the cause.

`npm run bench` in the repository shows what common work costs on your machine.
