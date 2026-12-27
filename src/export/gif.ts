import { IuiError } from "../core/errors.ts";
import type { IuiPixels } from "../scene2d/raster.ts";
import { ByteWriter } from "./bytes.ts";
import { IUI_ALPHA_CUT, type IuiPalette, IuiPaletteBuilder, iuiMapToPalette } from "./palette.ts";

const MAX_CODES = 4096;
const SLOTS = 8192;

/** Packs palette indices with the variable-width dictionary coding that GIF uses. */
export function iuiCompressIndices(indices: Uint8Array, bitsPerIndex: number, out: ByteWriter): void {
  const start = Math.max(2, bitsPerIndex);
  const reset = 1 << start;
  const end = reset + 1;
  const keys = new Int32Array(SLOTS).fill(-1);
  const codes = new Int16Array(SLOTS);
  const block = new Uint8Array(255);
  let used = 0;
  let held = 0;
  let heldBits = 0;
  let width = start + 1;
  let next = end + 1;

  const flushBlock = () => {
    if (used === 0) return;
    out.byte(used);
    out.bytes(block.subarray(0, used));
    used = 0;
  };
  const emit = (code: number) => {
    held |= code << heldBits;
    heldBits += width;
    while (heldBits >= 8) {
      block[used++] = held & 255;
      held >>>= 8;
      heldBits -= 8;
      if (used === 255) flushBlock();
    }
  };

  out.byte(start);
  emit(reset);
  let run = indices[0]!;
  for (let i = 1; i < indices.length; i++) {
    const index = indices[i]!;
    const key = (run << 8) | index;
    let slot = Math.imul(key, 0x9e3779b1) >>> 19;
    while (keys[slot] !== -1 && keys[slot] !== key) slot = (slot + 1) & (SLOTS - 1);
    if (keys[slot] === key) {
      run = codes[slot]!;
      continue;
    }
    emit(run);
    // The reader learns each entry one code later, so the width grows on the count before this entry.
    if (next === 1 << width && width < 12) width++;
    if (next < MAX_CODES) {
      keys[slot] = key;
      codes[slot] = next++;
    } else {
      emit(reset);
      keys.fill(-1);
      width = start + 1;
      next = end + 1;
    }
    run = index;
  }
  emit(run);
  if (next === 1 << width && width < 12) width++;
  emit(end);
  if (heldBits > 0) {
    block[used++] = held & 255;
  }
  flushBlock();
  out.byte(0);
}

export interface IuiGifOptions {
  /** Extra plays. `Infinity` loops forever, 0 plays once. */
  repeat?: number;
  /** One palette for all frames. Without it, every frame gets its own. */
  palette?: IuiPalette;
  colors?: number;
  dither?: number;
}

/** Longest delay in hundredths of a second. */
const LONGEST = 65535;

interface Picture {
  delay: number;
  palette: IuiPalette;
  /** Entry for "leave as it is", or -1. */
  transparent: number;
  indices: Uint8Array;
  /** Colour of every pixel, -1 where it is see-through. */
  next: Int32Array;
  /** What was there before. `null` for an empty picture. */
  shown: Int32Array | null;
  wipes: boolean;
}

interface PendingFrame {
  pixels: IuiPixels;
  /** End of the frame on the running clock, in ms. */
  until: number;
}

const bitsFor = (count: number) => Math.max(1, Math.ceil(Math.log2(count)));

/** Writes an animated GIF frame by frame. Only what changed between frames is stored. */
export class IuiGifWriter {
  readonly width: number;
  readonly height: number;
  #out = new ByteWriter();
  #options: IuiGifOptions;
  #clock = 0;
  /** Time already written, in hundredths of a second. */
  #written = 0;
  #pending: PendingFrame | null = null;
  /** Colour on screen per pixel, or -1 where nothing is shown. */
  #shown: Int32Array | null = null;
  #finished = false;

  constructor(width: number, height: number, options: IuiGifOptions = {}) {
    for (const size of [width, height]) {
      if (!Number.isInteger(size) || size < 1 || size > 65535) {
        throw new IuiError("invalid-argument", "a gif is 1 to 65535 whole pixels wide and high");
      }
    }
    const { palette, repeat = Infinity } = options;
    if (palette && (palette.length < 1 || palette.length > 256)) {
      throw new IuiError("invalid-argument", "a gif palette holds 1 to 256 colours");
    }
    if (!(repeat >= 0) || (repeat !== Infinity && !Number.isInteger(repeat))) throw new IuiError("invalid-argument", "repeat must be a whole number, or Infinity");
    this.width = width;
    this.height = height;
    this.#options = options;
    const out = this.#out;
    out.ascii("GIF89a");
    out.short(width);
    out.short(height);
    out.bytes([0x70, 0, 0]);
    if (repeat > 0) {
      out.bytes([0x21, 0xff, 11]);
      out.ascii("NETSCAPE2.0");
      out.bytes([3, 1]);
      out.short(Number.isFinite(repeat) ? Math.min(65535, repeat) : 0);
      out.byte(0);
    }
  }

  /** Adds a picture that stays for `duration` ms. */
  add(pixels: IuiPixels, duration: number): this {
    if (this.#finished) throw new IuiError("invalid-state", "the gif is already finished");
    if (pixels.width !== this.width || pixels.height !== this.height || pixels.data.length !== this.width * this.height * 4) {
      throw new IuiError("invalid-argument", `every frame must be ${this.width} by ${this.height} pixels`);
    }
    if (!(duration > 0) || !Number.isFinite(duration)) throw new IuiError("invalid-argument", "a frame needs a duration above zero");
    this.#clock += duration;
    const pending = this.#pending;
    // Browsers slow down frames shorter than two hundredths, so such frames give way to the next one.
    if (pending && Math.round(pending.until / 10) - this.#written >= 2) this.#write(pending);
    this.#pending = { pixels: { ...pixels, data: pixels.data.slice() }, until: this.#clock };
    return this;
  }

  finish(): Uint8Array {
    if (this.#finished) throw new IuiError("invalid-state", "the gif is already finished");
    if (!this.#pending) throw new IuiError("invalid-state", "a gif needs at least one frame");
    this.#write(this.#pending);
    this.#flushFrame();
    this.#out.byte(0x3b);
    this.#finished = true;
    return this.#out.finish();
  }

  /** Picture waiting for its delay and for what follows it, since that decides how it has to end. */
  #frame: Picture | null = null;

  #write({ pixels, until }: PendingFrame): void {
    const delay = Math.max(2, Math.round(until / 10) - this.#written);
    this.#written += delay;
    const { data } = pixels;
    let seeThrough = false;
    for (let i = 3; i < data.length && !seeThrough; i += 4) seeThrough = data[i]! < IUI_ALPHA_CUT;

    const spare = 1;
    const limit = Math.min(256 - spare, this.#options.colors ?? 256);
    const palette = this.#options.palette ?? new IuiPaletteBuilder().add(pixels).build({ colors: Math.max(2, limit) });
    // One entry is needed for "leave as it is". A full shared palette has none to give.
    const transparent = palette.length < 256 ? palette.length : -1;
    if (seeThrough && transparent < 0) {
      throw new IuiError("invalid-argument", "a palette for see-through frames holds at most 255 colours");
    }
    const indices = iuiMapToPalette(pixels, palette, { dither: this.#options.dither ?? 0, transparent: Math.max(0, transparent) });
    const color = (index: number) => {
      if (index === transparent) return -1;
      const [r, g, b] = palette[index]!;
      return (r << 16) | (g << 8) | b;
    };
    const next = Int32Array.from(indices, color);
    let shown = this.#shown;
    if (shown && this.#frame && next.every((value, i) => value === shown![i])) {
      this.#frame.delay += delay;
      return;
    }
    // A pixel can only be uncovered by wiping the whole picture, which is up to the frame before.
    if (shown && next.some((value, i) => value === -1 && shown![i] !== -1)) {
      this.#frame!.wipes = true;
      shown = null;
    }
    this.#flushFrame();
    this.#frame = { delay, palette, transparent, indices, next, shown, wipes: false };
    this.#shown = next;
  }

  /** Writes only what changed, or everything when the frame has to wipe the picture afterwards. */
  #encode({ palette, transparent, indices, next, shown, wipes }: Picture): Uint8Array {
    const { width, height } = this;
    let [left, top, right, bottom] = [width, height, -1, -1];
    const isSame = (i: number) => next[i] === (shown ? shown[i] : -1);
    for (let i = 0; i < next.length; i++) {
      if (isSame(i)) continue;
      const [x, y] = [i % width, Math.floor(i / width)];
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    if (right < 0) [left, top, right, bottom] = [0, 0, 0, 0];
    if (wipes) [left, top, right, bottom] = [0, 0, width - 1, height - 1];
    const [w, h] = [right - left + 1, bottom - top + 1];
    const part = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = (y + top) * width + x + left;
        part[y * w + x] = transparent >= 0 && isSame(at) ? transparent : indices[at]!;
      }
    }
    const bits = bitsFor(palette.length + (transparent >= 0 ? 1 : 0));
    const body = new ByteWriter();
    body.byte(0x2c);
    for (const value of [left, top, w, h]) body.short(value);
    body.byte(0x80 | (bits - 1));
    for (let i = 0; i < 1 << bits; i++) body.bytes(palette[i] ?? [0, 0, 0]);
    iuiCompressIndices(part, bits, body);
    return body.finish();
  }

  #flushFrame(): void {
    const frame = this.#frame;
    if (!frame) return;
    this.#frame = null;
    const out = this.#out;
    const body = this.#encode(frame);
    // One frame can stay for about eleven minutes. A longer one is written several times.
    for (let left = frame.delay; left > 0; left -= LONGEST) {
      const wipes = frame.wipes && left <= LONGEST;
      out.bytes([0x21, 0xf9, 4, ((wipes ? 2 : 1) << 2) | (frame.transparent >= 0 ? 1 : 0)]);
      out.short(Math.min(LONGEST, left));
      out.byte(Math.max(0, frame.transparent));
      out.byte(0);
      out.bytes(body);
    }
  }
}
