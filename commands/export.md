---
description: Turn a scene into a GIF, PNG frames or a sprite sheet
argument-hint: "[scene or idea]"
disable-model-invocation: true
---

# export

Turns a scene module into files. The same input gives the same bytes on every machine. See [scene2d](scene2d.md) for what a scene module looks like.

## Commands

```sh
impactful-ui export gif scene.mjs --out demo.gif --fps 25 --colors 64
impactful-ui export frames scene.mjs --out frames --fps 30 --scale 2
impactful-ui export gif scene.mjs --out soft.gif --shutter 0.5
impactful-ui export sprites scene.mjs --out sheet --fps 12 --name spark
```

Export starts nothing on its own and overwrites the files it names. Check the folder first.

## Pick a format

| Need | Format |
| --- | --- |
| A README, chat or mail | GIF |
| Video, joined by another tool | frames |
| A short loop on a page, without script | sprites |
| Live, sharp and interactive | none: mount the stage |

## Smaller GIFs

1. Fewer colours: flat drawings need 16 to 64.
2. 20 to 25 frames per second. GIF counts in hundredths of a second, so the times are spread to stay exact on average.
3. Smaller size. File size follows the area that changes.
4. `--dither 0` for flat colours. Dithering helps gradients and costs a lot of space.

## In code

```ts
import { IuiEllipse, IuiStage, IuiTimeline, iuiExportGif } from "impactful-ui";

const stage = new IuiStage({ width: 160, height: 90, background: "#ffffff" });
const dot = new IuiEllipse({ x: 20, y: 45, radius: 10, fill: "#f04e23" });
stage.add(dot);
const timeline = new IuiTimeline().to(dot, { x: 140 }, { duration: 1000 });
const bytes = await iuiExportGif(stage, timeline, { fps: 25, colors: 16 });
const address = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/gif" }));
```

Pass `signal` to cancel and `onProgress` to show how far it is.

`shutter` smears what moves fast, as a camera does: 0.5 looks like film. Every frame is then drawn `samples` times, 8 by default, so it takes that much longer.

## Without holding up the page

Build the scene inside a worker, and ask for the file from the page:

```ts
// export-worker.ts
import { IuiRect, IuiStage, IuiTimeline, iuiServeExports } from "impactful-ui";

iuiServeExports({
  intro: ({ color }: { color: string }) => {
    const stage = new IuiStage({ width: 320, height: 180, background: "#ffffff" });
    const box = new IuiRect({ y: 70, width: 40, height: 40, fill: color });
    stage.add(box);
    return { stage, timeline: new IuiTimeline().to(box, { x: 280 }, { duration: 800 }) };
  },
});
```

```ts
import { iuiAskExport } from "impactful-ui";

const worker = new Worker(new URL("./export-worker.js", import.meta.url), { type: "module" });
const bytes = await iuiAskExport(worker, { scene: "intro", format: "gif", input: { color: "#0f766e" }, options: { fps: 25 }, onProgress: (done, total) => console.log(done / total) });
```

`onSkipped` tells what could not be drawn, such as text. `renderer: "canvas"` in the options draws with the browser and its fonts instead. Workers of Node.js fit as well.

## Before you hand it over

- Open the first, middle and last frame and look at them.
- For loops, run `timeline check` with `--loop yes`.
- Report what the command says was not drawn. Text and pictures from the web need a browser: pass `capture` there.

---

The rules that always hold, and how to run the tool, are in [SKILL.md](../SKILL.md). Installed as a plugin, this folder is `${CLAUDE_PLUGIN_ROOT}/commands`.
