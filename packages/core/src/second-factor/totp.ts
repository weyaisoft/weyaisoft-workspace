// SPDX-License-Identifier: MIT
// Authenticator codes (review 16 section 3, ARC-0112): RFC 6238 with HMAC-SHA1 through Web Crypto, 6 digits, a 30-second
// step, the current step and one either side. The secret is 20 random bytes, sealed with seal() under the key that
// deriveSecondFactorSecretKey makes, with the name second-factor-secret as additional authenticated data. Nothing here
// stores anything or knows of replay: the caller passes the matched step to the storage operation that refuses a step at
// or before the last one used. No error message carries a secret, a sealed secret or a code.

import { timingSafeEqual } from "../crypto/digest.js";
import { type Bytes, base64urlDecode, base64urlEncode, isUint8Array } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";
import { open, seal } from "../crypto/seal.js";

/** The secret's length in bytes (RFC 4226 section 4 recommends 160 bits). */
export const SECRET_BYTES = 20;
/** Digits in a code. */
export const TOTP_DIGITS = 6;
/** Seconds in a step. */
export const TOTP_PERIOD_SECONDS = 30;
/** The additional authenticated data a secret is sealed with. */
export const SECRET_SEAL_NAME = "second-factor-secret";

// RFC 4226 section 4, requirement R6: the shared secret is at least 128 bits.
const MIN_SECRET_BYTES = 16;
const CODE = /^[0-9]{6}$/;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_TEXT = /^[A-Z2-7]+$/;
const TWO_TO_32 = 0x1_0000_0000;

/** A new secret: 20 bytes from crypto.getRandomValues. */
export function generateSecret(): Bytes {
  return randomBytes(SECRET_BYTES);
}

/** The whole number of 30-second steps since the Unix epoch at the given time in seconds. */
export function stepAt(nowSeconds: number): number {
  if (typeof nowSeconds !== "number" || !Number.isFinite(nowSeconds) || nowSeconds < 0 || nowSeconds > Number.MAX_SAFE_INTEGER) {
    throw new RangeError("stepAt: the time must be a finite number of seconds from 0");
  }
  return Math.floor(nowSeconds / TOTP_PERIOD_SECONDS);
}

function requireSecret(secret: unknown, what: string): asserts secret is Uint8Array {
  if (!isUint8Array(secret) || secret.length < MIN_SECRET_BYTES) {
    throw new TypeError(`${what}: the secret must be a Uint8Array of at least ${MIN_SECRET_BYTES} bytes`);
  }
}

function importTotpKey(secret: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new Uint8Array(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
}

// The step as an 8-byte big-endian counter (RFC 4226 section 5.1), exact for every safe integer, so a time past 2^32
// seconds or a step past 2^32 does not wrap.
function counter(step: number): Bytes {
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, Math.floor(step / TWO_TO_32));
  view.setUint32(4, step % TWO_TO_32);
  return bytes;
}

// HMAC-SHA1 over the counter, then RFC 4226 section 5.3's dynamic truncation to 6 zero-padded digits.
async function codeAt(key: CryptoKey, step: number): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter(step)));
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

/** The 6-digit code for the secret at the step. */
export async function computeTotp(secret: Uint8Array, step: number): Promise<string> {
  requireSecret(secret, "computeTotp");
  if (!Number.isSafeInteger(step) || step < 0) throw new RangeError("computeTotp: the step must be a whole number from 0");
  return codeAt(await importTotpKey(secret), step);
}

/**
 * The step a code matches at the given time, or null. Only a code of exactly 6 ASCII digits can match. The current step
 * and the one either side are all computed and all compared in constant time, whichever matches. When two of them share
 * the code, the later step is returned, so storage's "only a later step" rule refuses the same code at the other one.
 */
export async function matchTotp(secret: Uint8Array, code: string, nowSeconds: number): Promise<number | null> {
  requireSecret(secret, "matchTotp");
  const now = stepAt(nowSeconds);
  if (typeof code !== "string" || !CODE.test(code)) return null;
  const key = await importTotpKey(secret);
  const steps = [now - 1, now, now + 1].filter((step) => step >= 0);
  const expected = await Promise.all(steps.map((step) => codeAt(key, step)));
  const equal = await Promise.all(expected.map((candidate) => timingSafeEqual(candidate, code)));
  let matched: number | null = null;
  for (let i = 0; i < steps.length; i++) if (equal[i]) matched = steps[i]!;
  return matched;
}

/** RFC 4648 base32 without padding: the secret as the set-up screen shows it. */
export function toBase32(bytes: Uint8Array): string {
  if (!isUint8Array(bytes)) throw new TypeError("toBase32: expected a Uint8Array");
  let out = "";
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(acc >>> bits) & 31]!;
    }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32_ALPHABET[(acc << (5 - bits)) & 31]!;
  return out;
}

/** The most UTF-8 bytes of the label and of the issuer the URI carries (review 16 section 14 point 1). */
export const OTPAUTH_PART_MAX_BYTES = 64;

const utf8 = new TextEncoder();

/**
 * The longest leading part of `value` whose UTF-8 form is at most OTPAUTH_PART_MAX_BYTES, cut between code points, so
 * no character is split. A lone surrogate is left in place for encodeURIComponent to refuse.
 */
function cutToBytes(value: string): string {
  if (utf8.encode(value).length <= OTPAUTH_PART_MAX_BYTES) return value;
  let out = "";
  let bytes = 0;
  for (const character of value) {
    const size = utf8.encode(character).length;
    if (bytes + size > OTPAUTH_PART_MAX_BYTES) break;
    out += character;
    bytes += size;
  }
  return out;
}

function uriPart(value: unknown, what: string): string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`otpauthUri: the ${what} must be a non-empty string`);
  try {
    return encodeURIComponent(cutToBytes(value));
  } catch {
    throw new TypeError(`otpauthUri: the ${what} must be well-formed text`);
  }
}

/** The fields of an otpauth URI. */
export interface OtpauthFields {
  /** appName, or the hostname of publicUrl while appName is unset. */
  readonly issuer: string;
  /** The user's email address when they have one, otherwise their display name. */
  readonly label: string;
  /** toBase32 of the secret. */
  readonly secretBase32: string;
}

/**
 * otpauth://totp/{issuer}:{label}?secret=…&issuer={issuer}&algorithm=SHA1&digits=6&period=30, with the issuer and the
 * label each cut to OTPAUTH_PART_MAX_BYTES of UTF-8 on a code-point boundary, then percent-encoded by
 * encodeURIComponent, and the colon between them literal; the issuer prefix of the label is kept, since several
 * authenticator apps show it. Even fully percent-encoded, the URI stays under 700 characters.
 */
export function otpauthUri(fields: OtpauthFields): string {
  const issuer = uriPart(fields?.issuer, "issuer");
  const label = uriPart(fields?.label, "label");
  const secret = fields?.secretBase32;
  if (typeof secret !== "string" || !BASE32_TEXT.test(secret)) {
    throw new TypeError("otpauthUri: the secret must be unpadded upper-case base32 text");
  }
  return `otpauth://totp/${issuer}:${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
}

/** Seals a 20-byte secret under the key from deriveSecondFactorSecretKey: the value stored as secretSealed. */
export async function sealSecret(key: CryptoKey, secret: Uint8Array): Promise<string> {
  if (!isUint8Array(secret) || secret.length !== SECRET_BYTES) {
    throw new TypeError(`sealSecret: the secret must be a Uint8Array of ${SECRET_BYTES} bytes`);
  }
  return seal(key, SECRET_SEAL_NAME, base64urlEncode(secret));
}

/**
 * Opens a value made by sealSecret under the same key. Returns the 20-byte secret, or null for every failure alike: a
 * tampered, truncated or malformed value, another key, or a value sealed under another name.
 */
export async function openSecret(key: CryptoKey, sealed: string): Promise<Bytes | null> {
  const text = await open(key, SECRET_SEAL_NAME, sealed);
  if (text === null) return null;
  const secret = base64urlDecode(text);
  return secret !== null && secret.length === SECRET_BYTES ? secret : null;
}
