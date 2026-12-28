import assert from "node:assert/strict";
import { test } from "node:test";
import { MessageChannel, Worker } from "node:worker_threads";
import { type IuiRenderOptions, iuiAskExport, iuiExportGif, iuiRenderFrames, iuiServeExports } from "../src/export/index.ts";
import { IuiText } from "../src/scene2d/index.ts";
import { IuiTimeline } from "../src/timeline/index.ts";
import { exportScenes } from "./fixtures/export-scenes.ts";

const near = (actual: number, expected: number, tolerance: number) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

async function frames(options: IuiRenderOptions) {
  const { stage, timeline } = exportScenes.square({ color: "#000000" });
  const all = [];
  for await (const { pixels } of iuiRenderFrames(stage, timeline, options)) all.push(pixels);
  return all;
}
/** Darkness of the middle row: how much there is and where. */
function row({ width, data }: { width: number; data: Uint8ClampedArray }) {
  const dark = Array.from({ length: width }, (_, x) => 1 - data[(10 * width + x) * 4]! / 255);
  const sum = dark.reduce((a, b) => a + b, 0);
  return { sum, middle: dark.reduce((a, b, x) => a + b * (x + 0.5), 0) / sum, reach: dark.filter((value) => value > 0.01).length, dark };
}

test("a shutter smears what moves and nothing else", async () => {
  const [sharp, soft, full] = await Promise.all([{}, { shutter: 0.5, samples: 16 }, { shutter: 1, samples: 32 }].map((more) => frames({ fps: 5, ...more })));
  const at = 2;
  const [a, b, c] = [sharp!, soft!, full!].map((list) => row(list[at]!)) as [ReturnType<typeof row>, ReturnType<typeof row>, ReturnType<typeof row>];
  // Light is neither lost nor moved. 30 units a second make 6 a frame.
  near(b.sum, a.sum, 0.1);
  near(b.middle, a.middle, 0.05);
  near(c.middle, a.middle, 0.05);
  near(b.reach, a.reach + 3, 1);
  near(c.reach, a.reach + 6, 1);
  assert.ok(b.dark[17]! > 0.99);
  const { stage, timeline } = exportScenes.square({ color: "#000" });
  await assert.rejects(iuiRenderFrames(stage, timeline, { shutter: 2 }).next(), /shutter/);
  await assert.rejects(iuiRenderFrames(stage, timeline, { shutter: 1, samples: 0 }).next(), /samples/);
});

test("a shutter works beyond the first pass of an endless timeline", async () => {
  const { stage } = exportScenes.square({ color: "#000" });
  const timeline = new IuiTimeline({ repeat: Infinity }).to(stage.children[0]!, { x: [0, 30] }, { duration: 1000, ease: "linear" });
  const middles: number[] = [];
  for await (const { pixels } of iuiRenderFrames(stage, timeline, { fps: 5, duration: 2000, shutter: 0.5 })) middles.push(row(pixels).middle);
  assert.equal(middles.length, 10);
  near(middles[7]!, middles[2]!, 0.05);
});

test("clear parts stay clear when frames are mixed", async () => {
  const { stage, timeline } = exportScenes.square({ color: "#ff0000" });
  stage.background = undefined;
  for await (const { pixels } of iuiRenderFrames(stage, timeline, { fps: 5, shutter: 1 })) {
    for (let i = 0; i < pixels.data.length; i += 4) if (pixels.data[i + 3]! > 8) assert.deepEqual([...pixels.data.slice(i, i + 3)], [255, 0, 0]);
  }
});

test("a worker gives the same file as the page", async () => {
  const worker = new Worker(new URL("./fixtures/export-worker.ts", import.meta.url));
  try {
    const progress: number[] = [];
    const options = { fps: 10, shutter: 0.5, samples: 4 };
    const [gif, png, pixels] = await Promise.all([
      iuiAskExport(worker, { scene: "square", format: "gif", input: { color: "#0f766e" }, options, onProgress: (done, total) => progress.push(done / total) }),
      iuiAskExport(worker, { scene: "square", format: "png", input: { color: "#0f766e" }, options: { fps: 2 } }),
      iuiAskExport(worker, { scene: "square", format: "pixels", input: { color: "#000000" }, options: { fps: 2 } }),
    ]);
    const { stage, timeline } = exportScenes.square({ color: "#0f766e" });
    assert.deepEqual(Buffer.from(gif), Buffer.from(await iuiExportGif(stage, timeline, options)));
    assert.equal(progress.at(-1), 1);
    assert.deepEqual([png.length, String.fromCharCode(...png[0]!.slice(1, 4))], [2, "PNG"]);
    assert.deepEqual([pixels.length, pixels[0]!.width, pixels[0]!.data.length], [2, 40, 3200]);
    await assert.rejects(iuiAskExport(worker, { scene: "nothing", format: "gif" }), /no scene named "nothing"/);
    await assert.rejects(iuiAskExport(worker, { scene: "toString", format: "gif" }), /no scene named/);
    await assert.rejects(iuiAskExport(worker, { scene: "broken", format: "gif" }), /no such drawing/);
    await assert.rejects(iuiAskExport(worker, { scene: "square", format: "gif", input: () => {} }), /plain data/);
  } finally {
    await worker.terminate();
  }
});

test("an export can be stopped", async () => {
  const { port1, port2 } = new MessageChannel();
  let gone = 0;
  const stop = iuiServeExports({ long: () => ({ ...exportScenes.square({ color: "#000" }), dispose: () => void gone++ }) }, port1);
  const control = new AbortController();
  const asked = iuiAskExport(port2, { scene: "long", format: "gif", options: { fps: 1000 }, signal: control.signal, onProgress: () => control.abort() });
  await assert.rejects(asked, { code: "aborted" });
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(gone, 1);
  await assert.rejects(iuiAskExport(port2, { scene: "long", format: "gif", signal: AbortSignal.abort() }), { code: "aborted" });
  const texts: string[][] = [];
  const stopText = iuiServeExports({ text: () => { const made = exportScenes.square({ color: "#000" }); made.stage.add(new IuiText({ text: "Hi" })); return made; } }, port1);
  stop();
  await iuiAskExport(port2, { scene: "text", format: "gif", options: { fps: 1 }, onSkipped: (kinds) => texts.push(kinds) });
  assert.deepEqual(texts, [["text"]]);
  stopText();
  port1.close();
  port2.close();
});
