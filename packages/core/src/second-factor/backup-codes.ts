// SPDX-License-Identifier: MIT
// Backup codes (review 16 section 4 and section 13 point 9, ARC-0114): ten codes of 10 characters of Crockford's base32
// alphabet, 50 bits each, shown as xxxxx-xxxxx. A typed code is normalised by Crockford decoding and hashed with
// HMAC-SHA-256 under the key deriveBackupCodeKey makes; storage receives only the hashes. No error message carries a code
// or a hash.

import { hmacSha256 } from "../crypto/digest.js";
import { base64urlEncode } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";

/** Crockford's base32 alphabet: no I, L, O or U. */
export const BACKUP_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** Codes in a set. */
export const BACKUP_CODE_COUNT = 10;
/** Characters in a code. */
export const BACKUP_CODE_LENGTH = 10;

const CANONICAL = /^[0-9A-HJKMNP-TV-Z]{10}$/;
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/**
 * Ten distinct codes in their canonical form (10 upper-case characters, no hyphen). Each character is the low 5 bits of
 * one random byte: 32 divides 256, so every character is exactly uniform and no byte needs to be rejected.
 */
export function generateBackupCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < BACKUP_CODE_COUNT) {
    let code = "";
    for (const byte of randomBytes(BACKUP_CODE_LENGTH)) code += BACKUP_CODE_ALPHABET[byte & 31]!;
    codes.add(code);
  }
  return [...codes];
}

/** A canonical code as it is shown: xxxxx-xxxxx. */
export function formatBackupCode(code: string): string {
  if (typeof code !== "string" || !CANONICAL.test(code)) {
    throw new TypeError(`formatBackupCode: expected ${BACKUP_CODE_LENGTH} characters of the backup code alphabet`);
  }
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

/**
 * The canonical form of a code as a person typed it, or null when it cannot be one: upper-cased, hyphens and spaces
 * removed, O read as 0 and I and L as 1 (Crockford decoding). Anything else outside the alphabet, U included, any
 * character that is not printable ASCII, and any length but 10 after removal give null, which matches nothing.
 */
export function normaliseBackupCode(input: unknown): string | null {
  if (typeof input !== "string" || !PRINTABLE_ASCII.test(input)) return null;
  const text = input.toUpperCase().replace(/[- ]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return CANONICAL.test(text) ? text : null;
}

function requireBackupCodeKey(key: unknown): asserts key is CryptoKey {
  const algorithm = (key as { algorithm?: { name?: unknown; hash?: { name?: unknown } } } | null)?.algorithm;
  const usages = (key as { usages?: unknown } | null)?.usages;
  if (algorithm?.name !== "HMAC" || algorithm.hash?.name !== "SHA-256" || !Array.isArray(usages) || !usages.includes("sign")) {
    throw new TypeError("hashBackupCode: expected the HMAC-SHA-256 key from deriveBackupCodeKey");
  }
}

/**
 * base64url(HMAC-SHA-256) of the normalised code under the key from deriveBackupCodeKey, or null when the code does not
 * normalise, so it matches no stored hash. Two spellings of one code hash alike.
 */
export async function hashBackupCode(key: CryptoKey, code: string): Promise<string | null> {
  requireBackupCodeKey(key);
  const normalised = normaliseBackupCode(code);
  if (normalised === null) return null;
  return base64urlEncode(await hmacSha256(key, normalised));
}
