// SPDX-License-Identifier: MIT
// Opening a second factor's values under two keys (ARC-0144, ARC-0145; review 20 section 3 as section 10 replaces it, Q7
// and Q8). While EVO_AUTH_SECOND_FACTOR_KEY is replaced, a row's values (the secret, the pending secret and each backup
// code) may be sealed under the current key or the previous one. Opening always tries the current key, then the
// previous one; GCM's check says which key worked, and every failure is one outcome. A route opens every value of the
// row before any comparison or storage call, so whether it answers 503 never depends on the code given (Q7); the reseal
// (expected: the texts read; next: every value sealed under the current key) is built only when every value opens and
// some are under the previous key (Q8). Core's resealSecondFactors uses the same functions.
//
// Nothing here logs, and no error carries a key, a secret, a code, a hash or a sealed value.

import type { Bytes } from "../crypto/encoding.js";
import { seal } from "../crypto/seal.js";
import type { SecondFactorReseal, SecondFactorSealedTexts } from "../storage/operations.js";
import { BACKUP_CODE_SEAL_NAME, backupCodeDigest, openBackupCode } from "./backup-codes.js";
import { openSecret, sealSecret } from "./totp.js";

/** The keys a route or the reseal opens with: the current key, and the previous one while the key is rotated. */
export interface SecondFactorKeys {
  /** deriveSecondFactorSecretKey over EVO_AUTH_SECOND_FACTOR_KEY: opens, and seals everything new. */
  readonly current: CryptoKey;
  /** deriveSecondFactorSecretKey over EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS, or null when it is not set. */
  readonly previous: CryptoKey | null;
}

/** Which key a value opened under. */
export type Under = "current" | "previous";

/** A row's stored texts: the secret, the pending secret or null, and the sealed backup codes. */
export type SealedTexts = SecondFactorSealedTexts;

interface Opened<T> {
  readonly value: T;
  readonly under: Under;
}

/** A row with every value opened: null for a value that opens under neither key. */
export interface OpenedRow {
  /** The texts as they were read: a reseal's `expected`. */
  readonly texts: SealedTexts;
  readonly secret: Opened<Bytes> | null;
  /** Null when there is no pending secret, or when it opens under neither key (texts.pendingSecretSealed tells them apart). */
  readonly pending: Opened<Bytes> | null;
  /** Each code's SHA-256 text, in the stored order. */
  readonly codes: readonly (Opened<string> | null)[];
}

async function underEither<T>(keys: SecondFactorKeys, opener: (key: CryptoKey) => Promise<T | null>): Promise<Opened<T> | null> {
  const current = await opener(keys.current);
  if (current !== null) return { value: current, under: "current" };
  if (keys.previous === null) return null;
  const previous = await opener(keys.previous);
  return previous === null ? null : { value: previous, under: "previous" };
}

function requireKeys(keys: SecondFactorKeys, caller: string): void {
  if (keys === null || typeof keys !== "object" || !(keys.current instanceof CryptoKey) || (keys.previous !== null && !(keys.previous instanceof CryptoKey))) {
    throw new TypeError(`${caller}: keys must be { current, previous } of derived keys, previous null when it is not set`);
  }
}

/** Opens every value of the row, each with the current key and then the previous one. */
export async function openRow(keys: SecondFactorKeys, texts: SealedTexts): Promise<OpenedRow> {
  requireKeys(keys, "openRow");
  const secret = await underEither(keys, (key) => openSecret(key, texts.secretSealed));
  const pending = texts.pendingSecretSealed === null ? null : await underEither(keys, (key) => openSecret(key, texts.pendingSecretSealed as string));
  const codes: (Opened<string> | null)[] = [];
  for (const sealed of texts.backupCodeHashes) codes.push(await underEither(keys, (key) => openBackupCode(key, sealed)));
  return { texts, secret, pending, codes };
}

/** Zeroes the opened secrets. */
export function wipeRow(opened: OpenedRow): void {
  opened.secret?.value.fill(0);
  opened.pending?.value.fill(0);
}

/** True when every value of the row opened, under either key. */
export function allOpen(opened: OpenedRow): boolean {
  return opened.secret !== null && (opened.texts.pendingSecretSealed === null || opened.pending !== null) && opened.codes.every((code) => code !== null);
}

/** True when some value of the row opened under the previous key. */
export function somePrevious(opened: OpenedRow): boolean {
  return opened.secret?.under === "previous" || opened.pending?.under === "previous" || opened.codes.some((code) => code?.under === "previous");
}

/** Compares two strings of the same length without stopping at the first difference. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/**
 * The index of the stored code the given code matches, or -1. The SHA-256 of the normalised code is compared in
 * constant time against every opened code, whichever matches (ARC-0114); a code that does not normalise is compared as
 * an empty text, so it matches nothing after the same work.
 */
export async function matchBackupCode(opened: OpenedRow, code: string): Promise<number> {
  const digest = (await backupCodeDigest(code)) ?? "";
  let found = -1;
  opened.codes.forEach((each, index) => {
    if (each !== null && sameText(each.value, digest) && found < 0) found = index;
  });
  return found;
}

/**
 * The reseal for a row (Q8): null when nothing is under the previous key or a value opens under neither key (the row
 * then shows in the reseal's K); otherwise `expected` is the texts read and `next` every value sealed under the current
 * key, a value already under it kept as it is stored.
 */
export async function buildReseal(keys: SecondFactorKeys, opened: OpenedRow): Promise<SecondFactorReseal | null> {
  requireKeys(keys, "buildReseal");
  if (!allOpen(opened) || !somePrevious(opened)) return null;
  const { texts } = opened;
  const again = async (value: Opened<Bytes>, stored: string): Promise<string> => (value.under === "current" ? stored : sealSecret(keys.current, value.value));
  const secretSealed = await again(opened.secret as Opened<Bytes>, texts.secretSealed);
  const pendingSecretSealed = texts.pendingSecretSealed === null ? null : await again(opened.pending as Opened<Bytes>, texts.pendingSecretSealed);
  const backupCodeHashes: string[] = [];
  for (const [index, code] of opened.codes.entries()) {
    const value = code as Opened<string>;
    backupCodeHashes.push(value.under === "current" ? (texts.backupCodeHashes[index] as string) : await seal(keys.current, BACKUP_CODE_SEAL_NAME, value.value));
  }
  return { expected: texts, next: { secretSealed, pendingSecretSealed, backupCodeHashes } };
}

/** The value a matched secret is stored as under the current key: the stored text when it opened under it (Q9). */
export async function currentSealOf(keys: SecondFactorKeys, opened: Opened<Bytes>, stored: string): Promise<string> {
  return opened.under === "current" ? stored : sealSecret(keys.current, opened.value);
}
