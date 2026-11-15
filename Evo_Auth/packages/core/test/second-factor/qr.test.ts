// TST-0181, the QR half: encodeQr's SVG decodes back to exactly its text with jsqr 1.4.0, a decoder written apart from
// core's encoder and used by the tests only (review 16 section 13 point 19, docs/spikes/second-factor.md), across every
// version and every mask; the SVG holds one background, one path and nothing else; text over version 40's capacity is
// refused; the longest otpauth URI a non-ASCII appName and display name can make, cut to 64 bytes each (review 16
// section 14 point 1), now encodes; and core's own package.json neither depends on nor mentions the decoder.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import jsQR from "jsqr";
import { describe, expect, it } from "vitest";

import { otpauthUri, toBase32 } from "../../src/second-factor/index.js";
import {
  MAX_VERSION,
  alignmentPositions,
  byteCapacity,
  encodeQr,
  encodeQrMatrix,
  formatBits,
  penalty,
  qrSvg,
  versionBits,
} from "../../src/second-factor/qr.js";

const here = dirname(fileURLToPath(import.meta.url));
const coreRoot = resolve(here, "..", "..");

// The whole shape encodeQr may produce: the svg element, one white rectangle, one black path of unit-high rectangles.
const SVG_SHAPE =
  /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+) \1" shape-rendering="crispEdges"><rect width="\1" height="\1" fill="#fff"\/><path d="((?:M\d+ \d+h\d+v1h-\d+z)*)" fill="#000"\/><\/svg>$/;
const RUN = /M(\d+) (\d+)h(\d+)v1h-\3z/g;
const SCALE = 4;

/** Draws the SVG's dark rectangles into RGBA pixels, SCALE pixels a module, as a scanner's camera would see it. */
function svgToPixels(svg: string): { data: Uint8ClampedArray; side: number } {
  const shape = SVG_SHAPE.exec(svg);
  if (shape === null) throw new Error("the SVG is not in encodeQr's shape");
  const side = Number(shape[1]) * SCALE;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const [, x, y, width] of shape[2]!.matchAll(RUN)) {
    for (let py = Number(y) * SCALE; py < (Number(y) + 1) * SCALE; py++) {
      for (let px = Number(x) * SCALE; px < (Number(x) + Number(width)) * SCALE; px++) data.fill(0, (py * side + px) * 4, (py * side + px) * 4 + 3);
    }
  }
  return { data, side };
}

function decode(svg: string): string {
  const { data, side } = svgToPixels(svg);
  const result = jsQR(data, side, side, { inversionAttempts: "dontInvert" });
  if (result === null) throw new Error("jsqr could not read the code");
  return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(result.binaryData));
}

// Deterministic printable ASCII of the length.
function filler(length: number, seed: number): string {
  let state = seed;
  let out = "";
  for (let i = 0; i < length; i++) {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    out += String.fromCharCode(0x20 + (state % 95));
  }
  return out;
}

const SECRET_BASE32 = toBase32(new TextEncoder().encode("12345678901234567890"));

describe("encodeQr (TST-0181)", () => {
  it("reads back exactly the shortest, a 100-byte, the longest ASCII and a non-ASCII otpauth URI", () => {
    const longestIssuer = "&".repeat(64); // appName's 64 code points, each percent-encoded to three characters
    const longestEmail = `${"+".repeat(64)}@${"%".repeat(189)}`; // 254 code units, cut to 64, every one percent-encoded
    const texts = [
      otpauthUri({ issuer: "a", label: "b", secretBase32: SECRET_BASE32 }),
      filler(100, 7),
      otpauthUri({ issuer: longestIssuer, label: longestEmail, secretBase32: SECRET_BASE32 }),
      otpauthUri({ issuer: "Zoë's Café", label: "zoë.ångström@example.com", secretBase32: SECRET_BASE32 }),
    ];
    expect(new TextEncoder().encode(texts[1]!)).toHaveLength(100);
    // The issuer twice and the label, each 64 bytes encoded to 192 characters, the secret and the fixed parts.
    expect(texts[2]).toHaveLength(674);
    for (const text of texts) expect(decode(encodeQr(text))).toBe(text);
    // The shortest URI is 101 bytes: version 5 holds 84 at level M, version 6 holds 106.
    expect(texts[0]).toHaveLength(101);
    expect(encodeQrMatrix(texts[0]!).version).toBe(6);
  });

  it("chooses the smallest version that holds the text, and every version 1 to 40 reads back at its capacity", () => {
    for (let version = 1; version <= MAX_VERSION; version++) {
      const text = filler(byteCapacity(version), version);
      const matrix = encodeQrMatrix(text);
      expect(matrix.version).toBe(version);
      expect(matrix.size).toBe(version * 4 + 17);
      expect(decode(qrSvg(matrix))).toBe(text);
      if (version < MAX_VERSION) expect(encodeQrMatrix(`${text}x`).version).toBe(version + 1);
    }
  });

  it("reads back under every one of the eight masks, and chooses the mask with the lowest penalty", () => {
    for (const version of [1, 2, 7, 10, 27, 40]) {
      const text = filler(byteCapacity(version) - 3, 100 + version);
      const scores: number[] = [];
      for (let mask = 0; mask < 8; mask++) {
        const matrix = encodeQrMatrix(text, mask);
        expect(matrix.mask).toBe(mask);
        expect(decode(qrSvg(matrix))).toBe(text);
        scores.push(penalty(matrix.modules, matrix.size));
      }
      const chosen = encodeQrMatrix(text);
      expect(chosen.mask).toBe(scores.indexOf(Math.min(...scores)));
    }
  });

  it("scores the four penalty rules as worked by hand", () => {
    // All light, 21 x 21: rule 1 is 42 lines of 3 + 16, rule 2 is 400 blocks of 3, rule 4 is 10 steps of 5% from half.
    expect(penalty(new Uint8Array(21 * 21), 21)).toBe(42 * 19 + 400 * 3 + 100);
    // A checkerboard scores nothing.
    expect(penalty(Uint8Array.from({ length: 21 * 21 }, (_, i) => (Math.floor(i / 21) + (i % 21)) % 2), 21)).toBe(0);
    // 15 x 15, light but for 1011101 in row 7 from column 4: rule 1 is 362, rule 2 is 180 blocks of 3, rule 3 is one
    // finder-like pattern, rule 4 is 9 steps.
    const modules = new Uint8Array(15 * 15);
    [1, 0, 1, 1, 1, 0, 1].forEach((dark, i) => (modules[7 * 15 + 4 + i] = dark));
    expect(penalty(modules, 15)).toBe(362 + 540 + 40 + 90);
  });

  it("has the standard's alignment centres, format bits, version bits and capacities", () => {
    const centres: Record<number, number[]> = {
      1: [],
      2: [6, 18],
      7: [6, 22, 38],
      14: [6, 26, 46, 66],
      15: [6, 26, 48, 70],
      16: [6, 26, 50, 74],
      32: [6, 34, 60, 86, 112, 138],
      36: [6, 24, 50, 76, 102, 128, 154],
      40: [6, 30, 58, 86, 114, 142, 170],
    };
    for (const [version, expected] of Object.entries(centres)) expect(alignmentPositions(Number(version))).toEqual(expected);
    // Level M, masks 0 to 7 (ISO/IEC 18004 annex C).
    const format = ["101010000010010", "101000100100101", "101111001111100", "101101101001011", "100010111111001", "100000011001110", "100111110010111", "100101010100000"];
    format.forEach((bits, mask) => expect(formatBits(mask).toString(2).padStart(15, "0")).toBe(bits));
    // Annex D.
    expect(versionBits(7).toString(2).padStart(18, "0")).toBe("000111110010010100");
    expect(versionBits(8).toString(2).padStart(18, "0")).toBe("001000010110111100");
    expect(versionBits(40).toString(2).padStart(18, "0")).toBe("101000110001101001");
    // Byte-mode capacities at level M (table 7).
    expect([1, 2, 7, 10, 20, 40].map(byteCapacity)).toEqual([14, 26, 122, 213, 666, 2331]);
  });

  it("holds one background and one path: no script, no text element and no reference outside itself", () => {
    const svg = encodeQr(otpauthUri({ issuer: "Acme", label: "ann@example.com", secretBase32: SECRET_BASE32 }));
    expect(svg).toMatch(SVG_SHAPE);
    expect(svg).not.toMatch(/<script|<text|<title|<desc|<image|<use|<foreignObject|<style|href|url\(|src=|on[a-z]+=/i);
    expect(svg).not.toContain(SECRET_BASE32);
    // The quiet zone: no dark module in the first or last four rows or columns.
    for (const [, x, y, width] of SVG_SHAPE.exec(svg)![2]!.matchAll(RUN)) {
      const side = Number(SVG_SHAPE.exec(svg)![1]);
      expect(Number(x)).toBeGreaterThanOrEqual(4);
      expect(Number(y)).toBeGreaterThanOrEqual(4);
      expect(Number(x) + Number(width)).toBeLessThanOrEqual(side - 4);
      expect(Number(y)).toBeLessThan(side - 4);
    }
  });

  it("refuses text over version 40's capacity, empty text and an unpaired surrogate, without echoing the text", () => {
    expect(encodeQrMatrix("x".repeat(2331)).version).toBe(40);
    expect(() => encodeQr("x".repeat(2332))).toThrow(RangeError);
    expect(() => encodeQr("é".repeat(1166))).toThrow(RangeError); // 2332 bytes
    expect(() => encodeQr(`secret-${"x".repeat(2400)}`)).toThrow(/^(?!.*secret-).*$/);
    expect(() => encodeQr("")).toThrow(TypeError);
    expect(() => encodeQr("a\uD800b")).toThrow(TypeError);
    expect(() => encodeQrMatrix("a", 8)).toThrow(RangeError);
  });

  it("encodes the longest URI a non-ASCII appName and display name can make, now that each is cut to 64 bytes", () => {
    // appName: 64 code points of four UTF-8 bytes; display name: 128 code units of three bytes. Uncut, 2,786 characters,
    // over version 40's capacity; cut, 16 emoji (64 bytes) and 21 characters (63 bytes, since a 22nd would pass 64).
    const uri = otpauthUri({ issuer: "\u{1F600}".repeat(64), label: "中".repeat(128), secretBase32: SECRET_BASE32 });
    const issuer = encodeURIComponent("\u{1F600}".repeat(16));
    expect(uri.startsWith(`otpauth://totp/${issuer}:${encodeURIComponent("中".repeat(21))}?`)).toBe(true);
    expect(uri).toContain(`&issuer=${issuer}&`);
    expect(uri.length).toBeLessThan(700);
    expect(decode(encodeQr(uri))).toBe(uri);
  });

  it("leaves the decoder out of core: not in its package.json and never imported from src", () => {
    const manifest = JSON.parse(readFileSync(join(coreRoot, "package.json"), "utf8")) as Record<string, unknown>;
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) expect(manifest[field]).toBeUndefined();
    expect(JSON.stringify(manifest)).not.toContain("jsqr");
    const sources = readdirSync(join(coreRoot, "src", "second-factor"));
    for (const file of sources) expect(readFileSync(join(coreRoot, "src", "second-factor", file), "utf8")).not.toMatch(/jsqr/i);
  });
});
