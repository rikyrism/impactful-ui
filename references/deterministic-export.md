# Deterministic export

The same scene gives the same bytes, today and next year, on every machine. That makes exports testable and changes visible in reviews.

## How it works

1. Frame times are computed from the frame number, not read from a clock. Frame `n` is at `n * 1000 / fps`.
2. The timeline is set to that time. What it shows depends on nothing else.
3. The software renderer turns the scene into pixels, without fonts, graphics drivers or browser versions.
4. With a `shutter`, several fixed moments around each frame are averaged. That is just as repeatable.
5. The palette is built from all frames in a fixed order.

GIF stores times in hundredths of a second. The error is carried over to the next frame, so the total length stays right.

## Rules for scenes

- Movement belongs in the timeline. `Date.now()`, `setTimeout` and `requestAnimationFrame` break it.
- Randomness needs a seed:

```ts
import { IuiEllipse, IuiRandom } from "impactful-ui";

const random = new IuiRandom("stars");
const stars = Array.from({ length: 50 }, () => new IuiEllipse({ x: random.next() * 640, y: random.next() * 360, radius: 1.5, fill: "#fff" }));
```

- Do not depend on what the last frame did. Compute everything from the present time.
- Load data and pictures before the export starts.

## What needs a browser

Text and pictures from addresses are not drawn by the software renderer. It lists them in `skipped`, and the command line prints them. Turn text into paths, or render in a page:

```ts
import { IuiStage, IuiText, IuiTimeline, iuiRenderFrames } from "impactful-ui";

const stage = new IuiStage({ width: 320, height: 80 });
const title = new IuiText({ x: 20, y: 40, text: "Hello", size: 32 });
stage.add(title);
const canvas = new OffscreenCanvas(320, 80);
const context = canvas.getContext("2d", { willReadFrequently: true })!;
const frames = iuiRenderFrames(stage, new IuiTimeline().to(title, { x: 200 }), {
  fps: 30,
  capture: () => {
    context.clearRect(0, 0, 320, 80);
    stage.renderToContext(context);
    return context.getImageData(0, 0, 320, 80);
  },
});
for await (const { index, pixels } of frames) console.log(index, pixels.width);
```

Such frames depend on the fonts and the browser, so they can differ between machines.

## Testing an export

Render twice and compare the bytes. Or keep a hash in the test and look at the picture whenever it changes.
