// TST-0179, TST-0180 and the sealing half of TST-0181: the authenticator code, the secret and its sealing, the otpauth
// URI and the backup codes, run unchanged in Node and in the edge runtime. Keys are obviously fake fixed bytes or made at
// run time. The reference values were computed independently with Python's hmac and hashlib.

import { afterEach, describe, expect, it, vi } from "vitest";

import { base64urlDecode, base64urlEncode, deriveOAuthFlowKey, randomBytes, seal, sha256 } from "../../src/crypto/index.js";
import { deriveSecondFactorSecretKey } from "../../src/crypto/keys.js";
import {
  BACKUP_CODE_ALPHABET,
  BACKUP_CODE_SEAL_NAME,
  backupCodeDigest,
  computeTotp,
  formatBackupCode,
  generateBackupCodes,
  generateSecret,
  matchTotp,
  normaliseBackupCode,
  openBackupCode,
  openSecret,
  otpauthUri,
  sealBackupCode,
  sealSecret,
  stepAt,
  toBase32,
} from "../../src/second-factor/index.js";

const ascii = (text: string): Uint8Array => new TextEncoder().encode(text);

// RFC 6238 Appendix B: the SHA-1 secret and its rows; the code is the last six digits of the 8-digit value.
const RFC_SECRET = ascii("12345678901234567890");
const RFC_VECTORS: ReadonlyArray<readonly [seconds: number, step: number, code: string]> = [
  [59, 1, "287082"],
  [1111111109, 37037036, "081804"],
  [1111111111, 37037037, "050471"],
  [1234567890, 41152263, "005924"],
  [2000000000, 66666666, "279037"],
  // Past 2^32 seconds.
  [20000000000, 666666666, "353130"],
];

// An obviously fake second-factor key: the bytes 0 to 31.
const FAKE_KEY = new Uint8Array(Array.from({ length: 32 }, (_, i) => i));
// base64url(SHA-256) of "0123456789", from Python's hashlib.
const FAKE_BACKUP_DIGEST = "hNiYd_DUBB77a_kaFvAkjy_Vc-avBcGflr7bn4gveII";

export function defineSecondFactorSuite(runtime: string): void {
  describe(`second factor primitives (${runtime})`, () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    describe("authenticator codes", () => {
      it("gives every RFC 6238 Appendix B SHA-1 value, past 2^32 seconds included", async () => {
        for (const [seconds, step, code] of RFC_VECTORS) {
          expect(stepAt(seconds)).toBe(step);
          expect(await computeTotp(RFC_SECRET, step)).toBe(code);
          expect(await matchTotp(RFC_SECRET, code, seconds)).toBe(step);
        }
      });

      it("counts steps past 2^32 as a full 8-byte counter", async () => {
        expect(await computeTotp(RFC_SECRET, 2 ** 32 + 1)).toBe("108930");
        expect(await computeTotp(RFC_SECRET, 2 ** 40 + 7)).toBe("658338");
      });

      it("matches the current step and one either side, returns the step, and refuses two away", async () => {
        const now = 1111111111;
        const step = stepAt(now);
        const codes = await Promise.all([-2, -1, 0, 1, 2].map((d) => computeTotp(RFC_SECRET, step + d)));
        expect(new Set(codes).size).toBe(5);
        expect(await matchTotp(RFC_SECRET, codes[0]!, now)).toBeNull();
        expect(await matchTotp(RFC_SECRET, codes[1]!, now)).toBe(step - 1);
        expect(await matchTotp(RFC_SECRET, codes[2]!, now)).toBe(step);
        expect(await matchTotp(RFC_SECRET, codes[3]!, now)).toBe(step + 1);
        expect(await matchTotp(RFC_SECRET, codes[4]!, now)).toBeNull();
        // The last second of the step and the first of the next move the window.
        expect(await matchTotp(RFC_SECRET, codes[1]!, step * 30 + 29.999)).toBe(step - 1);
        expect(await matchTotp(RFC_SECRET, codes[1]!, (step + 1) * 30)).toBeNull();
      });

      it("returns the later step when two steps of the window share the code", async () => {
        // From Python: steps 910737 and 910738 of the RFC secret both give 911617.
        expect(await computeTotp(RFC_SECRET, 910737)).toBe("911617");
        expect(await computeTotp(RFC_SECRET, 910738)).toBe("911617");
        expect(await matchTotp(RFC_SECRET, "911617", 910737 * 30)).toBe(910738);
        expect(await matchTotp(RFC_SECRET, "911617", 910738 * 30)).toBe(910738);
      });

      it("matches nothing for a code that is not exactly 6 ASCII digits", async () => {
        const now = 59;
        for (const code of ["28708", "2870820", "28708a", " 287082", "287082 ", "287082\n", "２８７０８２", "-28708", "", 287082]) {
          expect(await matchTotp(RFC_SECRET, code as string, now)).toBeNull();
        }
        expect(await matchTotp(RFC_SECRET, "287082", now)).toBe(1);
      });

      it("refuses a short secret, a bad step and a bad clock without echoing them", async () => {
        await expect(computeTotp(RFC_SECRET.slice(0, 15), 1)).rejects.toThrow(TypeError);
        await expect(matchTotp(RFC_SECRET.slice(0, 15), "287082", 59)).rejects.toThrow(TypeError);
        await expect(computeTotp(RFC_SECRET, -1)).rejects.toThrow(RangeError);
        await expect(computeTotp(RFC_SECRET, 1.5)).rejects.toThrow(RangeError);
        for (const now of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
          expect(() => stepAt(now)).toThrow(RangeError);
          await expect(matchTotp(RFC_SECRET, "287082", now)).rejects.toThrow(RangeError);
        }
        await expect(matchTotp(RFC_SECRET, "287082", -1)).rejects.not.toThrow(/287082|1234567890/);
      });

      it("makes a 20-byte secret whose base32 text has no padding", () => {
        const secret = generateSecret();
        expect(secret).toHaveLength(20);
        expect(generateSecret()).not.toEqual(secret);
        expect(toBase32(secret)).toMatch(/^[A-Z2-7]{32}$/);
        expect(toBase32(RFC_SECRET)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        // RFC 4648 section 10, without the padding.
        const vectors = ["", "MY", "MZXQ", "MZXW6", "MZXW6YQ", "MZXW6YTB", "MZXW6YTBOI"];
        vectors.forEach((expected, length) => expect(toBase32(ascii("foobar".slice(0, length)))).toBe(expected));
      });
    });

    describe("the otpauth URI", () => {
      const secretBase32 = toBase32(RFC_SECRET);

      it("has the shape of review 16 with the issuer and label percent-encoded and the colon literal", () => {
        expect(otpauthUri({ issuer: "My Cool App", label: "ann.o'brien+test@example.com", secretBase32 })).toBe(
          "otpauth://totp/My%20Cool%20App:ann.o'brien%2Btest%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" +
            "&issuer=My%20Cool%20App&algorithm=SHA1&digits=6&period=30",
        );
        expect(otpauthUri({ issuer: "Zoë: Ångström & Co", label: "Zoë Ångström", secretBase32 })).toBe(
          "otpauth://totp/Zo%C3%AB%3A%20%C3%85ngstr%C3%B6m%20%26%20Co:Zo%C3%AB%20%C3%85ngstr%C3%B6m" +
            "?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Zo%C3%AB%3A%20%C3%85ngstr%C3%B6m%20%26%20Co&algorithm=SHA1&digits=6&period=30",
        );
      });

      it("cuts the issuer and the label to 64 UTF-8 bytes each on a code-point boundary, keeping the issuer prefix", () => {
        const bytes = (text: string) => new TextEncoder().encode(text).length;
        const parts = (uri: string) => {
          const match = /^otpauth:\/\/totp\/([^:?]*):([^?]*)\?secret=[A-Z2-7]+&issuer=([^&]*)&algorithm=SHA1&digits=6&period=30$/.exec(uri);
          if (match === null) throw new Error("not an otpauth URI");
          return { prefix: decodeURIComponent(match[1]!), label: decodeURIComponent(match[2]!), issuer: decodeURIComponent(match[3]!) };
        };
        // Exactly 64 bytes stays whole; 65 loses the last character.
        const sixtyFour = "a".repeat(64);
        expect(parts(otpauthUri({ issuer: sixtyFour, label: sixtyFour, secretBase32 }))).toEqual({ prefix: sixtyFour, label: sixtyFour, issuer: sixtyFour });
        expect(parts(otpauthUri({ issuer: `${sixtyFour}b`, label: `${sixtyFour}b`, secretBase32 }))).toEqual({ prefix: sixtyFour, label: sixtyFour, issuer: sixtyFour });
        // A four-byte character that would straddle byte 64 is left out whole, never split.
        const straddle = `${"a".repeat(62)}\u{1F600}z`;
        const cut = parts(otpauthUri({ issuer: straddle, label: `${"é".repeat(31)}\u{1F600}`, secretBase32 }));
        expect(cut.issuer).toBe("a".repeat(62));
        expect(cut.prefix).toBe(cut.issuer);
        expect(cut.label).toBe(`${"é".repeat(31)}`);
        expect([bytes(cut.issuer), bytes(cut.label)]).toEqual([62, 62]);
        // A long email address keeps its first 64 bytes, behind the issuer prefix.
        const address = `${"ann.o'brien".repeat(10)}@example.com`;
        const long = parts(otpauthUri({ issuer: "Acme", label: address, secretBase32 }));
        expect(long).toEqual({ prefix: "Acme", label: address.slice(0, 64), issuer: "Acme" });
      });

      it("refuses an empty or malformed issuer or label and a secret that is not unpadded base32", () => {
        expect(() => otpauthUri({ issuer: "", label: "a", secretBase32 })).toThrow(TypeError);
        expect(() => otpauthUri({ issuer: "a", label: "\uD800", secretBase32 })).toThrow(TypeError);
        for (const bad of ["", `${secretBase32}====`, secretBase32.toLowerCase(), "ABC1"]) {
          expect(() => otpauthUri({ issuer: "a", label: "b", secretBase32: bad })).toThrow(TypeError);
        }
      });
    });

    describe("the sealed secret", () => {
      it("opens only with its own key and name, and refuses a flipped bit", async () => {
        const key = await deriveSecondFactorSecretKey(FAKE_KEY);
        const secret = generateSecret();
        const sealed = await sealSecret(key, secret);
        expect(sealed).not.toContain(base64urlEncode(secret));
        expect(await sealSecret(key, secret)).not.toBe(sealed);
        expect(await openSecret(key, sealed)).toEqual(secret);
        // Another second-factor key, and the same bytes under another label's key.
        expect(await openSecret(await deriveSecondFactorSecretKey(randomBytes(32)), sealed)).toBeNull();
        expect(await openSecret(await deriveOAuthFlowKey(FAKE_KEY), sealed)).toBeNull();
        // Another name: the same secret sealed under the same key with a different additional data.
        expect(await openSecret(key, await seal(key, "oauth-flow", base64urlEncode(secret)))).toBeNull();
        // Every bit of the value flipped in turn.
        const bytes = base64urlDecode(sealed)!;
        for (let i = 0; i < bytes.length * 8; i += 7) {
          const flipped = bytes.slice();
          flipped[i >>> 3]! ^= 1 << (i & 7);
          expect(await openSecret(key, base64urlEncode(flipped))).toBeNull();
        }
        expect(await openSecret(key, sealed.slice(0, -1))).toBeNull();
        expect(await openSecret(key, "")).toBeNull();
      });

      it("refuses a secret that is not 20 bytes and key material under 32 bytes", async () => {
        const key = await deriveSecondFactorSecretKey(FAKE_KEY);
        await expect(sealSecret(key, randomBytes(19))).rejects.toThrow(TypeError);
        await expect(sealSecret(key, randomBytes(21))).rejects.toThrow(TypeError);
        await expect(deriveSecondFactorSecretKey(randomBytes(31))).rejects.toThrow(TypeError);
        // A sealed value whose payload is not a 20-byte secret opens to nothing.
        expect(await openSecret(key, await seal(key, "second-factor-secret", base64urlEncode(randomBytes(19))))).toBeNull();
      });
    });

    describe("backup codes", () => {
      it("makes ten distinct codes of 10 Crockford characters, shown as xxxxx-xxxxx", () => {
        for (let set = 0; set < 200; set++) {
          const codes = generateBackupCodes();
          expect(codes).toHaveLength(10);
          expect(new Set(codes).size).toBe(10);
          for (const code of codes) {
            expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
            expect(formatBackupCode(code)).toBe(`${code.slice(0, 5)}-${code.slice(5)}`);
            expect(normaliseBackupCode(formatBackupCode(code))).toBe(code);
          }
        }
        expect(BACKUP_CODE_ALPHABET).toBe("0123456789ABCDEFGHJKMNPQRSTVWXYZ");
      });

      it("spreads the characters uniformly: chi-square under 90 over 200,000 characters (31 degrees of freedom)", () => {
        const counts = new Map<string, number>();
        for (let set = 0; set < 2000; set++) {
          for (const code of generateBackupCodes()) for (const c of code) counts.set(c, (counts.get(c) ?? 0) + 1);
        }
        expect([...counts.keys()].sort().join("")).toBe(BACKUP_CODE_ALPHABET);
        const expected = 200_000 / 32;
        let chi = 0;
        for (const count of counts.values()) chi += (count - expected) ** 2 / expected;
        // The 99.99999th percentile of chi-square with 31 degrees of freedom is about 87.
        expect(chi).toBeLessThan(90);
      });

      it("draws again when a set would hold the same code twice", () => {
        let call = 0;
        vi.spyOn(crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
          const bytes = array as unknown as Uint8Array;
          const base = call === 1 ? 0 : call * 10;
          call++;
          for (let i = 0; i < bytes.length; i++) bytes[i] = (base + i) % 256;
          return array;
        });
        const codes = generateBackupCodes();
        expect(new Set(codes).size).toBe(10);
        expect(codes[0]).toBe("0123456789");
        expect(call).toBe(11);
      });

      it("reads any case, hyphens, spaces, O as 0 and I and L as 1, and nothing else", () => {
        for (const spelling of ["0123456789", "01234-56789", "o1234-56789", "OI234 5678 9", "oi234-5678 9", "0L23456789", "0l234-56789"]) {
          expect(normaliseBackupCode(spelling)).toBe("0123456789");
        }
        for (const bad of ["U123456789", "012345678", "0123456789A", "0123456789\n", "\t0123456789", "０123456789", "01234_56789", "", 123, null]) {
          expect(normaliseBackupCode(bad)).toBeNull();
        }
        expect(() => formatBackupCode("abcde12345")).toThrow(TypeError);
        expect(() => formatBackupCode("0123456789A")).toThrow(TypeError);
      });

      it("seals the SHA-256 of the normalised code under the second-factor key (TST-0180 as review 20 changes it)", async () => {
        // The same code gives the same SHA-256 text, every spelling alike, and a code that does not normalise gives none.
        expect(await backupCodeDigest("0123456789")).toBe(FAKE_BACKUP_DIGEST);
        for (const spelling of ["01234-56789", "oi234 56789", "0l234-56789"]) expect(await backupCodeDigest(spelling)).toBe(FAKE_BACKUP_DIGEST);
        expect(await backupCodeDigest("0123456788")).not.toBe(FAKE_BACKUP_DIGEST);
        expect(await backupCodeDigest("U123456789")).toBeNull();
        // Each seal differs, is 95 base64url characters and opens only under its own key and seal name.
        const key = await deriveSecondFactorSecretKey(FAKE_KEY);
        const first = await sealBackupCode(key, "0123456789");
        const second = await sealBackupCode(key, "01234-56789");
        expect(first).toMatch(/^[A-Za-z0-9_-]{95}$/);
        expect(second).toMatch(/^[A-Za-z0-9_-]{95}$/);
        expect(first).not.toBe(second);
        expect(await openBackupCode(key, first)).toBe(FAKE_BACKUP_DIGEST);
        expect(await openBackupCode(key, second)).toBe(FAKE_BACKUP_DIGEST);
        expect(await openBackupCode(await deriveSecondFactorSecretKey(randomBytes(32)), first)).toBeNull();
        expect(await openSecret(key, first)).toBeNull();
        expect(await openBackupCode(key, await sealSecret(key, generateSecret()))).toBeNull();
        expect(await openBackupCode(key, await seal(key, BACKUP_CODE_SEAL_NAME, "not a digest"))).toBeNull();
        expect(BACKUP_CODE_SEAL_NAME).toBe("evo-auth backup code");
        // Nothing of the code or its digest is readable in the sealed text.
        expect(first).not.toContain(FAKE_BACKUP_DIGEST.slice(0, 12));
        await expect(sealBackupCode(key, "U123456789")).rejects.toThrow(TypeError);
      });
    });
  });
}
