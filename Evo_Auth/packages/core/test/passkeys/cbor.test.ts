// TST-0124: the CBOR decoder reads RFC 8949's examples for the types WebAuthn uses, reports how far one item reaches,
// and refuses indefinite lengths, tags, floats and simple values, duplicate or unsupported map keys, trailing bytes,
// lengths beyond the input, nesting past the limit, integers past the safe range, bad UTF-8 and oversized input.

import { describe, expect, it } from "vitest";

import { MAX_CBOR_BYTES, MAX_CBOR_DEPTH, decodeCbor, decodeCborItem } from "../../src/passkeys/cbor.js";
import { hex } from "./authenticator.js";

describe("RFC 8949 appendix A examples", () => {
  const vectors: [string, unknown][] = [
    ["00", 0],
    ["01", 1],
    ["0a", 10],
    ["17", 23],
    ["1818", 24],
    ["1819", 25],
    ["1864", 100],
    ["1903e8", 1000],
    ["1a000f4240", 1000000],
    ["1b000000e8d4a51000", 1000000000000],
    ["20", -1],
    ["29", -10],
    ["3863", -100],
    ["3903e7", -1000],
    ["40", new Uint8Array(0)],
    ["4401020304", Uint8Array.of(1, 2, 3, 4)],
    ["60", ""],
    ["6161", "a"],
    ["6449455446", "IETF"],
    ["62225c", '"\\'],
    ["62c3bc", "ü"],
    ["63e6b0b4", "水"],
    ["64f0908591", "\u{10151}"],
    ["80", []],
    ["83010203", [1, 2, 3]],
    ["8301820203820405", [1, [2, 3], [4, 5]]],
    ["98190102030405060708090a0b0c0d0e0f101112131415161718181819", Array.from({ length: 25 }, (_, i) => i + 1)],
    ["a0", new Map()],
    ["a201020304", new Map([[1, 2], [3, 4]])],
    ["a26161016162820203", new Map<string, unknown>([["a", 1], ["b", [2, 3]]])],
    ["826161a161626163", ["a", new Map([["b", "c"]])]],
    ["a56161614161626142616361436164614461656145", new Map(["a", "b", "c", "d", "e"].map((k) => [k, k.toUpperCase()]))],
  ];
  for (const [input, expected] of vectors) {
    it(`decodes ${input}`, () => {
      expect(decodeCbor(hex(input))).toEqual(expected);
    });
  }

  it("decodes the largest safe integers in both signs", () => {
    expect(decodeCbor(hex("1b001fffffffffffff"))).toBe(Number.MAX_SAFE_INTEGER);
    expect(decodeCbor(hex("3b001ffffffffffffe"))).toBe(-Number.MAX_SAFE_INTEGER);
  });

  it("decodes a WebAuthn COSE key with negative labels", () => {
    const x = "65eda5a12577c2bae829437fe338701a10aaa375e1bb5b5de108de439c08551d";
    const y = "1e52ed75701163f7f9e40ddf9f341b3dc9ba860af7e0ca7ca7e9eecd0084d19c";
    const decoded = decodeCbor(hex(`a5 0102 0326 2001 215820${x} 225820${y}`));
    expect(decoded).toEqual(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, hex(x)], [-3, hex(y)]]));
  });
});

describe("one item and how far it reaches", () => {
  it("returns the offset after the item so a caller can read what follows", () => {
    expect(decodeCborItem(hex("a10102 a0"))).toEqual({ value: new Map([[1, 2]]), end: 3 });
    expect(decodeCborItem(hex("ff ff 8101 00"), 2)).toEqual({ value: [1], end: 4 });
  });

  it("refuses a start outside the input", () => {
    expect(decodeCborItem(hex("00"), 1)).toBeNull();
    expect(decodeCborItem(hex("00"), -1)).toBeNull();
  });

  it("refuses trailing bytes when the whole input must be one item", () => {
    expect(decodeCbor(hex("0000"))).toBeNull();
    expect(decodeCbor(hex("a0 00"))).toBeNull();
  });
});

describe("refusals", () => {
  const refused: [string, string][] = [
    ["an empty input", ""],
    ["an indefinite-length byte string", "5f42010243030405ff"],
    ["an indefinite-length text string", "7f657374726561646d696e67ff"],
    ["an indefinite-length array", "9f018202039f0405ffff"],
    ["an indefinite-length map", "bf61610161629f0203ffff"],
    ["a reserved additional information value", "1c"],
    ["a tag", "c074323031332d30332d32315432303a30343a30305a"],
    ["a half float", "f93c00"],
    ["a double", "fb3ff199999999999a"],
    ["false", "f4"],
    ["true", "f5"],
    ["null", "f6"],
    ["a boolean inside a map", "a16161f5"],
    ["a duplicate integer key", "a2 0102 0103"],
    ["a duplicate text key", "a2 616101 616102"],
    ["a byte-string key", "a1 4101 02"],
    ["an array key", "a1 8101 02"],
    ["a truncated argument", "1a0001"],
    ["a byte string longer than the input", "5affffffff00"],
    ["a text string longer than the input", "6301"],
    ["an array count beyond the input", "9affffffff"],
    ["a map count beyond the input", "a3 0102"],
    ["an unsigned integer past 2^53 - 1", "1b0020000000000000"],
    ["a negative integer past -(2^53 - 1)", "3b001fffffffffffff"],
    ["the largest negative integer", "3bffffffffffffffff"],
    ["text that is not UTF-8", "62c328"],
    ["text holding a lone surrogate", "63eda080"],
  ];
  for (const [name, input] of refused) {
    it(`refuses ${name}`, () => {
      expect(decodeCbor(hex(input))).toBeNull();
    });
  }

  it("allows nesting up to the limit and refuses one level more", () => {
    const nested = (depth: number) => hex(`${"81".repeat(depth)}00`);
    expect(decodeCbor(nested(MAX_CBOR_DEPTH))).not.toBeNull();
    expect(decodeCbor(nested(MAX_CBOR_DEPTH + 1))).toBeNull();
    const maps = (depth: number) => hex(`${"a101".repeat(depth)}00`);
    expect(decodeCbor(maps(MAX_CBOR_DEPTH))).not.toBeNull();
    expect(decodeCbor(maps(MAX_CBOR_DEPTH + 1))).toBeNull();
  });

  it("refuses an input over the size cap before reading it", () => {
    const fits = new Uint8Array(MAX_CBOR_BYTES);
    fits.set([0x59, (MAX_CBOR_BYTES - 3) >> 8, (MAX_CBOR_BYTES - 3) & 0xff]);
    expect(decodeCbor(fits)).toHaveLength(MAX_CBOR_BYTES - 3);
    const over = new Uint8Array(MAX_CBOR_BYTES + 1);
    over.set([0x59, (MAX_CBOR_BYTES - 2) >> 8, (MAX_CBOR_BYTES - 2) & 0xff]);
    expect(decodeCbor(over)).toBeNull();
  });

  it("refuses a value that is not bytes, without throwing", () => {
    expect(decodeCbor("a0" as unknown as Uint8Array)).toBeNull();
    expect(decodeCborItem(null as unknown as Uint8Array)).toBeNull();
  });
});
