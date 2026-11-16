// SPDX-License-Identifier: MIT
// What the second-factor routes share while EVO_AUTH_SECOND_FACTOR_KEY is rotated (ARC-0144; review 20 section 3 as
// section 10 replaces it, Q2, Q5, Q7 to Q9): the two keys, a row opened whole before any comparison or storage call, the
// 503 for a value checked against that opens under neither key, and the one retry after `changed`.
//
// The 503 (ruling 3 as Q5 and Q7 correct it): only when the value the route checks against (the working secret for an
// authenticator code, any one of the row's backup codes for a backup code, the secret waiting for a confirm) opens under
// neither key. It logs second_factor.key_unusable with the reason unavailable and nothing else (the logger takes an event
// name and a reason code only, so no user id), writes no audit event and counts no attempt. Another value of the row that
// will not open only stops the reseal; the reseal command counts that row.

import type { SecondFactorKeys, SealedTexts } from "../second-factor/index.js";
import type { SecondFactorRow } from "../storage/operations.js";
import { type Context, refuse } from "./index.js";

/** The keys a second-factor route context carries. */
export interface SecondFactorRouteKeys {
  /** deriveSecondFactorSecretKey over EVO_AUTH_SECOND_FACTOR_KEY: opens, and seals everything new (ARC-0112). */
  readonly secretKey: CryptoKey;
  /**
   * deriveSecondFactorSecretKey over EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS while the key is rotated, otherwise null: opens
   * what was sealed under the key being replaced (ARC-0144).
   */
  readonly previousSecretKey: CryptoKey | null;
}

/** The two keys of a route context, checked: a TypeError naming the field for anything that is not a derived key. */
export function routeKeys(ctx: SecondFactorRouteKeys, caller: string): SecondFactorKeys {
  const { secretKey, previousSecretKey } = ctx;
  if (!(secretKey instanceof CryptoKey)) throw new TypeError(`${caller}: ctx.secretKey must be the derived key`);
  const previous = previousSecretKey ?? null;
  if (previous !== null && !(previous instanceof CryptoKey)) throw new TypeError(`${caller}: ctx.previousSecretKey must be the derived key or null`);
  return { current: secretKey, previous };
}

/** A row's three sealed fields as readSecondFactor gave them. */
export function textsOfRow(row: SecondFactorRow): SealedTexts {
  return { secretSealed: row.secretSealed, pendingSecretSealed: row.pendingSecretSealed ?? null, backupCodeHashes: [...row.backupCodeHashes] };
}

/** 503 unavailable for a value checked against that opens under neither key, logged by its cause and nothing else. */
export function keyUnusable(c: Context): Response {
  c.logger("second_factor.key_unusable", "unavailable");
  return refuse(c, "unavailable");
}

/** 503 unavailable after a second `changed` in a row (Q2): nothing is counted. */
export function changedTwice(c: Context): Response {
  c.logger("second_factor.changed_twice", "unavailable");
  return refuse(c, "unavailable");
}

/** How many times a route tries an operation that answered `changed`: once, then once again after reading again (Q2). */
export const ROUNDS = 2;
