// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0008 REQ-0056 REQ-0075 TST-0038
// TST-0038: the crypto primitives against published vectors, run unchanged in Node and in the edge runtime.
// Keys are generated at run time or are obviously fake fixed bytes; the ES256 key is RFC 7515's own example.

import { describe, expect, it } from "vitest";

import {
  base64urlDecode,
  base64urlEncode,
  codeChallengeS256,
  deriveClientAddressKey,
  deriveOAuthFlowKey,
  deriveRefreshMacKey,
  exportPrivateJwk,
  exportPublicJwk,
  hkdf,
  HKDF_LABELS,
  hmacSha256,
  importHmacKey,
  importSigningKey,
  importVerifyKey,
  jwkThumbprint,
  newCodeVerifier,
  newJti,
  newNonce,
  newSessionId,
  newState,
  nonceHash,
  open,
  randomBytes,
  refreshMac,
  refreshToken,
  seal,
  sha256,
  signEs256,
  timingSafeEqual,
  verifyEs256,
  verifyRefresh,
} from "../../src/crypto/index.js";
import {
  BACKUP_CODE_LABEL,
  EMAIL_CHALLENGE_LABEL,
  SECOND_FACTOR_SECRET_LABEL,
  deriveBackupCodeKey,
  deriveSecondFactorSecretKey,
  hkdfSha256,
} from "../../src/crypto/keys.js";
import { thumbprintOfRequiredMembers } from "../../src/crypto/ecdsa.js";

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (text: string): Uint8Array => new Uint8Array(text.match(/../g)!.map((h) => parseInt(h, 16)));
const ascii = (text: string): Uint8Array => new TextEncoder().encode(text);
const b64 = (bytes: Uint8Array): string => base64urlEncode(bytes);
const decode = (text: string): Uint8Array => {
  const bytes = base64urlDecode(text);
  if (bytes === null) throw new Error("test fixture is not canonical base64url");
  return bytes;
};

// An obviously fake master secret: the bytes 0 to 31.
const FAKE_MASTER = new Uint8Array(Array.from({ length: 32 }, (_, i) => i));

// Reference values for FAKE_MASTER, computed independently with Python's hmac and hashlib (RFC 5869 by hand).
const FAKE_DERIVED = {
  clientAddress: "52c6769848ba1e9b6ed273aa28a42beeb2734bc9c7538b715decbad7364d82fa",
  oauthFlow: "69f8d20e46e5286ff580aa8b26ed058672736f4fab3d94250849094a88f0a56b",
  refreshMac: "4a7777cfb1ce1fdc6ea9914d4ba1e139cda0b8dbbd1bf23f48a9ffa2d6382ec7",
  // FAKE_MASTER standing in for EVO_AUTH_SECOND_FACTOR_KEY (review 16 sections 3 and 4).
  secondFactorSecret: "9b6a44b586e4835f11994fb7e9bec299add2ef51fcee75fa2d35c6da2434a43f",
  backupCode: "bd39d2e82002fbf13d323ba0be4527bc5db2d79b2318f1e9a9a1ff6ac30db46d",
};

// The refresh MAC vector: sid = base64url("session-id-12345"), gen 7, nonce = base64url of a 32-byte ASCII
// string, MAC'd under the refresh-mac key of FAKE_MASTER. Expected values computed independently in Python.
const VECTOR = {
  sid: "c2Vzc2lvbi1pZC0xMjM0NQ",
  gen: 7,
  nonce: "bm9uY2UtZm9yLXRoZS1tYWMtdmVjdG9yLTMyYnl0ZXM",
  mac: "TG8A4-2LxtDhbLXSDlWEAu5dq-eJni4aruxQi4jCIC0",
  nonceHash: "CNfn5Ob5-D2BkD3x12E14CrKARoH3KA-7MMRNevPKEo",
};
const VECTOR_TOKEN = `${VECTOR.sid}.${VECTOR.gen}.${VECTOR.nonce}.${VECTOR.mac}`;

// RFC 7515 appendix A.3: the example P-256 public key, signing input and R || S signature.
const RFC7515_PUBLIC = {
  kty: "EC",
  crv: "P-256",
  x: "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU",
  y: "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0",
};
const RFC7515_INPUT =
  "eyJhbGciOiJFUzI1NiJ9.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ";
const RFC7515_SIGNATURE = "DtEhU3ljbEg8L38VWAfUAqOyKAM6-Xx-F4GawxaepmXFCgfTjDxw5djxLa8ISlSApmWQxfKTUJqPP3-Kg6NU1Q";
// RFC 7638 of the key above, computed independently in Python (RFC 7638's own example is an RSA key).
const RFC7515_THUMBPRINT = "oKIywvGUpTVTyxMQ3bwIIeQUudfr_CkLMjCE19ECD-U";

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

/** DER (ASN.1 SEQUENCE of two INTEGERs) form of a raw 64-byte R || S signature. */
function toDer(raw: Uint8Array): Uint8Array {
  const integer = (part: Uint8Array): number[] => {
    let i = 0;
    while (i < part.length - 1 && part[i] === 0) i++;
    const body = Array.from(part.subarray(i));
    if (body[0]! & 0x80) body.unshift(0);
    return [0x02, body.length, ...body];
  };
  const seq = [...integer(raw.subarray(0, 32)), ...integer(raw.subarray(32))];
  return new Uint8Array([0x30, seq.length, ...seq]);
}

/** Replaces the character at index i with a different base64url character. */
function changeChar(text: string, i: number): string {
  const c = text[i] === "A" ? "B" : "A";
  return text.slice(0, i) + c + text.slice(i + 1);
}

/** A token built from arbitrary fields with a MAC that is correct for that exact text. */
async function withRealMac(key: CryptoKey, sid: string, gen: string, nonce: string): Promise<string> {
  return `${sid}.${gen}.${nonce}.${b64(await hmacSha256(key, `${sid}.${gen}.${nonce}`))}`;
}

export function defineCryptoSuite(runtime: "node" | "edge-runtime"): void {
  describe(`crypto primitives (${runtime})`, () => {
    it("runs in the intended runtime", () => {
      const edge = (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime;
      expect(typeof edge === "string").toBe(runtime === "edge-runtime");
    });

    describe("base64url without padding", () => {
      it("matches the RFC 4648 section 10 vectors with no padding", () => {
        const vectors: Array<[string, string]> = [
          ["", ""],
          ["f", "Zg"],
          ["fo", "Zm8"],
          ["foo", "Zm9v"],
          ["foob", "Zm9vYg"],
          ["fooba", "Zm9vYmE"],
          ["foobar", "Zm9vYmFy"],
        ];
        for (const [plain, encoded] of vectors) {
          expect(b64(ascii(plain))).toBe(encoded);
          expect(hex(decode(encoded))).toBe(hex(ascii(plain)));
        }
      });

      it("uses the URL-safe alphabet", () => {
        expect(b64(new Uint8Array([0xfb, 0xff, 0xbf]))).toBe("-_-_");
        expect(hex(decode("-_-_"))).toBe("fbffbf");
      });

      it("round-trips every length from 0 to 64", () => {
        for (let n = 0; n <= 64; n++) {
          const bytes = n === 0 ? new Uint8Array(0) : randomBytes(n);
          const text = b64(bytes);
          expect(text).toMatch(/^[A-Za-z0-9_-]*$/);
          expect(hex(decode(text))).toBe(hex(bytes));
        }
      });

      it("refuses padding, standard-alphabet characters, whitespace, impossible lengths and non-canonical tails", () => {
        // "Zh" and "Zm-" have non-zero unused bits in their last character; "Zg" and "Zm8" are the canonical forms.
        for (const bad of ["Zg==", "Zm8=", "+/+/", "Zm9v YmFy", "Zm9v\n", "Z", "Zm9vY", "Zh", "Zm-", "Zm9vYmEé"]) {
          expect(base64urlDecode(bad)).toBeNull();
        }
        expect(base64urlDecode(undefined)).toBeNull();
        expect(base64urlDecode(42)).toBeNull();
      });
    });

    describe("SHA-256 and HMAC-SHA-256", () => {
      it("matches the FIPS 180-2 SHA-256 vectors", async () => {
        expect(hex(await sha256("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        expect(hex(await sha256(""))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
      });

      it("matches RFC 4231 test case 2", async () => {
        const key = await importHmacKey(ascii("Jefe"));
        expect(hex(await hmacSha256(key, "what do ya want for nothing?"))).toBe(
          "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
        );
      });
    });

    describe("timingSafeEqual over SHA-256 digests", () => {
      it("is true for equal inputs and false for one changed byte", async () => {
        const a = randomBytes(32);
        const b = new Uint8Array(a);
        expect(await timingSafeEqual(a, b)).toBe(true);
        b[31] = b[31]! ^ 1;
        expect(await timingSafeEqual(a, b)).toBe(false);
      });

      it("is false for different lengths, a prefix included", async () => {
        expect(await timingSafeEqual("abc", "abcd")).toBe(false);
        expect(await timingSafeEqual(new Uint8Array(32), new Uint8Array(33))).toBe(false);
        expect(await timingSafeEqual("", "a")).toBe(false);
      });

      it("treats a string as its UTF-8 bytes", async () => {
        expect(await timingSafeEqual("state", ascii("state"))).toBe(true);
      });
    });

    describe("HKDF-SHA-256", () => {
      it("matches RFC 5869 test case 1", async () => {
        const okm = await hkdfSha256(
          fromHex("0b".repeat(22)),
          fromHex("000102030405060708090a0b0c"),
          fromHex("f0f1f2f3f4f5f6f7f8f9"),
          42,
        );
        expect(hex(okm)).toBe("3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865");
      });

      it("derives each label with the salt evo-auth as an independent implementation does", async () => {
        expect(HKDF_LABELS).toEqual({
          clientAddress: "evo-auth/v1/client-address",
          oauthFlow: "evo-auth/v1/oauth-flow",
          refreshMac: "evo-auth/v1/refresh-mac",
        });
        expect(hex(await hkdf(FAKE_MASTER, HKDF_LABELS.clientAddress))).toBe(FAKE_DERIVED.clientAddress);
        expect(hex(await hkdf(FAKE_MASTER, HKDF_LABELS.oauthFlow))).toBe(FAKE_DERIVED.oauthFlow);
        expect(hex(await hkdf(FAKE_MASTER, HKDF_LABELS.refreshMac))).toBe(FAKE_DERIVED.refreshMac);
      });

      it("gives three different keys for the client-address, oauth-flow and refresh-mac labels", async () => {
        const master = randomBytes(32);
        const keys = await Promise.all(Object.values(HKDF_LABELS).map(async (label) => hex(await hkdf(master, label))));
        expect(new Set(keys).size).toBe(3);
        // The imported keys behave as their label's bytes and differ from each other.
        const message = "same input for every key";
        const address = hex(await hmacSha256(await deriveClientAddressKey(master), message));
        const refresh = hex(await hmacSha256(await deriveRefreshMacKey(master), message));
        expect(address).not.toBe(refresh);
        expect(refresh).toBe(hex(await hmacSha256(await importHmacKey(fromHex(keys[2]!)), message)));
        expect(address).toBe(hex(await hmacSha256(await importHmacKey(fromHex(keys[0]!)), message)));
      });

      it("imports the internal keys as non-extractable keys of the right algorithm", async () => {
        const master = randomBytes(32);
        const refresh = await deriveRefreshMacKey(master);
        expect(refresh.extractable).toBe(false);
        expect(refresh.algorithm).toMatchObject({ name: "HMAC", hash: { name: "SHA-256" } });
        const flow = await deriveOAuthFlowKey(master);
        expect(flow.extractable).toBe(false);
        expect(flow.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
        expect((await deriveClientAddressKey(master)).extractable).toBe(false);
      });

      it("refuses a master secret under 32 bytes and an unknown label", async () => {
        await expect(hkdf(randomBytes(31), HKDF_LABELS.refreshMac)).rejects.toThrow(TypeError);
        await expect(hkdf(randomBytes(32), "evo-auth/v1/other" as never)).rejects.toThrow(TypeError);
        await expect(deriveRefreshMacKey(randomBytes(31))).rejects.toThrow(TypeError);
      });

      it("derives the second factor's two keys under their own labels, as an independent implementation does", async () => {
        expect(SECOND_FACTOR_SECRET_LABEL).toBe("evo-auth/v1/second-factor-secret");
        expect(BACKUP_CODE_LABEL).toBe("evo-auth/v1/backup-code");
        const others = [...Object.values(HKDF_LABELS), EMAIL_CHALLENGE_LABEL];
        expect(others).not.toContain(SECOND_FACTOR_SECRET_LABEL);
        expect(others).not.toContain(BACKUP_CODE_LABEL);
        // The sealing key opens what a key imported from the reference bytes sealed, and the reverse.
        const sealKey = await deriveSecondFactorSecretKey(FAKE_MASTER);
        expect(sealKey.extractable).toBe(false);
        expect(sealKey.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
        const reference = await crypto.subtle.importKey("raw", fromHex(FAKE_DERIVED.secondFactorSecret), "AES-GCM", false, ["encrypt", "decrypt"]);
        expect(await open(reference, "n", await seal(sealKey, "n", "payload"))).toBe("payload");
        expect(await open(sealKey, "n", await seal(reference, "n", "payload"))).toBe("payload");
        // The backup-code key signs as a key imported from the reference bytes does.
        const backupKey = await deriveBackupCodeKey(FAKE_MASTER);
        expect(backupKey.extractable).toBe(false);
        expect(backupKey.algorithm).toMatchObject({ name: "HMAC", hash: { name: "SHA-256" } });
        const message = "same input for every key";
        const backup = hex(await hmacSha256(backupKey, message));
        expect(backup).toBe(hex(await hmacSha256(await importHmacKey(fromHex(FAKE_DERIVED.backupCode)), message)));
        expect(backup).not.toBe(hex(await hmacSha256(await deriveRefreshMacKey(FAKE_MASTER), message)));
        await expect(deriveSecondFactorSecretKey(randomBytes(31))).rejects.toThrow(TypeError);
        await expect(deriveBackupCodeKey(randomBytes(31))).rejects.toThrow(TypeError);
      });
    });

    describe("random values", () => {
      it("has the sizes of ARC-0003", () => {
        expect(randomBytes(32)).toHaveLength(32);
        for (const make of [newNonce, newState, newCodeVerifier]) {
          const value = make();
          expect(value).toHaveLength(43);
          expect(decode(value)).toHaveLength(32);
        }
        for (const make of [newSessionId, newJti]) {
          const value = make();
          expect(value).toHaveLength(22);
          expect(decode(value)).toHaveLength(16);
        }
        expect(newNonce()).not.toBe(newNonce());
        expect(newSessionId()).not.toBe(newSessionId());
      });

      it("refuses a length that is not an integer from 1 to 65536", () => {
        for (const n of [0, -1, 1.5, 65537, Number.NaN]) expect(() => randomBytes(n)).toThrow(RangeError);
        expect(randomBytes(65536)).toHaveLength(65536);
      });
    });

    describe("PKCE S256", () => {
      it("matches RFC 7636 appendix B", async () => {
        expect(await codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
          "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        );
      });

      it("refuses a code_verifier outside RFC 7636's 43 to 128 unreserved characters", async () => {
        await expect(codeChallengeS256("a".repeat(42))).rejects.toThrow(TypeError);
        await expect(codeChallengeS256("a".repeat(129))).rejects.toThrow(TypeError);
        await expect(codeChallengeS256(`${"a".repeat(42)}+`)).rejects.toThrow(TypeError);
        expect(await codeChallengeS256(newCodeVerifier())).toHaveLength(43);
      });
    });

    describe("seal and open (AES-256-GCM, cookie name as AAD)", () => {
      const name = "__Host-evo_oauth";
      const payload = JSON.stringify({ state: "fake-state", redirect: "/after", exp: 1_700_000_600 });

      it("round-trips and uses a fresh 12-byte IV for each seal", async () => {
        const key = await deriveOAuthFlowKey(randomBytes(32));
        const a = await seal(key, name, payload);
        const b = await seal(key, name, payload);
        expect(a).not.toBe(b);
        expect(decode(a)).toHaveLength(12 + ascii(payload).length + 16);
        expect(hex(decode(a).subarray(0, 12))).not.toBe(hex(decode(b).subarray(0, 12)));
        expect(await open(key, name, a)).toBe(payload);
        expect(await open(key, name, b)).toBe(payload);
      });

      it("refuses a tampered, truncated, malformed or wrong-name value with the same failure", async () => {
        const key = await deriveOAuthFlowKey(randomBytes(32));
        const sealed = await seal(key, name, payload);
        const bytes = decode(sealed);

        const refusals: string[] = [];
        for (const i of [0, 11, 12, bytes.length - 17, bytes.length - 1]) {
          const flipped = new Uint8Array(bytes);
          flipped[i] = flipped[i]! ^ 0x01;
          refusals.push(b64(flipped));
        }
        refusals.push(b64(bytes.subarray(0, bytes.length - 1)));
        refusals.push(b64(bytes.subarray(0, 28)));
        refusals.push(b64(bytes.subarray(0, 27)));
        refusals.push(sealed.slice(0, -1));
        refusals.push("", "not base64url!", `${sealed}=`, ` ${sealed}`, `+${sealed.slice(1)}`, `${sealed.slice(0, -1)}/`);
        for (const value of refusals) expect(await open(key, name, value)).toBeNull();

        expect(await open(key, "__Host-evo_other", sealed)).toBeNull();
        expect(await open(key, "", sealed)).toBeNull();
        expect(await open(key, name, undefined as never)).toBeNull();
      });

      it("refuses a value sealed under another key", async () => {
        const master = randomBytes(32);
        const sealed = await seal(await deriveOAuthFlowKey(master), name, payload);
        expect(await open(await deriveOAuthFlowKey(randomBytes(32)), name, sealed)).toBeNull();
      });

      it("refuses a key that is not AES-256-GCM, an empty name and text with a lone surrogate", async () => {
        const key = await deriveOAuthFlowKey(randomBytes(32));
        await expect(seal(await deriveRefreshMacKey(randomBytes(32)), name, payload)).rejects.toThrow(TypeError);
        await expect(open(await deriveRefreshMacKey(randomBytes(32)), name, "AAAA")).rejects.toThrow(TypeError);
        await expect(seal(key, "", payload)).rejects.toThrow(TypeError);
        await expect(seal(key, name, "\uD800")).rejects.toThrow(TypeError);
        expect(await open(key, name, await seal(key, name, "\u{1F511} ok"))).toBe("\u{1F511} ok");
      });
    });

    describe("ES256", () => {
      it("verifies RFC 7515 appendix A.3's published signature and refuses it altered or in DER form", async () => {
        const key = await importVerifyKey(RFC7515_PUBLIC);
        const signature = decode(RFC7515_SIGNATURE);
        expect(signature).toHaveLength(64);
        expect(await verifyEs256(key, signature, RFC7515_INPUT)).toBe(true);
        expect(await verifyEs256(key, signature, `${RFC7515_INPUT}x`)).toBe(false);
        const tampered = new Uint8Array(signature);
        tampered[5] = tampered[5]! ^ 0x01;
        expect(await verifyEs256(key, tampered, RFC7515_INPUT)).toBe(false);
        expect(await verifyEs256(key, toDer(signature), RFC7515_INPUT)).toBe(false);
      });

      it("computes RFC 7638 thumbprints and ignores any kid member", async () => {
        expect(await thumbprintOfRequiredMembers(RFC7638_RSA)).toBe(RFC7638_THUMBPRINT);
        expect(await jwkThumbprint(RFC7515_PUBLIC)).toBe(RFC7515_THUMBPRINT);
        expect(await jwkThumbprint({ ...RFC7515_PUBLIC, kid: "attacker-chosen", alg: "ES256", use: "sig" })).toBe(
          RFC7515_THUMBPRINT,
        );
      });

      it("signs then verifies with raw 64-byte signatures and refuses a tampered or DER one", async () => {
        const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
          "sign",
          "verify",
        ])) as CryptoKeyPair;
        const privateJwk = await exportPrivateJwk(pair.privateKey);
        const publicJwk = await exportPublicJwk(pair.publicKey);
        expect(Object.keys(publicJwk).sort()).toEqual(["crv", "kty", "x", "y"]);
        expect(Object.keys(privateJwk).sort()).toEqual(["crv", "d", "kty", "x", "y"]);
        expect(await jwkThumbprint(privateJwk)).toBe(await jwkThumbprint(publicJwk));

        const signer = await importSigningKey(privateJwk);
        expect(signer.extractable).toBe(false);
        const verifier = await importVerifyKey(publicJwk);
        const signature = await signEs256(signer, "signing input");
        expect(signature).toHaveLength(64);
        expect(await verifyEs256(verifier, signature, "signing input")).toBe(true);
        expect(await verifyEs256(verifier, signature, "other input")).toBe(false);
        const tampered = new Uint8Array(signature);
        tampered[40] = tampered[40]! ^ 0x80;
        expect(await verifyEs256(verifier, tampered, "signing input")).toBe(false);
        expect(await verifyEs256(verifier, toDer(signature), "signing input")).toBe(false);
        expect(await verifyEs256(verifier, signature.subarray(0, 63), "signing input")).toBe(false);
      });

      it("refuses JWKs that are not exactly ES256 of the expected kind", async () => {
        const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
          "sign",
          "verify",
        ])) as CryptoKeyPair;
        const privateJwk = await exportPrivateJwk(pair.privateKey);
        const bad: unknown[] = [
          privateJwk,
          { ...RFC7515_PUBLIC, crv: "P-384" },
          { ...RFC7515_PUBLIC, kty: "RSA" },
          { ...RFC7515_PUBLIC, alg: "RS256" },
          { ...RFC7515_PUBLIC, use: "enc" },
          { ...RFC7515_PUBLIC, x: RFC7515_PUBLIC.x.slice(1) },
          { ...RFC7515_PUBLIC, y: `${RFC7515_PUBLIC.y}=` },
          null,
          "jwk",
          [RFC7515_PUBLIC],
        ];
        for (const jwk of bad) await expect(importVerifyKey(jwk)).rejects.toThrow(TypeError);
        await expect(importSigningKey(RFC7515_PUBLIC)).rejects.toThrow(TypeError);
        await expect(jwkThumbprint({ ...RFC7515_PUBLIC, crv: "P-521" })).rejects.toThrow(TypeError);
      });
    });

    describe("refresh token {sid}.{gen}.{nonce}.{mac}", () => {
      const key = () => deriveRefreshMacKey(FAKE_MASTER);

      it("matches the known MAC vector and yields its {generation, nonceHash}", async () => {
        const k = await key();
        expect(await refreshMac(k, VECTOR.sid, VECTOR.gen, VECTOR.nonce)).toBe(VECTOR.mac);
        expect(await refreshToken(k, VECTOR.sid, VECTOR.gen, VECTOR.nonce)).toBe(VECTOR_TOKEN);
        expect(await nonceHash(VECTOR.nonce)).toBe(VECTOR.nonceHash);
        const candidate = await verifyRefresh(k, VECTOR_TOKEN, VECTOR.sid);
        expect(candidate).toEqual({ generation: 7, nonceHash: VECTOR.nonceHash });
        expect(Object.isFrozen(candidate)).toBe(true);
      });

      it("round-trips fresh values at generation 0 and at the largest generation", async () => {
        const k = await deriveRefreshMacKey(randomBytes(32));
        for (const gen of [0, 1, 999_999_999]) {
          const sid = newSessionId();
          const nonce = newNonce();
          const token = await refreshToken(k, sid, gen, nonce);
          expect(await verifyRefresh(k, token, sid)).toEqual({ generation: gen, nonceHash: await nonceHash(nonce) });
        }
      });

      it("returns junk for every malformed value, even one whose MAC is right for its text", async () => {
        const k = await key();
        const { sid, nonce, mac } = VECTOR;
        const junk = [
          `${sid}.7.${nonce}`,
          `${sid}.7.${nonce}.${mac}.${mac}`,
          await withRealMac(k, sid, "01", nonce),
          await withRealMac(k, sid, "-1", nonce),
          await withRealMac(k, sid, "1234567890", nonce),
          await withRealMac(k, sid, "1e3", nonce),
          await withRealMac(k, sid, "", nonce),
          await withRealMac(k, sid, "7", nonce.slice(1)),
          await withRealMac(k, sid, "7", `${nonce}A`),
          await withRealMac(k, sid, "7", `${nonce.slice(1)}+`),
          await withRealMac(k, sid, "7", `${nonce.slice(1)}=`),
          `${sid}.7.${nonce}.${mac.slice(1)}`,
          `${sid}.7.${nonce}.${mac}A`,
          `${sid}.7.${nonce}.${mac.slice(1)}/`,
          `${VECTOR_TOKEN}\n`,
          ` ${VECTOR_TOKEN}`,
          "",
          "...",
        ];
        for (const value of junk) expect(await verifyRefresh(k, value, sid)).toBeNull();
        // A sid holding a non-base64url character is junk even when sessionId names that same string.
        const badSid = `${sid.slice(1)}+`;
        expect(await verifyRefresh(k, await withRealMac(k, badSid, "7", nonce), badSid)).toBeNull();
        expect(await verifyRefresh(k, undefined as never, sid)).toBeNull();
        expect(await verifyRefresh(k, VECTOR_TOKEN, undefined as never)).toBeNull();
      });

      it("returns junk for one changed character in any field", async () => {
        const k = await key();
        const fields = VECTOR_TOKEN.split(".");
        for (let f = 0; f < 4; f++) {
          for (let i = 0; i < fields[f]!.length; i++) {
            if (f === 1) {
              // gen is one digit: try every other digit.
              for (const digit of "012345689") {
                const altered = [...fields];
                altered[1] = digit;
                expect(await verifyRefresh(k, altered.join("."), VECTOR.sid)).toBeNull();
              }
              continue;
            }
            const altered = [...fields];
            altered[f] = changeChar(fields[f]!, i);
            const value = altered.join(".");
            expect(await verifyRefresh(k, value, VECTOR.sid)).toBeNull();
            // A changed sid also fails when the uat session id is changed to match it: the MAC no longer fits.
            if (f === 0) expect(await verifyRefresh(k, value, altered[0]!)).toBeNull();
          }
        }
      });

      it("refuses a non-canonical spelling of the MAC's last character", async () => {
        const k = await key();
        // The last of 43 characters carries 4 data bits and 2 unused bits; flipping an unused bit keeps
        // the decoded bytes for a lenient decoder but must not verify.
        const last = VECTOR.mac[42]!;
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        const sibling = alphabet[alphabet.indexOf(last) ^ 1]!;
        expect(await verifyRefresh(k, `${VECTOR.sid}.7.${VECTOR.nonce}.${VECTOR.mac.slice(0, 42)}${sibling}`, VECTOR.sid)).toBeNull();
      });

      it("returns junk for a valid token checked against another session id", async () => {
        const k = await key();
        expect(await verifyRefresh(k, VECTOR_TOKEN, newSessionId())).toBeNull();
        expect(await verifyRefresh(k, VECTOR_TOKEN, VECTOR.sid.toLowerCase())).toBeNull();
        expect(await verifyRefresh(k, VECTOR_TOKEN, `${VECTOR.sid} `)).toBeNull();
      });

      it("returns junk for a token made under another key", async () => {
        const other = await deriveRefreshMacKey(randomBytes(32));
        const token = await refreshToken(other, VECTOR.sid, VECTOR.gen, VECTOR.nonce);
        expect(await verifyRefresh(await key(), token, VECTOR.sid)).toBeNull();
      });

      it("hashes the nonce text, so another spelling of the same bytes gives another hash", async () => {
        // VECTOR.nonce ends in "M"; "N" differs only in the two unused bits, so the bytes are the same.
        const respelled = `${VECTOR.nonce.slice(0, 42)}N`;
        const lenient = (text: string): string =>
          hex(Uint8Array.from(atob(`${text.replace(/-/g, "+").replace(/_/g, "/")}=`), (c) => c.charCodeAt(0)));
        expect(lenient(respelled)).toBe(lenient(VECTOR.nonce));
        const hashA = await nonceHash(VECTOR.nonce);
        const hashB = await nonceHash(respelled);
        expect(hashB).not.toBe(hashA);
        // A token carrying the other spelling with a MAC over it verifies to the other hash, so it cannot
        // match the stored hash of the original nonce.
        const k = await key();
        const token = await refreshToken(k, VECTOR.sid, VECTOR.gen, respelled);
        expect((await verifyRefresh(k, token, VECTOR.sid))?.nonceHash).toBe(hashB);
      });

      it("makes 22-character session ids that verify as sids", async () => {
        const sid = newSessionId();
        expect(sid).toMatch(/^[A-Za-z0-9_-]{22}$/);
        const k = await key();
        expect(await verifyRefresh(k, await refreshToken(k, sid, 3, newNonce()), sid)).not.toBeNull();
      });

      it("refuses to MAC or hash fields that break the format", async () => {
        const k = await key();
        const { sid, nonce } = VECTOR;
        await expect(refreshMac(k, sid.slice(1), 0, nonce)).rejects.toThrow(TypeError);
        await expect(refreshMac(k, `${sid.slice(1)}.`, 0, nonce)).rejects.toThrow(TypeError);
        for (const gen of [-1, 1.5, 1_000_000_000, Number.NaN]) {
          await expect(refreshMac(k, sid, gen, nonce)).rejects.toThrow(TypeError);
        }
        await expect(refreshToken(k, sid, 0, nonce.slice(1))).rejects.toThrow(TypeError);
        await expect(nonceHash(`${nonce.slice(1)}.`)).rejects.toThrow(TypeError);
      });
    });
  });
}
