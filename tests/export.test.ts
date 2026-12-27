import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { test } from "node:test";
import { IuiError, IuiRandom } from "../src/core/index.ts";
import { ByteWriter } from "../src/export/bytes.ts";
import { iuiCompressIndices } from "../src/export/gif.ts";
import {
  IuiGifWriter,
  IuiPaletteBuilder,
  iuiEncodePng,
  iuiPngAddress,
  iuiExportGif,
  iuiFrameTimes,
  iuiMapToPalette,
  iuiPackSprites,
  iuiRenderFrames,
  iuiSpriteCss,
} from "../src/export/index.ts";
import { IuiEllipse, type IuiPixels, IuiRect, IuiStage } from "../src/scene2d/index.ts";
import { IuiTimeline } from "../src/timeline/index.ts";

/** Independent reader, written from the format description and sharing nothing with the encoder. */
function unpack(bytes: Uint8Array, at: number): { indices: number[]; end: number } {
  const start = bytes[at++]!;
  const data: number[] = [];
  while (bytes[at] !== 0) {
    data.push(...bytes.subarray(at + 1, at + 1 + bytes[at]!));
    at += bytes[at]! + 1;
  }
  const [reset, stop] = [1 << start, (1 << start) + 1];
  let [bit, width] = [0, start + 1];
  let table: number[][] = [];
  let last: number[] | null = null;
  const indices: number[] = [];
  const restart = () => {
    table = Array.from({ length: stop + 1 }, (_, i) => [i]);
    width = start + 1;
    last = null;
  };
  restart();
  for (;;) {
    let code = 0;
    for (let i = 0; i < width; i++, bit++) code |= ((data[bit >> 3]! >> (bit & 7)) & 1) << i;
    if (code === stop) break;
    if (code === reset) {
      restart();
      continue;
    }
    const entry: number[] = table[code] ?? [...last!, last![0]!];
    assert.ok(code <= table.length, "code from the future");
    for (const index of entry) indices.push(index);
    if (last && table.length < 4096) table.push([...last, entry[0]!]);
    if (table.length === 1 << width && width < 12) width++;
    last = entry;
  }
  assert.equal(Math.ceil(bit / 8), data.length, "bytes left over");
  return { indices, end: at + 1 };
}

function readGif(bytes: Uint8Array) {
  const short = (i: number) => bytes[i]! | (bytes[i + 1]! << 8);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 6)), "GIF89a");
  const [width, height] = [short(6), short(8)];
  let at = 13;
  let repeat: number | null = null;
  const frames: { delay: number; pixels: number[]; area: number }[] = [];
  let screen = new Array<number>(width * height).fill(-1);
  let control = { dispose: 0, clear: -1, delay: 0 };
  while (bytes[at] !== 0x3b) {
    if (bytes[at] === 0x21 && bytes[at + 1] === 0xf9) {
      const flags = bytes[at + 3]!;
      control = { dispose: flags >> 2, clear: flags & 1 ? bytes[at + 6]! : -1, delay: short(at + 4) };
      at += 8;
    } else if (bytes[at] === 0x21) {
      repeat = short(at + 16);
      at += 19;
    } else {
      assert.equal(bytes[at], 0x2c);
      const [x, y, w, h] = [short(at + 1), short(at + 3), short(at + 5), short(at + 7)];
      const count = 2 << (bytes[at + 9]! & 7);
      const colors = at + 10;
      const { indices, end } = unpack(bytes, colors + count * 3);
      assert.equal(indices.length, w * h);
      indices.forEach((index, i) => {
        if (index === control.clear) return;
        const c = colors + index * 3;
        screen[(y + Math.floor(i / w)) * width + x + (i % w)] = (bytes[c]! << 16) | (bytes[c + 1]! << 8) | bytes[c + 2]!;
      });
      frames.push({ delay: control.delay, pixels: [...screen], area: w * h });
      if (control.dispose === 2) screen = screen.fill(-1);
      at = end;
    }
  }
  assert.equal(at, bytes.length - 1);
  return { width, height, repeat, frames };
}

const picture = (width: number, height: number, color: (x: number, y: number) => readonly number[]): IuiPixels => ({
  width,
  height,
  data: new Uint8ClampedArray(Array.from({ length: width * height }, (_, i) => color(i % width, Math.floor(i / width))).flat()),
});

test("compression round-trips for every depth, size and content", () => {
  const random = new IuiRandom(9);
  for (const colors of [1, 2, 3, 4, 5, 16, 17, 128, 255, 256]) {
    const bits = Math.max(1, Math.ceil(Math.log2(colors)));
    for (const size of [1, 2, 3, 254, 255, 256, 257, 5000]) {
      for (const make of [() => random.int(0, colors - 1), () => 0, (i: number) => Math.floor(i / 7) % colors]) {
        const input = Uint8Array.from({ length: size }, (_, i) => make(i));
        const out = new ByteWriter();
        iuiCompressIndices(input, bits, out);
        assert.deepEqual(unpack(out.finish(), 0).indices, [...input], `${colors} colours, ${size} pixels`);
      }
    }
  }
  const noise = Uint8Array.from({ length: 70000 }, () => random.int(0, 255));
  const out = new ByteWriter();
  iuiCompressIndices(noise, 8, out);
  assert.deepEqual(unpack(out.finish(), 0).indices, [...noise]);
});

test("few colours stay exact and many are reduced sensibly", () => {
  const flat = picture(4, 1, (x) => [[255, 0, 0, 255], [1, 2, 3, 255], [250, 128, 7, 255], [9, 9, 9, 0]][x]!);
  const exact = new IuiPaletteBuilder().add(flat).build();
  assert.deepEqual([...exact].sort(), [[1, 2, 3], [250, 128, 7], [255, 0, 0]]);
  const blend = picture(64, 64, (x, y) => [x * 4, y * 4, 128, 255]);
  const errorOf = (colors: number) => {
    const palette = new IuiPaletteBuilder().add(blend).build({ colors });
    assert.ok(palette.length <= colors);
    const indices = iuiMapToPalette(blend, palette);
    return indices.reduce((sum, index, i) => sum + palette[index]!.reduce((s, c, k) => s + (c - blend.data[i * 4 + k]!) ** 2, 0), 0) / 4096;
  };
  assert.ok(errorOf(256) < 60 && errorOf(16) < 900 && errorOf(256) < errorOf(16));
  const kept = new IuiPaletteBuilder().add(blend).build({ colors: 8, keep: ["#123456"] });
  assert.deepEqual(kept[0], [0x12, 0x34, 0x56]);
  assert.throws(() => new IuiPaletteBuilder().build({ colors: 1 }), IuiError);
});

test("dithering keeps the average colour", () => {
  const gray = picture(16, 16, () => [100, 100, 100, 255]);
  const palette = [[0, 0, 0], [255, 255, 255]] as const;
  const average = (dither: number) => iuiMapToPalette(gray, palette, { dither }).reduce((sum, i) => sum + i, 0) / 256;
  assert.equal(average(0), 0);
  assert.ok(Math.abs(average(1) - 100 / 255) < 0.12);
});

test("gif frames decode to the right pictures with small updates", () => {
  const frame = (at: number) => picture(20, 10, (x, y) => (x === at && y === 3 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
  const encoder = new IuiGifWriter(20, 10, { repeat: 3 });
  for (const at of [0, 1, 1, 2]) encoder.add(frame(at), 100);
  const gif = readGif(encoder.finish());
  assert.equal(gif.repeat, 3);
  assert.deepEqual(gif.frames.map((f) => f.delay), [10, 20, 10]);
  assert.deepEqual(gif.frames.map((f) => f.area), [200, 2, 2]);
  for (const [i, at] of [0, 1, 2].entries()) {
    assert.deepEqual(gif.frames[i]!.pixels, Array.from({ length: 200 }, (_, p) => (p === 60 + at ? 0xff0000 : 0x0000ff)));
  }
  assert.throws(() => encoder.add(frame(0), 10), IuiError);
});

test("see-through gifs uncover what was painted before", () => {
  const encoder = new IuiGifWriter(4, 1);
  for (const at of [0, 2]) encoder.add(picture(4, 1, (x) => (x === at ? [255, 0, 0, 255] : [0, 0, 0, 0])), 40);
  encoder.add(picture(4, 1, () => [0, 255, 0, 255]), 40);
  const { frames, repeat } = readGif(encoder.finish());
  assert.equal(repeat, 0);
  assert.deepEqual(frames.map((f) => f.pixels), [[0xff0000, -1, -1, -1], [-1, -1, 0xff0000, -1], [0xff00, 0xff00, 0xff00, 0xff00]]);
});

test("frame delays add up to the real length at any rate", () => {
  for (const fps of [7, 24, 30, 50, 60, 144]) {
    const encoder = new IuiGifWriter(2, 2);
    for (let i = 0; i < fps; i++) encoder.add(picture(2, 2, () => [i, 255 - i, 0, 255]), 1000 / fps);
    const delays = readGif(encoder.finish()).frames.map((f) => f.delay);
    assert.ok(Math.abs(delays.reduce((a, b) => a + b, 0) - 100) <= 2, `${fps} fps gave ${delays.reduce((a, b) => a + b, 0)}`);
    assert.ok(delays.every((delay) => delay >= 2));
  }
});

test("bad gif input is refused", () => {
  assert.throws(() => new IuiGifWriter(0, 5), IuiError);
  assert.throws(() => new IuiGifWriter(5, 70000), IuiError);
  assert.throws(() => new IuiGifWriter(2, 2).finish(), IuiError);
  assert.throws(() => new IuiGifWriter(2, 2).add(picture(3, 2, () => [0, 0, 0, 255]), 10), IuiError);
  assert.throws(() => new IuiGifWriter(2, 2).add(picture(2, 2, () => [0, 0, 0, 255]), 0), IuiError);
});

test("png output holds the same pixels", async () => {
  const random = new IuiRandom(2);
  const source = picture(13, 7, () => [random.int(0, 255), random.int(0, 255), 7, random.int(0, 255)]);
  const png = Buffer.from(await iuiEncodePng(source));
  assert.equal(png.readUInt32BE(16), 13);
  const size = png.readUInt32BE(33);
  assert.equal(png.toString("latin1", 37, 41), "IDAT");
  const raw = inflateSync(png.subarray(41, 41 + size));
  const rows: number[] = [];
  for (let y = 0; y < 7; y++) {
    for (let x = 0; x < 52; x++) rows.push((raw[y * 53 + 1 + x]! + (raw[y * 53] === 2 ? rows[(y - 1) * 52 + x]! : 0)) & 255);
  }
  assert.deepEqual(rows, [...source.data]);
});

test("frame times never drift", () => {
  const times = iuiFrameTimes({ duration: 3_600_000, fps: 30 });
  assert.equal(times.length, 108000);
  assert.equal(times.at(-1)!.time, (107999 * 1000) / 30);
  assert.equal(iuiFrameTimes({ duration: 0 }).length, 1);
  assert.equal(iuiFrameTimes({ duration: 100, fps: 30 }).length, 3);
  assert.throws(() => iuiFrameTimes({ duration: Infinity }), IuiError);
});

const demo = () => {
  const dot = new IuiEllipse({ x: 10, y: 15, radius: 8, fill: "#e11d48" });
  const stage = new IuiStage({ width: 60, height: 30, background: "#fff" });
  stage.add(new IuiRect({ width: 60, height: 4, fill: "#0f172a" }), dot);
  return { stage, dot, timeline: new IuiTimeline({ defaults: { duration: 400 } }).to(dot, { x: 50, fill: "#2563eb" }) };
};

test("scene export is byte-identical and leaves the scene alone", async () => {
  const [a, b] = [demo(), demo()];
  a.timeline.seek(120);
  const before = a.dot.x;
  const progress: number[] = [];
  const first = await iuiExportGif(a.stage, a.timeline, { fps: 20, onProgress: (done) => progress.push(done) });
  const second = await iuiExportGif(b.stage, b.timeline, { fps: 20 });
  assert.deepEqual(first, second);
  assert.equal(a.dot.x, before);
  assert.deepEqual(progress, [1, 2, 3, 4, 5, 6, 7, 8]);
  const gif = readGif(first);
  assert.equal(gif.frames.length, 8);
  assert.equal(gif.frames[0]!.pixels[0], 0x0f172a);
});

test("rendering can be aborted and restores the timeline", async () => {
  const { stage, timeline } = demo();
  const control = new AbortController();
  const seen: number[] = [];
  await assert.rejects(async () => {
    for await (const { index } of iuiRenderFrames(stage, timeline, { signal: control.signal })) {
      seen.push(index);
      if (index === 2) control.abort();
    }
  }, (error: IuiError) => error.code === "aborted");
  assert.deepEqual(seen, [0, 1, 2]);
  assert.equal(timeline.time, 0);
});

test("sprites pack into sheets and css", () => {
  const frames = Array.from({ length: 10 }, (_, i) => picture(4, 2, () => [i, i, i, 255]));
  const { sheets, sprites } = iuiPackSprites(frames, { padding: 1, columns: 4 });
  assert.deepEqual([sheets[0]!.width, sheets[0]!.height], [24, 12]);
  for (const { index, sheet, x, y } of sprites) assert.equal(sheets[sheet]!.data[(y * 24 + x) * 4], index);
  assert.equal(iuiPackSprites(frames, { maxSize: 8 }).sheets.length, 2);
  const row = iuiPackSprites(frames, { columns: 10 });
  assert.match(iuiSpriteCss("spin", row, 500, "a.png"), /steps\(10\)/);
  assert.throws(() => iuiSpriteCss("spin", iuiPackSprites(frames), 500, "a.png"), IuiError);
  assert.throws(() => iuiPackSprites([]), IuiError);
});

test("images inside svg keep every pixel", async () => {
  const random = new IuiRandom(4);
  for (const [width, height] of [[1, 1], [3, 2], [200, 110]] as const) {
    const data = Uint8ClampedArray.from({ length: width * height * 4 }, () => random.next() * 256);
    const png = Buffer.from(iuiPngAddress({ width, height, data }).split(",")[1]!, "base64");
    const at = png.indexOf("IDAT");
    const raw = inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)));
    for (let y = 0; y < height; y++) assert.ok(raw.subarray(y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1)).equals(Buffer.from(data.buffer, y * width * 4, width * 4)));
  }
});
