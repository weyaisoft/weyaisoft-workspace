// SPDX-License-Identifier: MIT
// A QR code encoder for the set-up screen (review 16 section 3, ARC-0113), written from ISO/IEC 18004 so core keeps no
// runtime dependency: byte mode, error-correction level M, the smallest version from 1 to 40 that holds the UTF-8 bytes,
// and the mask with the lowest penalty by the standard's four rules. The SVG is black modules on a white background with a
// quiet zone of 4 modules: one background rectangle and one path, no script, no text and no reference outside itself.
// No error message carries the text, which holds the secret.

/** The quiet zone around the symbol, in modules. */
export const QUIET_ZONE = 4;
/** The highest version. */
export const MAX_VERSION = 40;

// Level M, indexed by version (index 0 unused): error-correction codewords per block, and the number of blocks.
// ISO/IEC 18004:2015 table 9.
const ECC_PER_BLOCK = [
  -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  28, 28, 28, 28, 28, 28,
];
const BLOCKS = [
  -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43,
  45, 47, 49,
];

// Level M's two format bits (L 01, M 00, Q 11, H 10).
const FORMAT_LEVEL_M = 0b00;

// A lone surrogate would be silently replaced by U+FFFD when encoded, so it is refused instead.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** The modules of a symbol, without its quiet zone: modules[y * size + x] is 1 for dark. */
export interface QrMatrix {
  readonly version: number;
  readonly mask: number;
  readonly size: number;
  readonly modules: Uint8Array;
}

/** The side of a symbol of the version, in modules. */
function sizeOf(version: number): number {
  return version * 4 + 17;
}

/** Modules that carry data and error correction, remainder bits included (the standard's table 1). */
function rawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    result -= (25 * align - 10) * align - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function dataCodewords(version: number): number {
  return Math.floor(rawDataModules(version) / 8) - ECC_PER_BLOCK[version]! * BLOCKS[version]!;
}

function countBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

/** The most bytes the version holds in byte mode at level M. */
export function byteCapacity(version: number): number {
  return Math.floor((dataCodewords(version) * 8 - 4 - countBits(version)) / 8);
}

/** The centres of the alignment patterns along one axis (the standard's annex E). */
export function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const result = [6];
  for (let position = sizeOf(version) - 7; result.length < count; position -= step) result.splice(1, 0, position);
  return result;
}

/** The 15 format bits for level M and the mask, BCH-coded and masked with 101010000010010 (the standard's 7.9). */
export function formatBits(mask: number): number {
  const data = (FORMAT_LEVEL_M << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

/** The 18 version bits for versions 7 and up, BCH-coded (the standard's 7.10). */
export function versionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

// GF(256) with the polynomial x^8 + x^4 + x^3 + x^2 + 1, as exponent and logarithm tables.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
}

function multiply(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!;
}

// The generator polynomial of the degree, (x - a^0)(x - a^1)...(x - a^(degree-1)), highest power first, its leading 1 left out.
function generator(degree: number): number[] {
  const result = Array.from({ length: degree }, () => 0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = multiply(result[j]!, root);
      if (j + 1 < degree) result[j]! ^= result[j + 1]!;
    }
    root = multiply(root, 0x02);
  }
  return result;
}

function remainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = Array.from({ length: divisor.length }, () => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < divisor.length; i++) result[i]! ^= multiply(divisor[i]!, factor);
  }
  return result;
}

// The data codewords: the mode indicator 0100, the byte count, the bytes, up to four zero bits of terminator, zero bits to
// the next byte, then the pad bytes 11101100 and 00010001 in turn.
function encodeData(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const append = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  append(0b0100, 4);
  append(bytes.length, countBits(version));
  for (const byte of bytes) append(byte, 8);
  const capacity = dataCodewords(version) * 8;
  append(0, Math.min(4, capacity - bits.length));
  append(0, (8 - (bits.length % 8)) % 8);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j]!;
    codewords.push(byte);
  }
  for (let pad = 0xec; codewords.length < dataCodewords(version); pad ^= 0xec ^ 0x11) codewords.push(pad);
  return codewords;
}

// Splits the data into the version's blocks, adds each block's error correction and interleaves them (the standard's 7.6).
function withErrorCorrection(data: readonly number[], version: number): number[] {
  const blocks = BLOCKS[version]!;
  const eccLength = ECC_PER_BLOCK[version]!;
  const rawCodewords = Math.floor(rawDataModules(version) / 8);
  const shortBlocks = blocks - (rawCodewords % blocks);
  const shortLength = Math.floor(rawCodewords / blocks);
  const divisor = generator(eccLength);
  const split: number[][] = [];
  let k = 0;
  for (let i = 0; i < blocks; i++) {
    const block = data.slice(k, k + shortLength - eccLength + (i < shortBlocks ? 0 : 1));
    k += block.length;
    const ecc = remainder(block, divisor);
    if (i < shortBlocks) block.push(0);
    split.push(block.concat(ecc));
  }
  const result: number[] = [];
  for (let i = 0; i < split[0]!.length; i++) {
    for (let j = 0; j < split.length; j++) {
      // The placeholder in a short block holds no codeword.
      if (i !== shortLength - eccLength || j >= shortBlocks) result.push(split[j]![i]!);
    }
  }
  return result;
}

class Grid {
  readonly size: number;
  readonly modules: Uint8Array;
  readonly isFunction: Uint8Array;

  constructor(size: number) {
    this.size = size;
    this.modules = new Uint8Array(size * size);
    this.isFunction = new Uint8Array(size * size);
  }

  setFunction(x: number, y: number, dark: boolean): void {
    this.modules[y * this.size + x] = dark ? 1 : 0;
    this.isFunction[y * this.size + x] = 1;
  }
}

function drawFormatBits(grid: Grid, mask: number): void {
  const bits = formatBits(mask);
  const bit = (i: number): boolean => ((bits >>> i) & 1) !== 0;
  const size = grid.size;
  // Around the top-left finder.
  for (let i = 0; i <= 5; i++) grid.setFunction(8, i, bit(i));
  grid.setFunction(8, 7, bit(6));
  grid.setFunction(8, 8, bit(7));
  grid.setFunction(7, 8, bit(8));
  for (let i = 9; i < 15; i++) grid.setFunction(14 - i, 8, bit(i));
  // Beside the top-right and bottom-left finders, and the dark module.
  for (let i = 0; i < 8; i++) grid.setFunction(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) grid.setFunction(8, size - 15 + i, bit(i));
  grid.setFunction(8, size - 8, true);
}

function drawFunctionPatterns(grid: Grid, version: number): void {
  const size = grid.size;
  for (let i = 0; i < size; i++) {
    grid.setFunction(6, i, i % 2 === 0);
    grid.setFunction(i, 6, i % 2 === 0);
  }
  // The three finders with their separators.
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) grid.setFunction(x, y, distance !== 2 && distance !== 4);
      }
    }
  }
  // The alignment patterns, except where a finder is.
  const positions = alignmentPositions(version);
  const last = positions.length - 1;
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j <= last; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) grid.setFunction(positions[i]! + dx, positions[j]! + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }
  // Reserve the format areas; the real bits are drawn once the mask is chosen.
  drawFormatBits(grid, 0);
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      grid.setFunction(a, b, dark);
      grid.setFunction(b, a, dark);
    }
  }
}

// Places the codewords in the two-module columns, right to left, going up and down in turn, skipping the vertical timing
// pattern (the standard's 7.7.3). Remainder bits are left light.
function drawCodewords(grid: Grid, codewords: readonly number[]): void {
  const size = grid.size;
  const total = codewords.length * 8;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vertical = 0; vertical < size; vertical++) {
      const y = upward ? size - 1 - vertical : vertical;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const index = y * size + x;
        if (grid.isFunction[index] || i >= total) continue;
        grid.modules[index] = (codewords[i >>> 3]! >>> (7 - (i & 7))) & 1;
        i++;
      }
    }
  }
}

function maskApplies(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

// XORs the mask onto every module that is not a function module; applying it twice undoes it.
function applyMask(grid: Grid, mask: number): void {
  const size = grid.size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = y * size + x;
      if (!grid.isFunction[index] && maskApplies(mask, x, y)) grid.modules[index]! ^= 1;
    }
  }
}

// The four penalty rules of the standard's 7.8.3: N1 = 3 for a run of five or more of one colour in a row or column, plus
// one for each module past five; N2 = 3 for each 2 x 2 block of one colour; N3 = 40 for each 1:1:3:1:1 finder-like
// pattern with four light modules on either side (outside the symbol counts as light); N4 = 10 for each whole 5% the
// share of dark modules is away from half.
export function penalty(modules: Uint8Array, size: number): number {
  let result = 0;
  const line = new Uint8Array(size);
  const lightBetween = (from: number, to: number): boolean => {
    for (let i = Math.max(from, 0); i < Math.min(to, size); i++) if (line[i]) return false;
    return true;
  };
  for (let horizontal = 0; horizontal < 2; horizontal++) {
    for (let a = 0; a < size; a++) {
      for (let b = 0; b < size; b++) line[b] = horizontal ? modules[a * size + b]! : modules[b * size + a]!;
      let run = 1;
      for (let b = 1; b <= size; b++) {
        if (b < size && line[b] === line[b - 1]) {
          run++;
          continue;
        }
        if (run >= 5) result += 3 + (run - 5);
        run = 1;
      }
      for (let b = 0; b + 7 <= size; b++) {
        const finderLike = line[b] && !line[b + 1] && line[b + 2] && line[b + 3] && line[b + 4] && !line[b + 5] && line[b + 6];
        if (finderLike && (lightBetween(b - 4, b) || lightBetween(b + 7, b + 11))) result += 40;
      }
    }
  }
  for (let y = 0; y + 1 < size; y++) {
    for (let x = 0; x + 1 < size; x++) {
      const colour = modules[y * size + x];
      if (colour === modules[y * size + x + 1] && colour === modules[(y + 1) * size + x] && colour === modules[(y + 1) * size + x + 1]) result += 3;
    }
  }
  let dark = 0;
  for (const module of modules) dark += module;
  const total = size * size;
  result += Math.floor((Math.abs(dark * 2 - total) * 10) / total) * 10;
  return result;
}

/**
 * The symbol for the text: byte mode, level M, the smallest version that holds its UTF-8 bytes, and the mask with the
 * lowest penalty (the lowest-numbered on a tie). forcedMask, from 0 to 7, is for the tests only, to cover every mask.
 * Refuses an empty text, text with an unpaired surrogate and text longer than version 40 holds at level M.
 */
export function encodeQrMatrix(text: string, forcedMask?: number): QrMatrix {
  if (typeof text !== "string" || text.length === 0 || LONE_SURROGATE.test(text)) {
    throw new TypeError("encodeQr: the text must be non-empty, well-formed text");
  }
  if (forcedMask !== undefined && !(Number.isInteger(forcedMask) && forcedMask >= 0 && forcedMask <= 7)) {
    throw new RangeError("encodeQr: the mask must be a whole number from 0 to 7");
  }
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= MAX_VERSION && byteCapacity(version) < bytes.length) version++;
  if (version > MAX_VERSION) {
    throw new RangeError(`encodeQr: the text is longer than the ${byteCapacity(MAX_VERSION)} bytes a QR code holds at level M`);
  }
  const grid = new Grid(sizeOf(version));
  drawFunctionPatterns(grid, version);
  drawCodewords(grid, withErrorCorrection(encodeData(bytes, version), version));
  let mask = forcedMask;
  if (mask === undefined) {
    let lowest = Infinity;
    for (let candidate = 0; candidate < 8; candidate++) {
      applyMask(grid, candidate);
      drawFormatBits(grid, candidate);
      const score = penalty(grid.modules, grid.size);
      if (score < lowest) {
        lowest = score;
        mask = candidate;
      }
      applyMask(grid, candidate);
    }
  }
  applyMask(grid, mask!);
  drawFormatBits(grid, mask!);
  return { version, mask: mask!, size: grid.size, modules: grid.modules };
}

/**
 * The SVG of a symbol: a white background over the symbol and its quiet zone, and one black path of the dark modules, a
 * rectangle for each horizontal run. Its coordinates are modules; the page sets its displayed size.
 */
export function qrSvg(matrix: QrMatrix): string {
  const { size, modules } = matrix;
  const side = size + QUIET_ZONE * 2;
  let path = "";
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!modules[y * size + x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < size && modules[y * size + x]) x++;
      path += `M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${x - start}v1h-${x - start}z`;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges">` +
    `<rect width="${side}" height="${side}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`
  );
}

/** The QR code of the text as an SVG string (ARC-0113). */
export function encodeQr(text: string): string {
  return qrSvg(encodeQrMatrix(text));
}
