// TST-0124: COSE keys for ES256 (EC2 P-256) and RS256 (RSA 2048 to 4096 bits) import into WebCrypto as verify-only
// keys and verify a signature; the WebAuthn specification's example key imports; every other key type, curve,
// algorithm or size, a private key, a point off the curve and a stored key whose algorithm differs are refused.

import { describe, expect, it } from "vitest";

import { decodeCbor } from "../../src/passkeys/cbor.js";
import { derToRawEcdsa } from "../../src/passkeys/der.js";
import { MAX_COSE_KEY_BYTES, importCoseKey, importStoredCoseKey } from "../../src/passkeys/cose.js";
import { base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { type Encodable, cbor, hex, newEs256Authenticator, newRs256Authenticator } from "./authenticator.js";

const X = hex("65eda5a12577c2bae829437fe338701a10aaa375e1bb5b5de108de439c08551d");
const Y = hex("1e52ed75701163f7f9e40ddf9f341b3dc9ba860af7e0ca7ca7e9eecd0084d19c");

function coseMap(entries: [number, Encodable][]): Map<number, Encodable> {
  return new Map(entries);
}

async function importBytes(bytes: Uint8Array) {
  return importCoseKey(decodeCbor(bytes));
}

describe("accepted keys", () => {
  it("imports the WebAuthn specification's example ES256 key", async () => {
    const imported = await importBytes(cbor(coseMap([[1, 2], [3, -7], [-1, 1], [-2, X], [-3, Y]])));
    expect(imported?.algorithm).toBe(-7);
    expect(imported?.key.type).toBe("public");
    expect(imported?.key.usages).toEqual(["verify"]);
    expect(imported?.key.extractable).toBe(false);
  });

  it("imports an ES256 key and verifies its signature", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const authenticator = await newEs256Authenticator();
    const imported = await importBytes(authenticator.cose);
    expect(imported?.algorithm).toBe(-7);
    expect(imported?.key.algorithm).toMatchObject({ name: "ECDSA", namedCurve: "P-256" });
    const message = utf8("message");
    const own = derToRawEcdsa(await authenticator.sign(message))!;
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, imported!.key, own, message)).toBe(true);
    // A signature by another key does not verify with it.
    const other = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, message);
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, imported!.key, other, message)).toBe(false);
  });

  it("imports RS256 keys of 2048 and 4096 bits and verifies their signatures", async () => {
    for (const bits of [2048, 4096]) {
      const authenticator = await newRs256Authenticator(bits);
      const imported = await importBytes(authenticator.cose);
      expect(imported?.algorithm).toBe(-257);
      const message = utf8("message");
      const signature = await authenticator.sign(message);
      expect(await crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, imported!.key, signature, message)).toBe(true);
    }
  });

  it("ignores labels it does not know, such as a key id", async () => {
    const imported = await importBytes(cbor(coseMap([[1, 2], [2, Uint8Array.of(1)], [3, -7], [-1, 1], [-2, X], [-3, Y]])));
    expect(imported?.algorithm).toBe(-7);
  });
});

describe("refused keys", () => {
  const ec = (changes: [number, Encodable | undefined][]): Uint8Array => {
    const map = coseMap([[1, 2], [3, -7], [-1, 1], [-2, X], [-3, Y]]);
    for (const [label, value] of changes) {
      if (value === undefined) map.delete(label);
      else map.set(label, value);
    }
    return cbor(map);
  };

  const refused: [string, Uint8Array][] = [
    ["an OKP Ed25519 key", cbor(coseMap([[1, 1], [3, -8], [-1, 6], [-2, X]]))],
    ["an EC2 key on P-384", ec([[-1, 2]])],
    ["an EC2 key for ES384", ec([[3, -35]])],
    ["an EC2 key with no algorithm", ec([[3, undefined]])],
    ["an EC2 key with no curve", ec([[-1, undefined]])],
    ["an EC2 key labelled RS256", ec([[3, -257]])],
    ["an EC2 key with a 31-byte x", ec([[-2, X.subarray(1)]])],
    ["an EC2 key with y as a sign bit", ec([[-3, 1]])],
    ["an EC2 key with a private part", ec([[-4, X]])],
    ["a point off the curve", ec([[-3, X]])],
    ["a symmetric key", cbor(coseMap([[1, 4], [3, 5], [-1, X]]))],
    ["a key that is not a map", cbor([1, 2])],
  ];
  for (const [name, bytes] of refused) {
    it(`refuses ${name}`, async () => {
      expect(await importBytes(bytes)).toBeNull();
    });
  }

  it("refuses RSA keys with another algorithm, a private part, or a modulus outside 2048 to 4096 bits", async () => {
    const pair = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const b = (v: string | undefined) => Uint8Array.from(atob((v ?? "").replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const n = b(jwk.n);
    const e = b(jwk.e);
    expect(await importBytes(cbor(coseMap([[1, 3], [3, -257], [-1, n], [-2, e]])))).not.toBeNull();
    expect(await importBytes(cbor(coseMap([[1, 3], [3, -37], [-1, n], [-2, e]])))).toBeNull(); // PS256
    expect(await importBytes(cbor(coseMap([[1, 3], [3, -7], [-1, n], [-2, e]])))).toBeNull();
    expect(await importBytes(cbor(coseMap([[1, 3], [3, -257], [-1, n], [-2, e], [-3, b(jwk.d)]])))).toBeNull();
    expect(await importBytes(cbor(coseMap([[1, 3], [3, -257], [-1, n.subarray(0, 128)], [-2, e]])))).toBeNull();
    expect(await importBytes(cbor(coseMap([[1, 3], [3, -257], [-1, new Uint8Array(513).fill(0xff)], [-2, e]])))).toBeNull();

    const small = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 1024, publicExponent: Uint8Array.of(1, 0, 1), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    const smallJwk = await crypto.subtle.exportKey("jwk", small.publicKey);
    expect(await importBytes(cbor(coseMap([[1, 3], [3, -257], [-1, b(smallJwk.n)], [-2, b(smallJwk.e)]])))).toBeNull();
  });
});

describe("stored keys", () => {
  it("imports a stored key with its algorithm and refuses a different algorithm or a bad encoding", async () => {
    const es = await newEs256Authenticator();
    const stored = base64urlEncode(es.cose);
    expect((await importStoredCoseKey(stored, -7))?.algorithm).toBe(-7);
    expect(await importStoredCoseKey(stored, -257)).toBeNull();
    expect(await importStoredCoseKey(stored, "-7")).toBeNull();
    expect(await importStoredCoseKey(`${stored}=`, -7)).toBeNull();
    expect(await importStoredCoseKey(base64urlEncode(Uint8Array.of(...es.cose, 0)), -7)).toBeNull();
    expect(await importStoredCoseKey("A".repeat(Math.ceil((MAX_COSE_KEY_BYTES * 4) / 3) + 4), -7)).toBeNull();
    expect(await importStoredCoseKey(undefined, -7)).toBeNull();
  });
});
