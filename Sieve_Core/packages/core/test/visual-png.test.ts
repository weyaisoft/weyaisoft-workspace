/**
 * PNG decoding for the visual extension's pixel diff (docs/design/visual-atlas.md §3): 8-bit RGB and RGBA,
 * non-interlaced, all five row filters, with node:zlib only. The PNGs here are written by a small encoder in the test
 * that applies each filter on purpose, so every filter's inverse is exercised, and split over several IDAT chunks.
 */
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodePng, PngError } from "../src/extensions/visual/png.js";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Buffer, badCrc = false): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE((crc32(body) ^ (badCrc ? 1 : 0)) >>> 0);
  return Buffer.concat([len, body, crc]);
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Encodes pixels (bpp bytes each) with the given filter per row; `idats` splits the stream into that many chunks. */
function encode(opts: { width: number; height: number; channels: 3 | 4; pixels: Uint8Array; filters: number[]; idats?: number; depth?: number; interlace?: number; colorType?: number; badCrc?: boolean }): Buffer {
  const { width, height, channels, pixels } = opts;
  const bpp = channels;
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const f = opts.filters[y % opts.filters.length]!;
    raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const cur = pixels[y * stride + x]!;
      const a = x >= bpp ? pixels[y * stride + x - bpp]! : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
      const c = x >= bpp && y > 0 ? pixels[(y - 1) * stride + x - bpp]! : 0;
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c);
      raw[y * (stride + 1) + 1 + x] = (cur - pred) & 0xff;
    }
  }
  const z = deflateSync(raw);
  const n = opts.idats ?? 1;
  const parts: Buffer[] = [];
  const size = Math.ceil(z.length / n);
  for (let i = 0; i < n; i++) parts.push(chunk("IDAT", z.subarray(i * size, (i + 1) * size)));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = opts.depth ?? 8;
  ihdr[9] = opts.colorType ?? (channels === 4 ? 6 : 2);
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = opts.interlace ?? 0;
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr, opts.badCrc), chunk("tEXt", Buffer.from("Software\0test", "latin1")), ...parts, chunk("IEND", Buffer.alloc(0))]);
}

/** Pixels with structure in both directions, so every filter predicts something. */
function pattern(width: number, height: number, channels: number, seed = 7): Uint8Array {
  const out = new Uint8Array(width * height * channels);
  let s = seed;
  for (let i = 0; i < out.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const x = Math.floor(i / channels) % width;
    const y = Math.floor(i / channels / width);
    out[i] = (x * 13 + y * 29 + (s >> 16)) & 0xff;
  }
  return out;
}

describe("decodePng", () => {
  for (const filter of [0, 1, 2, 3, 4]) {
    it(`decodes RGBA rows written with filter ${filter}`, () => {
      const pixels = pattern(9, 6, 4, filter + 1);
      const png = decodePng(encode({ width: 9, height: 6, channels: 4, pixels, filters: [filter] }));
      expect([png.width, png.height]).toEqual([9, 6]);
      expect(Buffer.from(png.data).equals(Buffer.from(pixels))).toBe(true);
    });
  }

  it("decodes RGB as RGBA with full alpha, rows mixing all five filters, over several IDAT chunks", () => {
    const pixels = pattern(17, 11, 3);
    const png = decodePng(encode({ width: 17, height: 11, channels: 3, pixels, filters: [4, 0, 3, 1, 2], idats: 4 }));
    expect([png.width, png.height]).toEqual([17, 11]);
    for (let i = 0; i < 17 * 11; i++) {
      expect([png.data[i * 4], png.data[i * 4 + 1], png.data[i * 4 + 2], png.data[i * 4 + 3]]).toEqual([pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2], 255]);
    }
  });

  it("decodes a one-pixel image and a one-row image", () => {
    expect(Array.from(decodePng(encode({ width: 1, height: 1, channels: 4, pixels: Uint8Array.from([1, 2, 3, 4]), filters: [4] })).data)).toEqual([1, 2, 3, 4]);
    const row = pattern(5, 1, 3);
    expect(decodePng(encode({ width: 5, height: 1, channels: 3, pixels: row, filters: [2] })).data.length).toBe(20);
  });

  it("refuses what it doesn't read, saying why", () => {
    const pixels = pattern(2, 2, 4);
    expect(() => decodePng(Buffer.from("not a png at all"))).toThrow(PngError);
    expect(() => decodePng(encode({ width: 2, height: 2, channels: 4, pixels, filters: [0], interlace: 1 }))).toThrow(/interlaced/);
    expect(() => decodePng(encode({ width: 2, height: 2, channels: 4, pixels, filters: [0], depth: 16 }))).toThrow(/bit depth 16/);
    expect(() => decodePng(encode({ width: 2, height: 2, channels: 4, pixels, filters: [0], colorType: 3 }))).toThrow(/colour type 3/);
    expect(() => decodePng(encode({ width: 2, height: 2, channels: 4, pixels, filters: [0], badCrc: true }))).toThrow(/CRC/);
    const bad = encode({ width: 2, height: 2, channels: 4, pixels, filters: [0] });
    expect(() => decodePng(bad.subarray(0, bad.length - 20))).toThrow(PngError);
  });

  it("refuses a row with an unknown filter type", () => {
    const raw = Buffer.from([5, 0, 0, 0, 0]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(1, 0);
    ihdr.writeUInt32BE(1, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const png = Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
    expect(() => decodePng(png)).toThrow(/filter type 5/);
  });
});
