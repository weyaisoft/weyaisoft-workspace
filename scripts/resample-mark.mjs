// SPDX-License-Identifier: MIT
// Resamples a brand's official PNG to 64 px on its longest side, for the built-in sign-in marks whose official files are
// over the icon limit (review 15 section 5, "Three marks whose official files do not fit"). Nothing else changes: the
// aspect ratio is kept, there is no cropping, recolouring or effect, and the result is a lossless PNG.
//
//   node scripts/resample-mark.mjs <source.png> <output.png> [size]
//
// The filter is Lanczos with three lobes (the one Pillow calls LANCZOS), run on premultiplied alpha so a soft edge does not
// pick up the colour hidden under transparent pixels. The output is 8-bit RGBA with only the IHDR, IDAT and IEND chunks
// (plus the source's sRGB chunk, if it has one), each row filtered by the smallest sum of absolute values, deflated at
// level 9: the same source gives the same bytes every run. It uses Node's zlib and nothing else, so it needs no install.
// Prints the source and output SHA-256 and sizes, and the output's length as a data URI.
//
// Reads 8-bit, non-interlaced PNGs of colour type 2 (RGB), 6 (RGBA), 0 (grey) and 4 (grey and alpha). Any other PNG is
// refused, not guessed at.

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const LOBES = 3;

const fail = (message) => {
  process.stderr.write(`resample-mark: ${message}\n`);
  process.exit(1);
};

/** The chunks of a PNG as [type, data] pairs. */
function chunks(png) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) fail("not a PNG file");
  const list = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    list.push([png.toString("latin1", at + 4, at + 8), png.subarray(at + 8, at + 8 + length)]);
    at += 12 + length;
  }
  return list;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decodes a PNG to { width, height, rgba (Uint8Array, 4 bytes a pixel), srgb (the sRGB chunk's data or null) }. */
function decode(png) {
  const list = chunks(png);
  const header = list.find(([type]) => type === "IHDR")?.[1];
  if (!header) fail("no IHDR chunk");
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const [depth, colour, , , interlace] = [header[8], header[9], header[10], header[11], header[12]];
  if (depth !== 8 || interlace !== 0 || ![0, 2, 4, 6].includes(colour)) fail(`unsupported PNG (depth ${depth}, colour type ${colour}, interlace ${interlace})`);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colour];
  const raw = inflateSync(Buffer.concat(list.filter(([type]) => type === "IDAT").map(([, data]) => data)));
  const stride = width * channels;
  if (raw.length !== (stride + 1) * height) fail("the pixel data is the wrong length");
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? pixels[y * stride + i - channels] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + i] : 0;
      const c = i >= channels && y > 0 ? pixels[(y - 1) * stride + i - channels] : 0;
      const value = raw[y * (stride + 1) + 1 + i];
      const predictor = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter];
      if (predictor === undefined) fail(`unknown row filter ${filter}`);
      pixels[y * stride + i] = (value + predictor) & 255;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const s = p * channels;
    rgba.set(
      colour === 6 ? [pixels[s], pixels[s + 1], pixels[s + 2], pixels[s + 3]]
        : colour === 2 ? [pixels[s], pixels[s + 1], pixels[s + 2], 255]
          : colour === 4 ? [pixels[s], pixels[s], pixels[s], pixels[s + 1]]
            : [pixels[s], pixels[s], pixels[s], 255],
      p * 4,
    );
  }
  return { width, height, rgba, srgb: list.find(([type]) => type === "sRGB")?.[1] ?? null };
}

const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
const lanczos = (x) => (Math.abs(x) < LOBES ? sinc(x) * sinc(x / LOBES) : 0);

/** For each output sample, the first source index and the normalised weights (Pillow's resample support, for a shrink). */
function weights(from, to) {
  const scale = from / to;
  const support = LOBES * Math.max(scale, 1);
  return Array.from({ length: to }, (_, out) => {
    const centre = (out + 0.5) * scale;
    const first = Math.max(0, Math.floor(centre - support));
    const last = Math.min(from, Math.ceil(centre + support));
    const taps = [];
    for (let i = first; i < last; i++) taps.push(lanczos((i + 0.5 - centre) / Math.max(scale, 1)));
    const sum = taps.reduce((total, tap) => total + tap, 0);
    return { first, taps: taps.map((tap) => tap / sum) };
  });
}

/** Resamples premultiplied RGBA (Float64Array) across one axis. */
function pass(source, width, height, outWidth, outHeight) {
  const horizontal = outWidth !== width;
  const plan = horizontal ? weights(width, outWidth) : weights(height, outHeight);
  const out = new Float64Array(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      const { first, taps } = horizontal ? plan[x] : plan[y];
      for (let channel = 0; channel < 4; channel++) {
        let total = 0;
        for (let k = 0; k < taps.length; k++) {
          const at = horizontal ? (y * width + first + k) * 4 : ((first + k) * width + x) * 4;
          total += source[at + channel] * taps[k];
        }
        out[(y * outWidth + x) * 4 + channel] = total;
      }
    }
  }
  return out;
}

function resample({ width, height, rgba }, longest) {
  const scale = longest / Math.max(width, height);
  const outWidth = Math.max(1, Math.round(width * scale));
  const outHeight = Math.max(1, Math.round(height * scale));
  const premultiplied = new Float64Array(width * height * 4);
  for (let p = 0; p < width * height; p++) {
    const alpha = rgba[p * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) premultiplied[p * 4 + c] = rgba[p * 4 + c] * alpha;
    premultiplied[p * 4 + 3] = rgba[p * 4 + 3];
  }
  const across = pass(premultiplied, width, height, outWidth, height);
  const down = pass(across, outWidth, height, outWidth, outHeight);
  const out = new Uint8Array(outWidth * outHeight * 4);
  for (let p = 0; p < outWidth * outHeight; p++) {
    const alpha = Math.min(255, Math.max(0, Math.round(down[p * 4 + 3])));
    out[p * 4 + 3] = alpha;
    // A pixel that ends fully transparent carries no colour, so the bytes do not depend on what was hidden under it.
    if (alpha > 0) for (let c = 0; c < 3; c++) out[p * 4 + c] = Math.min(255, Math.max(0, Math.round((down[p * 4 + c] * 255) / alpha)));
  }
  return { width: outWidth, height: outHeight, rgba: out };
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** An 8-bit RGBA PNG, each row filtered by the smallest sum of absolute values (the first of equals wins). */
function encode({ width, height, rgba }, srgb) {
  const stride = width * 4;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = rgba.subarray(y * stride, (y + 1) * stride);
    const prior = y > 0 ? rgba.subarray((y - 1) * stride, y * stride) : new Uint8Array(stride);
    let best = null;
    for (let filter = 0; filter < 5; filter++) {
      const line = Buffer.alloc(stride + 1);
      line[0] = filter;
      let cost = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 4 ? row[i - 4] : 0;
        const b = prior[i];
        const c = i >= 4 ? prior[i - 4] : 0;
        const predictor = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filter];
        const value = (row[i] - predictor) & 255;
        line[i + 1] = value;
        cost += value < 128 ? value : 256 - value;
      }
      if (best === null || cost < best.cost) best = { cost, line };
    }
    rows.push(best.line);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    ...(srgb ? [chunk("sRGB", Buffer.from(srgb))] : []),
    chunk("IDAT", deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const [source, output, size = "64"] = process.argv.slice(2);
if (!source || !output || !/^[1-9][0-9]*$/.test(size)) fail("usage: node scripts/resample-mark.mjs <source.png> <output.png> [size]");
const sourceBytes = readFileSync(source);
const image = decode(sourceBytes);
const small = resample(image, Number(size));
const png = encode(small, image.srgb);
writeFileSync(output, png);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
process.stdout.write(
  `source  ${source}  ${image.width}x${image.height}  ${sourceBytes.length} bytes  sha256 ${sha(sourceBytes)}\n` +
    `output  ${output}  ${small.width}x${small.height}  ${png.length} bytes  sha256 ${sha(png)}  data URI ${`data:image/png;base64,${png.toString("base64")}`.length} characters\n`,
);
