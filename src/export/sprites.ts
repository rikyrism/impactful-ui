import { IuiError } from "../core/errors.ts";
import type { IuiPixels } from "../scene2d/raster.ts";

export interface IuiSpriteOptions {
  /** Frames per row. Chosen to make the sheet roughly square when left out. */
  columns?: number;
  /** Empty pixels around every frame, against bleeding when scaled. */
  padding?: number;
  /** Largest side of a sheet. More frames go onto further sheets. */
  maxSize?: number;
}

export interface IuiSpriteCell {
  index: number;
  sheet: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface IuiSpriteSheets {
  sheets: IuiPixels[];
  sprites: IuiSpriteCell[];
  columns: number;
}

export function iuiPackSprites(frames: readonly IuiPixels[], options: IuiSpriteOptions = {}): IuiSpriteSheets {
  const first = frames[0];
  if (!first) throw new IuiError("invalid-argument", "a sprite sheet needs at least one frame");
  const { width, height } = first;
  if (frames.some((frame) => frame.width !== width || frame.height !== height)) {
    throw new IuiError("invalid-argument", "all frames of a sprite sheet must have the same size");
  }
  const { padding = 0, maxSize = 4096 } = options;
  for (const [name, value, least] of [["columns", options.columns ?? 1, 1], ["padding", padding, 0], ["maxSize", maxSize, 1]] as const) {
    if (!Number.isInteger(value) || value < least) throw new IuiError("invalid-argument", `${name} must be a whole number of at least ${least}`);
  }
  const [cellWidth, cellHeight] = [width + 2 * padding, height + 2 * padding];
  const fitAcross = Math.floor(maxSize / cellWidth);
  const fitDown = Math.floor(maxSize / cellHeight);
  if (fitAcross < 1 || fitDown < 1) throw new IuiError("invalid-argument", "one frame is larger than a whole sheet");
  const square = Math.ceil(Math.sqrt((frames.length * cellHeight) / cellWidth));
  const columns = Math.max(1, Math.min(options.columns ?? square, fitAcross, frames.length));
  const perSheet = columns * fitDown;
  const sheets: IuiPixels[] = [];
  const sprites: IuiSpriteCell[] = [];
  for (let start = 0; start < frames.length; start += perSheet) {
    const group = frames.slice(start, start + perSheet);
    const sheetWidth = columns * cellWidth;
    const sheetHeight = Math.ceil(group.length / columns) * cellHeight;
    const data = new Uint8ClampedArray(sheetWidth * sheetHeight * 4);
    for (const [i, frame] of group.entries()) {
      const x = (i % columns) * cellWidth + padding;
      const y = Math.floor(i / columns) * cellHeight + padding;
      for (let row = 0; row < height; row++) {
        data.set(frame.data.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * sheetWidth + x) * 4);
      }
      sprites.push({ index: start + i, sheet: sheets.length, x, y, width, height });
    }
    sheets.push({ width: sheetWidth, height: sheetHeight, data });
  }
  return { sheets, sprites, columns };
}

/** CSS that plays a sheet whose frames all lie in one row. */
export function iuiSpriteCss(name: string, packed: IuiSpriteSheets, duration: number, address: string): string {
  const [first] = packed.sprites;
  if (packed.sheets.length !== 1 || packed.columns !== packed.sprites.length || !first) {
    throw new IuiError("invalid-argument", "CSS playback needs all frames in a single row; pack with columns set to the frame count");
  }
  if (!/^[a-z][\w-]*$/i.test(name)) throw new IuiError("invalid-argument", `"${name}" is not a usable class name`);
  const { width } = packed.sheets[0]!;
  const count = packed.sprites.length;
  return [
    `.${name} {`,
    `  width: ${first.width}px;`,
    `  height: ${first.height}px;`,
    `  background: url(${JSON.stringify(address)}) -${first.x}px -${first.y}px no-repeat;`,
    `  animation: ${name} ${duration}ms steps(${count}) infinite;`,
    `}`,
    `@keyframes ${name} { to { background-position-x: ${-width - first.x}px; } }`,
    `@media (prefers-reduced-motion: reduce) { .${name} { animation: none; } }`,
  ].join("\n");
}
