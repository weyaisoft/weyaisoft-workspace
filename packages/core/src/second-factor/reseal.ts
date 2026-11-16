// SPDX-License-Identifier: MIT
// The reseal (REQ-0212, ARC-0145; review 20 section 4 as section 10 replaces it, Q3, and section 11 R5): while
// EVO_AUTH_SECOND_FACTOR_KEY is replaced, every secondFactors row whose values all open, some under the previous key, is
// sealed again under the current key by compare-and-set, so nobody has to do anything for it. It runs where the key
// lives: in-process for the standalone server's command, and in the app's own Convex action, never on a laptop that
// pulled sealed values down. Storage only reads pages and writes sealed text; opening and sealing happen here.
//
// It reads both keys whatever secondFactor.enabled says, and refuses to run without the previous key, naming
// EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS and never a value. Nothing here logs, and the answer carries counts and user ids only.

import { type AuthConfig, isValidatedConfig } from "../config/index.js";
import { deriveSecondFactorSecretKey } from "../crypto/keys.js";
import { type AuthSecrets, SecretsError } from "../secrets/index.js";
import type { ResealSecondFactorOutcome, SecondFactorPage, SecondFactorPageRow, SecondFactorSealedTexts } from "../storage/operations.js";
import { type SecondFactorKeys, allOpen, buildReseal, openRow, somePrevious, wipeRow } from "./two-keys.js";

/**
 * What the reseal reads and writes through: a page read over secondFactors rows from a cursor (null for the first),
 * and the storage operation resealSecondFactor, a compare-and-set on the row's three sealed fields.
 */
export interface ResealSecondFactorsIo {
  readPage(after: string | null): Promise<SecondFactorPage>;
  reseal(userId: string, kind: string, expected: SecondFactorSealedTexts, next: SecondFactorSealedTexts): Promise<ResealSecondFactorOutcome>;
}

/**
 * Where a run starts and when it stops early: `after`, the previous run's `next` (none for the first run); `stop`, asked
 * between pages, true to stop with the cursor of the next page (the Convex action's time budget). Without it the run
 * goes on until the last page.
 */
export interface ResealSecondFactorsOptions {
  readonly after?: string | null;
  readonly stop?: () => boolean;
}

/**
 * A run's counts: `resealed`, rows sealed again under the current key; `stillPrevious`, rows still under the previous key
 * after a lost race and the one retry; `neither`, the user ids of rows with a value that opens under neither key, which
 * were sealed under a third, older key; `oldFormat`, the user ids of rows whose backup codes are still the 43-character
 * keyed hashes stored before codes were sealed (review 20 section 12 B7, section 13 R15), which no key opens and which
 * are not resealed: the person makes new codes, or the factor is removed; `next`, the cursor to run again from, or null
 * once the last page was read. One run counts and lists each row once, by its user and kind, however often a page read
 * gives it (section 12 B1).
 */
export interface ResealSecondFactorsResult {
  readonly resealed: number;
  readonly stillPrevious: number;
  readonly neither: readonly string[];
  readonly oldFormat: readonly string[];
  readonly next: string | null;
}

const PREVIOUS_KEY = "EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS";
const CURRENT_KEY = "EVO_AUTH_SECOND_FACTOR_KEY";
/** A backup code stored before codes were sealed: base64url(HMAC-SHA-256), 43 characters, never a 95-character seal. */
const OLD_FORMAT_CODE = /^[A-Za-z0-9_-]{43}$/;

/** The two keys, derived from the auth role's secrets whatever secondFactor.enabled says; refused by name without either. */
async function bothKeys(secrets: AuthSecrets): Promise<SecondFactorKeys> {
  const current = secrets.secondFactorKey();
  const previous = secrets.secondFactorPreviousKey();
  try {
    if (previous === null) {
      throw new SecretsError([{ variable: PREVIOUS_KEY, problem: "is not set; the reseal moves what was sealed under the previous second-factor key to the current one, so it needs both" }]);
    }
    if (current === null) {
      throw new SecretsError([{ variable: CURRENT_KEY, problem: "is not set; the reseal seals under the current second-factor key, so it needs both" }]);
    }
    const [currentKey, previousKey] = await Promise.all([deriveSecondFactorSecretKey(current), deriveSecondFactorSecretKey(previous)]);
    return { current: currentKey, previous: previousKey };
  } finally {
    current?.fill(0);
    previous?.fill(0);
  }
}

type RowOutcome = "resealed" | "changed" | "neither" | "old_format" | "current";

/** One row: opened whole; left alone under the current key, counted for neither, or resealed by compare-and-set. */
async function resealRow(keys: SecondFactorKeys, io: ResealSecondFactorsIo, row: SecondFactorPageRow): Promise<RowOutcome> {
  if (row.backupCodeHashes.some((code) => OLD_FORMAT_CODE.test(code))) return "old_format";
  const texts: SecondFactorSealedTexts = { secretSealed: row.secretSealed, pendingSecretSealed: row.pendingSecretSealed, backupCodeHashes: row.backupCodeHashes };
  const opened = await openRow(keys, texts);
  try {
    if (!allOpen(opened)) return "neither";
    if (!somePrevious(opened)) return "current";
    const reseal = await buildReseal(keys, opened);
    if (reseal === null) return "current";
    const answer = await io.reseal(row.userId, row.kind, reseal.expected, reseal.next);
    if (answer?.outcome !== "resealed" && answer?.outcome !== "changed") throw new Error("resealSecondFactor gave an outcome the storage interface does not name");
    return answer.outcome;
  } finally {
    wipeRow(opened);
  }
}

/**
 * resealSecondFactors(config, secrets, io, { after, stop }) (ARC-0145): works through pages of secondFactors rows from
 * `after`. For each row it opens every value (the secret, the pending secret and each backup code) with the current key
 * and then the previous one. A row with a backup code in the old format is not opened or resealed and its user id goes
 * into `oldFormat`. A row whose values all open under the current key is left alone; a row with a value that
 * opens under neither key is not resealed and its user id goes into `neither`; a row whose values all open, some under
 * the previous key, gets one io.reseal with the texts it read and every value sealed under the current key. On changed
 * (R5) the page is read again from the same cursor only to get that row's fresh texts, the row is opened again and
 * resealed once more; the other rows of the page are not touched again, and a second changed counts the row in
 * `stillPrevious`. Refuses without EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS (or the key itself), naming the variable.
 */
export async function resealSecondFactors(
  config: AuthConfig,
  secrets: AuthSecrets,
  io: ResealSecondFactorsIo,
  options: ResealSecondFactorsOptions = {},
): Promise<ResealSecondFactorsResult> {
  if (!isValidatedConfig(config)) throw new TypeError("resealSecondFactors: config must be the object validateConfig returned");
  if (io === null || typeof io !== "object" || typeof io.readPage !== "function" || typeof io.reseal !== "function") {
    throw new TypeError("resealSecondFactors: io must be { readPage(after), reseal(userId, kind, expected, next) }");
  }
  const { after: start = null, stop } = options ?? {};
  if (start !== null && typeof start !== "string") throw new TypeError("resealSecondFactors: options.after must be null or the next of an earlier run");
  if (stop !== undefined && typeof stop !== "function") throw new TypeError("resealSecondFactors: options.stop must be a function");
  const keys = await bothKeys(secrets);

  let resealed = 0;
  let stillPrevious = 0;
  const neither: string[] = [];
  const oldFormat: string[] = [];
  // A page after a deleted cursor row may give rows of the same creation time again (section 12 B1): each counts once.
  const seen = new Set<string>();
  let after: string | null = start;
  for (;;) {
    const page = await io.readPage(after);
    for (const row of page.rows) {
      const id = `${row.kind}|${row.userId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      let outcome = await resealRow(keys, io, row);
      if (outcome === "changed") {
        // Once more with the row's fresh texts, read from the same cursor (R5).
        const fresh = (await io.readPage(after)).rows.find((each) => each.userId === row.userId && each.kind === row.kind);
        outcome = fresh === undefined ? "current" : await resealRow(keys, io, fresh);
        if (outcome === "changed") stillPrevious += 1;
      }
      if (outcome === "resealed") resealed += 1;
      else if (outcome === "neither") neither.push(row.userId);
      else if (outcome === "old_format") oldFormat.push(row.userId);
    }
    after = page.next;
    if (after === null || stop?.() === true) break;
  }
  return { resealed, stillPrevious, neither, oldFormat, next: after };
}
