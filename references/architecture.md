# Architecture

One package, ten modules and a React adapter. Each layer uses only the ones above it in this list, apart from small shared helpers.

| Module | Holds |
| --- | --- |
| `core` | errors, math, seeded randomness, colours, mixing values, matrices, signals, scopes, the frame scheduler |
| `physics` | springs, coasting, limits, `IuiMover` |
| `vector` | paths, shapes, strokes, morphing, combining, JSON clips |
| `timeline` | easing, stagger, `IuiTimeline`, scrubbing, checks for jumps |
| `scene2d` | nodes, canvas, SVG and software surfaces, filters, pointers, keyboard access, SVG files, `IuiStage` |
| `spatial3d` | vectors, camera, solids, swarms, particles, picking, CSS and WebGL output |
| `math-anim` | scales, axes, plots, formulas, graphs |
| `export` | palettes, GIF, PNG, sprite sheets, frame by frame rendering, workers |
| `craft` | contrast, themes, the motion guard, the audit |
| `dom` | layout moves, scroll links, text effects, marquees, gestures, sorting |
| `react` | hooks and components, only through `impactful-ui/react` |

## Ideas that hold everywhere

**Time goes in, a picture comes out.** `timeline.seek(t)` gives the same state no matter what happened before. This is why scrubbing, reversing, testing and exporting need no special cases.

**One clock.** `IuiScheduler` runs the phases input, measure, update, derive, render and settle once per frame, and sleeps when nobody needs it. Reading layout belongs in `measure` and writing in `render`. Tests and exports bring their own clock.

**Nodes know what changed.** Setting a property marks a node as moved, reshaped or repainted, and the stage draws once in the next frame.

**One drawing, many surfaces.** Nodes draw on an `IuiSurface`. Canvas, SVG and software pixels are three of them, and you can write another.

**Owned things end together.** Whatever is made inside an `IuiScope` ends with it. Disposing twice is harmless.

```ts
import { IuiMover, IuiScope, iuiWhenVisible } from "impactful-ui";

const scope = new IuiScope();
scope.run(() => {
  const x = new IuiMover();
  iuiWhenVisible(document.body, () => void x.to(100));
});
scope.dispose(); // the mover and the observer are gone
```

**Errors say what to do.** Wrong input throws an `IuiError` with a `code`: `invalid-argument`, `invalid-state`, `parse-failed`, `unsupported`, `aborted`, `timeout`, `cycle` or `failed`.

## Servers

Importing the library touches no browser object. Paths, scenes, exports, themes and audits work in Node. Whatever needs a page throws `unsupported` when called without one. React components render their first state on the server, and scenes send an empty box of the right shape.

## Conventions

Time is in milliseconds, speed in units per second, angles in degrees and clockwise, colours any CSS colour, progress from 0 to 1.
