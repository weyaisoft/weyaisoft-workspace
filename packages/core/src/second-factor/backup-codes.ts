// SPDX-License-Identifier: MIT
// Backup codes (review 16 section 4 and section 13 point 9, ARC-0114, review 20 ruling 2): ten codes of 10 characters of
// Crockford's base32 alphabet, 50 bits each, shown as xxxxx-xxxxx. A typed code is normalised by Crockford decoding and
// hashed with SHA-256; what is stored is that hash sealed under the second-factor key with the seal name
// "evo-auth backup code", so it can be opened and sealed again under a new key without the code (a reseal). Storage
// receives only the sealed text. No error message carries a code, a hash or a sealed value.

import { sha256 } from "../crypto/digest.js";
import { base64urlEncode } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";
import { open, seal } from "../crypto/seal.js";

/** Crockford's base32 alphabet: no I, L, O or U. */
export const BACKUP_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** Codes in a set. */
export const BACKUP_CODE_COUNT = 10;
/** Characters in a code. */
export const BACKUP_CODE_LENGTH = 10;

const CANONICAL = /^[0-9A-HJKMNP-TV-Z]{10}$/;
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;
/** A SHA-256 as base64url: 43 characters. */
const DIGEST = /^[A-Za-z0-9_-]{43}$/;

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

/** The additional authenticated data a backup code is sealed with (ARC-0114), so it never opens as a secret. */
export const BACKUP_CODE_SEAL_NAME = "evo-auth backup code";

/** A sealed backup code: 12 bytes of IV, the 43-character SHA-256 text and 16 bytes of tag, 71 bytes in base64url. */
export const SEALED_BACKUP_CODE_LENGTH = 95;

/**
 * base64url(SHA-256) of the normalised code, or null when the code does not normalise, so it matches nothing. Two
 * spellings of one code give the same text. No key: the seal around it is what a stolen table cannot open (ARC-0114).
 */
export async function backupCodeDigest(code: string): Promise<string | null> {
  const normalised = normaliseBackupCode(code);
  if (normalised === null) return null;
  return base64urlEncode(await sha256(normalised));
}

/**
 * The stored form of a code (ARC-0114, review 20 ruling 2): seal(key, "evo-auth backup code", base64url(SHA-256(normalised
 * code))), exactly SEALED_BACKUP_CODE_LENGTH characters. Throws for a code that does not normalise: the route seals only
 * codes it made.
 */
export async function sealBackupCode(key: CryptoKey, code: string): Promise<string> {
  const digest = await backupCodeDigest(code);
  if (digest === null) throw new TypeError("sealBackupCode: expected a backup code");
  return seal(key, BACKUP_CODE_SEAL_NAME, digest);
}

/** The SHA-256 text a sealed code holds, or null for every failure alike: another key, another name, a damaged value. */
export async function openBackupCode(key: CryptoKey, sealed: string): Promise<string | null> {
  if (typeof sealed !== "string" || sealed.length !== SEALED_BACKUP_CODE_LENGTH) return null;
  const digest = await open(key, BACKUP_CODE_SEAL_NAME, sealed);
  return digest !== null && DIGEST.test(digest) ? digest : null;
}
