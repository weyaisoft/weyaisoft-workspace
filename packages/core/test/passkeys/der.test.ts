// TST-0124: DER ES256 signatures of every length convert to the raw 64-byte form, padding short integers and stripping
// the sign byte; RFC 6979's P-256 vectors and real WebCrypto signatures verify after conversion, and passing DER as raw
// does not; anything that is not exactly two positive, minimal, in-range integers is refused.

import { describe, expect, it } from "vitest";

import { MAX_DER_SIGNATURE_BYTES, derToRawEcdsa } from "../../src/passkeys/der.js";
import { utf8 } from "../../src/crypto/encoding.js";
import { concat, hex, rawToDer } from "./authenticator.js";

const ORDER = "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551";

function raw(r: string, s: string): Uint8Array {
  return concat(hex(r), hex(s));
}

describe("conversion", () => {
  it("converts every DER length from 8 to 72 bytes the way an authenticator writes them", () => {
    const cases: [string, string, number][] = [
      // r and s each 32 bytes with the top bit clear: 70 bytes.
      [`11${"22".repeat(31)}`, `33${"44".repeat(31)}`, 70],
      // r with the top bit set takes a sign byte: 71.
      [`81${"22".repeat(31)}`, `33${"44".repeat(31)}`, 71],
      // both with the top bit set: 72.
      [`81${"22".repeat(31)}`, `83${"44".repeat(31)}`, 72],
      // r one byte shorter: 69.
      [`00${"22".repeat(31)}`, `33${"44".repeat(31)}`, 69],
      // the smallest: r = 1 and s = 1.
      [`${"00".repeat(31)}01`, `${"00".repeat(31)}01`, 8],
    ];
    for (const [r, s, length] of cases) {
      const der = rawToDer(raw(r, s));
      expect(der.length).toBe(length);
      expect(derToRawEcdsa(der)).toEqual(raw(r, s));
    }
  });

  it("accepts n - 1 and refuses n", () => {
    const nMinusOne = `${ORDER.slice(0, -2)}50`;
    expect(derToRawEcdsa(rawToDer(raw(nMinusOne, nMinusOne)))).toEqual(raw(nMinusOne, nMinusOne));
    expect(derToRawEcdsa(rawToDer(raw(ORDER, nMinusOne)))).toBeNull();
    expect(derToRawEcdsa(rawToDer(raw(nMinusOne, ORDER)))).toBeNull();
  });
});

describe("RFC 6979 appendix A.2.5 (P-256, SHA-256)", () => {
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: "YP7UuiVanTHJYet0xjVtaMBJuJI7Yfps5mliLmDyn7Y",
    y: "eQP-EAi4vJmkGunpVii8ZPLxsgwtfp9Rd6PClNRGIpk",
  };
  const vectors: [string, string, string, number][] = [
    [
      "sample",
      "efd48b2aacb6a8fd1140dd9cd45e81d69d2c877b56aaf991c34d0ea84eaf3716",
      "f7cb1c942d657c41d436c7a1b6e29f65f3e900dbb9aff4064dc4ab2f843acda8",
      72,
    ],
    [
      "test",
      "f1abb023518351cd71d881567b1ea663ed3efcf6c5132b354f28d3b0b7d38367",
      "019f4113742a2b14bd25926b49c649155f267e60d3814b4c0cc84250e46f0083",
      71,
    ],
  ];
  for (const [message, r, s, length] of vectors) {
    it(`verifies the signature of "${message}" after conversion, and not as DER`, async () => {
      const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      const der = rawToDer(raw(r, s));
      expect(der.length).toBe(length);
      const converted = derToRawEcdsa(der)!;
      expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, converted, utf8(message))).toBe(true);
      expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, der, utf8(message))).toBe(false);
    });
  }
});

describe("WebCrypto signatures", () => {
  it("verifies after conversion for signatures of each length WebCrypto produces", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const seen = new Set<number>();
    for (let i = 0; i < 64 && !(seen.has(70) && seen.has(71) && seen.has(72)); i++) {
      const message = utf8(`message ${i}`);
      const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, message));
      const der = rawToDer(signature);
      seen.add(der.length);
      const converted = derToRawEcdsa(der);
      expect(converted).toEqual(signature);
      expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, converted!, message)).toBe(true);
    }
    expect([70, 71, 72].every((length) => seen.has(length))).toBe(true);
  });
});

describe("refusals", () => {
  const r = `11${"22".repeat(31)}`;
  const s = `33${"44".repeat(31)}`;
  const good = rawToDer(raw(r, s));
  const int = (body: string) => `02${(body.length / 2).toString(16).padStart(2, "0")}${body}`;
  const seq = (body: string) => hex(`30${(body.length / 2).toString(16).padStart(2, "0")}${body}`);

  const refused: [string, Uint8Array][] = [
    ["an empty input", new Uint8Array(0)],
    ["a raw 64-byte signature", raw(r, s)],
    ["a SET in place of a SEQUENCE", concat(Uint8Array.of(0x31), good.subarray(1))],
    ["a long-form sequence length", concat(Uint8Array.of(0x30, 0x81, good.length - 2), good.subarray(2))],
    ["a sequence length shorter than the input", concat(Uint8Array.of(0x30, good.length - 3), good.subarray(2))],
    ["a byte after the sequence", concat(good, Uint8Array.of(0))],
    ["a single integer", seq(int(r))],
    ["three integers", seq(int(r) + int(s) + int("01"))],
    ["an OCTET STRING in place of an integer", seq(`04${int(r).slice(2)}${int(s)}`)],
    ["a negative integer", seq(int(r) + int(`80${"44".repeat(31)}`))],
    ["a needless leading zero", seq(int(`00${r}`) + int(s))],
    ["an empty integer", seq(`0200${int(s)}`)],
    ["zero", seq(int("00") + int(s))],
    ["an integer of 33 bytes past the sign byte", seq(int(`01${r}`) + int(s))],
    ["an integer of 34 bytes", seq(int(`0081${r.slice(2)}22`) + int(s))],
    ["an integer longer than what is left", seq(`${int(r)}0221${s}`)],
    ["an input over the size cap", new Uint8Array(MAX_DER_SIGNATURE_BYTES + 1)],
  ];
  for (const [name, input] of refused) {
    it(`refuses ${name}`, () => {
      expect(derToRawEcdsa(input)).toBeNull();
    });
  }

  it("refuses a value that is not bytes, without throwing", () => {
    expect(derToRawEcdsa("30" as unknown as Uint8Array)).toBeNull();
  });
});
