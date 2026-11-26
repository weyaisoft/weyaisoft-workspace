/**
 * A region's picture as a model would get it (docs/design/visual-atlas.md §16, "To a model"): only masked captures
 * exist (masks are blanked in the page before the shot), cropped to the region in question, as a PNG. PNG encoding with
 * node:zlib only (no new package): 8-bit RGBA, no interlace, filter 0 on every row, and no chunk but IHDR, IDAT and
 * IEND, so a crop carries nothing but pixels (no text chunk, no name, no path).
 */
import { existsSync, readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import type { ImageInput } from "../../models.js";
import { decodePng, type Rgba } from "./png.js";
import type { Region } from "./regions.js";
import { imagePath, type Capture } from "./store.js";

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** Encodes RGBA pixels as a PNG. */
export function encodePng(img: Rgba): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = img.width * 4;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(img.data.buffer, img.data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** The pixels of a box ([x, y, width, height] in CSS pixels at scale 1), widened to whole pixels and clipped to the picture. */
export function cropRgba(img: Rgba, box: [number, number, number, number], scale = 1): Rgba {
  const x0 = Math.max(0, Math.floor(box[0] * scale));
  const y0 = Math.max(0, Math.floor(box[1] * scale));
  const x1 = Math.min(img.width, Math.ceil((box[0] + box[2]) * scale));
  const y1 = Math.min(img.height, Math.ceil((box[1] + box[3]) * scale));
  const width = Math.max(0, x1 - x0);
  const height = Math.max(0, y1 - y0);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) data.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x1) * 4), y * width * 4);
  return { width, height, data };
}

/**
 * A region's crop of its capture's stored picture, ready for a model call (models.ts ImageInput), or null when the
 * picture's bytes aren't kept, can't be read, or the box shows no pixel of it. Labelled by capture and region place only.
 */
export function regionPicture(root: string, capture: Capture, region: Region, label = `${capture.id} ${region.path}`): ImageInput | null {
  if (!capture.image) return null;
  const file = imagePath(root, capture.image);
  if (!existsSync(file)) return null;
  let img: Rgba;
  try {
    img = decodePng(readFileSync(file));
  } catch {
    return null;
  }
  const crop = cropRgba(img, region.box, capture.context.viewport.scale ?? 1);
  if (!crop.width || !crop.height) return null;
  return { label, png: encodePng(crop) };
}
