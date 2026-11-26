/**
 * PNG decoding for the pixel diff (docs/design/visual-atlas.md §3), with node:zlib only (no new package): 8-bit RGB
 * and RGBA, non-interlaced, all five row filters (PNG spec §9). The browser's screenshots are of this kind (checked on
 * Sieve's own app, 2026-11-26: Chrome writes 8-bit RGB or RGBA, non-interlaced). Anything else is refused with the
 * reason, never guessed at.
 */
import { crc32, deflateSync, inflateSync } from "node:zlib";

export class PngError extends Error {}

export interface Rgba {
  width: number;
  height: number;
  /** width * height * 4 bytes, row by row: red, green, blue, alpha. */
  data: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

/** Decodes a PNG to RGBA pixels (RGB gets full alpha). Throws PngError saying what it can't read. */
export function decodePng(bytes: Buffer | Uint8Array): Rgba {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 8 || SIGNATURE.some((b, i) => buf[i] !== b)) throw new PngError("not a PNG: its signature is wrong");
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  let ended = false;
  while (at < buf.length) {
    if (at + 12 > buf.length) throw new PngError("cut short: a chunk runs past the end");
    const len = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    if (at + 12 + len > buf.length) throw new PngError(`cut short: chunk ${type} runs past the end`);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (crc32(buf.subarray(at + 4, at + 8 + len)) !== buf.readUInt32BE(at + 8 + len)) throw new PngError(`chunk ${type} fails its CRC`);
    at += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data[8];
      const colour = data[9];
      if (depth !== 8) throw new PngError(`bit depth ${depth} isn't read (only 8)`);
      if (colour === 2) channels = 3;
      else if (colour === 6) channels = 4;
      else throw new PngError(`colour type ${colour} isn't read (only 2, RGB, and 6, RGBA)`);
      if (data[10] !== 0 || data[11] !== 0) throw new PngError("unknown compression or filter method");
      if (data[12] !== 0) throw new PngError("interlaced PNGs aren't read");
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") {
      ended = true;
      break;
    }
  }
  if (!channels) throw new PngError("no IHDR chunk");
  if (!ended) throw new PngError("cut short: no IEND chunk");
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch (error) {
    throw new PngError(`its image data doesn't inflate: ${(error as Error).message}`);
  }
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new PngError(`its image data is ${raw.length} bytes, expected ${(stride + 1) * height}`);
  const pix = new Uint8Array(stride * height);
  const bpp = channels;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    const up = row - stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[src + x]!;
      const a = x >= bpp ? pix[row + x - bpp]! : 0;
      const b = y > 0 ? pix[up + x]! : 0;
      let pred: number;
      if (filter === 0) pred = 0;
      else if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const c = x >= bpp && y > 0 ? pix[up + x - bpp]! : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else throw new PngError(`row ${y} has filter type ${filter} (only 0-4 exist)`);
      pix[row + x] = (v + pred) & 0xff;
    }
  }
  if (channels === 4) return { width, height, data: pix };
  return rgbToRgba(pix, width, height);
}

function rgbToRgba(pix: Uint8Array, width: number, height: number): Rgba {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < pix.length; i += 3, j += 4) {
    data[j] = pix[i]!;
    data[j + 1] = pix[i + 1]!;
    data[j + 2] = pix[i + 2]!;
    data[j + 3] = 255;
  }
  return { width, height, data };
}

/** Encodes RGBA pixels as an 8-bit RGBA PNG (filter 0 on every row), for crops sent to a model (§3, described diff). */
export function encodePng(img: Rgba): Buffer {
  const { width, height, data } = img;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from(SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** The pixels inside a box (CSS pixels at the picture's scale), clipped to the picture; null when nothing is left. */
export function cropRgba(img: Rgba, box: [number, number, number, number]): Rgba | null {
  const x0 = Math.max(0, Math.floor(box[0]));
  const y0 = Math.max(0, Math.floor(box[1]));
  const x1 = Math.min(img.width, Math.ceil(box[0] + box[2]));
  const y1 = Math.min(img.height, Math.ceil(box[1] + box[3]));
  if (x1 <= x0 || y1 <= y0) return null;
  const w = x1 - x0;
  const out = new Uint8Array(w * (y1 - y0) * 4);
  for (let y = y0; y < y1; y++) out.set(img.data.subarray((y * img.width + x0) * 4, (y * img.width + x1) * 4), (y - y0) * w * 4);
  return { width: w, height: y1 - y0, data: out };
}
