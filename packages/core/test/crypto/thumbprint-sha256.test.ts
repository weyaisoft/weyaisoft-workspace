// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 ARC-0007 TST-0059
// TST-0059, the synchronous thumbprint (review 10, section 4): core's own SHA-256 agrees with crypto.subtle.digest
// over the FIPS 180-4 example vectors, the RFC 7638 section 3.1 example thumbprint and every input length from 0 to
// 1,024 bytes, which crosses the padding boundaries at 55, 56 and 64 bytes. Inputs are public test data.

import { describe, expect, it } from "vitest";

import { jwkThumbprint, jwkThumbprintSync, thumbprintOfRequiredMembers, thumbprintOfRequiredMembersSync } from "../../src/crypto/ecdsa.js";
import { utf8 } from "../../src/crypto/encoding.js";
import { thumbprintSha256 } from "../../src/crypto/thumbprint-sha256.js";

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

async function oracle(data: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(data))));
}

// FIPS 180-4 example vectors (NIST CSRC "Examples with Intermediate Values", SHA-256).
const FIPS_VECTORS: readonly { name: string; input: Uint8Array; digest: string }[] = [
  { name: "the empty string", input: new Uint8Array(0), digest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" },
  { name: '"abc"', input: utf8("abc"), digest: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
  {
    name: "the 448-bit two-block message",
    input: utf8("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    digest: "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  },
  {
    name: 'one million "a"',
    input: new Uint8Array(1_000_000).fill(0x61),
    digest: "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
  },
];

// RFC 7638 section 3.1: the example RSA key's required members and its published thumbprint.
const RFC7638_RSA = {
  e: "AQAB",
  kty: "RSA",
  n:
    "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn6" +
    "4tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n9" +
    "1CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw",
};
const RFC7638_THUMBPRINT = "NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs";

describe("the synchronous thumbprint SHA-256", () => {
  for (const vector of FIPS_VECTORS) {
    it(`matches FIPS 180-4 and crypto.subtle.digest for ${vector.name}`, async () => {
      const digest = hex(thumbprintSha256(vector.input));
      expect(digest).toBe(vector.digest);
      expect(digest).toBe(await oracle(vector.input));
    });
  }

  it("matches crypto.subtle.digest for every input length from 0 to 1,024 bytes", async () => {
    const source = crypto.getRandomValues(new Uint8Array(1024));
    for (let length = 0; length <= 1024; length++) {
      const input = source.subarray(0, length);
      expect(hex(thumbprintSha256(input)), `length ${length}`).toBe(await oracle(input));
    }
  });

  it("returns a fresh 32-byte digest and leaves its input unchanged", () => {
    const input = utf8("abc");
    const digest = thumbprintSha256(input);
    expect(digest).toBeInstanceOf(Uint8Array);
    expect(digest.length).toBe(32);
    expect(Array.from(input)).toEqual([0x61, 0x62, 0x63]);
    expect(thumbprintSha256(input)).not.toBe(digest);
  });

  it("gives the RFC 7638 section 3.1 example thumbprint, synchronously and through the async export", async () => {
    expect(thumbprintOfRequiredMembersSync(RFC7638_RSA)).toBe(RFC7638_THUMBPRINT);
    expect(await thumbprintOfRequiredMembers(RFC7638_RSA)).toBe(RFC7638_THUMBPRINT);
  });

  it("gives the same kid as a Web Crypto thumbprint of a generated key, sync and async alike", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, string>;
    const json = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
    const viaWebCrypto = new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(json)));
    const expected = btoa(String.fromCharCode(...viaWebCrypto)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(jwkThumbprintSync(jwk)).toBe(expected);
    expect(await jwkThumbprint({ ...jwk, kid: "ignored" })).toBe(expected);
  });

  it("refuses a value that is not a P-256 JWK, synchronously and as a rejection", async () => {
    expect(() => jwkThumbprintSync({ kty: "EC", crv: "P-384" })).toThrow(TypeError);
    await expect(jwkThumbprint({ kty: "EC", crv: "P-384" })).rejects.toThrow(TypeError);
  });
});
