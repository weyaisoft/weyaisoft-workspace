// Second-factor values sealed the way core seals them, for the reseal cases (REQ-0212): HKDF-SHA-256 over the key with
// the salt evo-auth and the label evo-auth/v1/second-factor-secret gives the AES-256-GCM key, and each value is the
// 12-byte IV, then the ciphertext and tag, with the seal's name as additional data, in base64url. Written here with
// WebCrypto, an implementation of its own, because the Convex tests reach core only through its published entry points.
// Keys are obviously fake fixed bytes; nothing here prints a key, a secret, a code or a sealed value.

import { base64url, fromBase64url } from "../client/encoding.js";

const text = new TextEncoder();
const SECRET_NAME = "second-factor-secret";
const CODE_NAME = "evo-auth backup code";

/** A 32-byte key of one repeated byte, as the variable holds it. */
export function keyText(fill: number): string {
  return base64url(new Uint8Array(32).fill(fill));
}

/** The AES key core derives from a second-factor key. */
export async function aesKey(key: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", fromBase64url(key) as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: text.encode("evo-auth"), info: text.encode("evo-auth/v1/second-factor-secret") }, base, 256);
  return crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function seal(key: CryptoKey, name: string, payload: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(name) }, key, text.encode(payload)));
  const whole = new Uint8Array(iv.length + sealed.length);
  whole.set(iv);
  whole.set(sealed, iv.length);
  return base64url(whole);
}

async function opens(key: CryptoKey, name: string, value: string): Promise<boolean> {
  const bytes = fromBase64url(value);
  try {
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) as BufferSource, additionalData: text.encode(name) }, key, bytes.subarray(12) as BufferSource);
    return true;
  } catch {
    return false;
  }
}

/** A 20-byte authenticator secret sealed under `key`. */
export function sealSecret(key: CryptoKey, fill = 9): Promise<string> {
  return seal(key, SECRET_NAME, base64url(new Uint8Array(20).fill(fill)));
}

/** A backup code sealed under `key`: its SHA-256 digest, in base64url, sealed. */
export async function sealCode(key: CryptoKey, code: string): Promise<string> {
  return seal(key, CODE_NAME, base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", text.encode(code)))));
}

/** Whether the row's secret and every backup code open under `key`. */
export async function allUnder(key: CryptoKey, row: { readonly secretSealed: string; readonly backupCodeHashes: readonly string[] }): Promise<boolean> {
  const checks = [await opens(key, SECRET_NAME, row.secretSealed)];
  for (const code of row.backupCodeHashes) checks.push(await opens(key, CODE_NAME, code));
  return checks.every(Boolean);
}

/** Ten different backup codes, as the codes an enrolment shows. */
export const TEN_CODES: readonly string[] = Array.from({ length: 10 }, (_, index) => `${index}123456789`.slice(0, 10));
