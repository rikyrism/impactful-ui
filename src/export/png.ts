import { IuiError } from "../core/errors.ts";
import type { IuiPixels } from "../scene2d/raster.ts";

let table: Uint32Array | undefined;

function checksum(data: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let value = n;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  let sum = 0xffffffff;
  for (const byte of data) sum = table[(sum ^ byte) & 255]! ^ (sum >>> 8);
  return (sum ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const result = new Uint8Array(body.length + 12);
  const view = new DataView(result.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) result[4 + i] = type.charCodeAt(i);
  result.set(body, 8);
  view.setUint32(body.length + 8, checksum(result.subarray(4, body.length + 8)));
  return result;
}

const checkSize = ({ width, height, data }: IuiPixels): void => {
  if (data.length !== width * height * 4 || data.length === 0) throw new IuiError("invalid-argument", "the pixel data does not match its size");
};

function assemble(width: number, height: number, body: Uint8Array): Uint8Array {
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set([8, 6, 0, 0, 0], 8);
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", head),
    chunk("IDAT", body),
    chunk("IEND", new Uint8Array(0)),
  ];
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

/** Lossless still image. Uses the compression built into browsers and Node. */
export async function iuiEncodePng(pixels: IuiPixels): Promise<Uint8Array> {
  if (typeof CompressionStream !== "function") throw new IuiError("unsupported", "PNG output needs CompressionStream");
  checkSize(pixels);
  const { width, height, data } = pixels;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = data.subarray(y * stride, (y + 1) * stride);
    const at = y * (stride + 1);
    // Storing the change against the row above shrinks flat and repeated areas well.
    raw[at] = y === 0 ? 0 : 2;
    for (let x = 0; x < stride; x++) raw[at + 1 + x] = y === 0 ? row[x]! : row[x]! - data[(y - 1) * stride + x]!;
  }
  const packed = new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate")));
  return assemble(width, height, new Uint8Array(await packed.arrayBuffer()));
}

/** The same picture as a data address, at once but without compression. Meant for small images inside SVG. */
export function iuiPngAddress(pixels: IuiPixels): string {
  checkSize(pixels);
  const { width, height, data } = pixels;
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const LIMIT = 0xffff;
  const blocks = Math.ceil(raw.length / LIMIT);
  const body = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  body.set([0x78, 0x01]);
  let [a, b, out] = [1, 0, 2];
  for (let from = 0; from < raw.length; from += LIMIT) {
    const part = raw.subarray(from, from + LIMIT);
    const size = part.length;
    body.set([from + LIMIT >= raw.length ? 1 : 0, size & 255, size >> 8, ~size & 255, (~size >> 8) & 255], out);
    body.set(part, out + 5);
    out += size + 5;
    for (const byte of part) {
      a = (a + byte) % 65521;
      b = (b + a) % 65521;
    }
  }
  new DataView(body.buffer).setUint32(out, ((b << 16) | a) >>> 0);
  const png = assemble(width, height, body);
  let text = "";
  for (let i = 0; i < png.length; i += 8192) text += String.fromCharCode(...png.subarray(i, i + 8192));
  return `data:image/png;base64,${btoa(text)}`;
}
