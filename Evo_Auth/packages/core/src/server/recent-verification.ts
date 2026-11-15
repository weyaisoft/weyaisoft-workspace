// SPDX-License-Identifier: MIT
// requireRecentVerification for an app's own actions (ARC-0121, REQ-0187; review 16 section 9). The app asks whether
// the signed-in person confirmed their identity recently, from the token's vat claim as getAuth's signed-in state or
// getEvoIdentity's identity carries it (verifiedAt). It writes nothing, so an app's own action never uses the
// confirmation up: using it up applies only to Evo Auth's own changes to the ways into an account, which read the session
// row and never this claim (ARC-0037).

import { SETTINGS } from "../config/index.js";

// The bounds of reverification.maxAgeSeconds, taken from the settings definition so the two cannot drift (ARC-0004).
const MAX_AGE_SETTING = SETTINGS.find((setting) => setting.name === "reverification.maxAgeSeconds");
if (MAX_AGE_SETTING?.min === undefined || MAX_AGE_SETTING.max === undefined) {
  throw new Error("the setting reverification.maxAgeSeconds has no bounds in the settings definition");
}
const MIN_SECONDS: number = MAX_AGE_SETTING.min;
const MAX_SECONDS: number = MAX_AGE_SETTING.max;

/** What requireRecentVerification reads: getAuth's state or the identity getEvoIdentity returns on Convex. */
export interface VerificationHolder {
  /** When the person last confirmed their identity, in milliseconds since the epoch; null or absent for never. */
  readonly verifiedAt?: number | null;
}

/** The window an app's action allows, in whole seconds from 60 to 3600 (the bounds of reverification.maxAgeSeconds). */
export interface RecentVerificationOptions {
  readonly maxAgeSeconds: number;
}

/** requireRecentVerification's answer. */
export type RecentVerificationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: "reverification_required"; readonly maxAgeSeconds: number };

/**
 * The window from `options`, a whole number of seconds within the bounds of reverification.maxAgeSeconds; anything else
 * is a TypeError naming maxAgeSeconds, a fault in the app's code (such as milliseconds passed for seconds).
 */
export function readMaxAgeSeconds(options: unknown, caller: string): number {
  const value: unknown = options !== null && typeof options === "object" ? (options as { maxAgeSeconds?: unknown }).maxAgeSeconds : undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < MIN_SECONDS || value > MAX_SECONDS) {
    throw new TypeError(`${caller}: maxAgeSeconds must be a whole number of seconds from ${MIN_SECONDS} to ${MAX_SECONDS}`);
  }
  return value;
}

/**
 * { ok: true } when `holder` carries a verification no more than `maxAgeSeconds` old by this clock, in whole seconds; otherwise
 * { ok: false, error: "reverification_required", maxAgeSeconds }, for a holder that is signed out, never verified, or
 * verified longer ago. `holder` is getAuth's state (any state; only a signed-in one carries a verification) or
 * getEvoIdentity's identity. A maxAgeSeconds outside 60 to 3600 is a TypeError naming it. Reads Date.now once; writes
 * nothing.
 */
export function requireRecentVerification(holder: VerificationHolder | null | undefined, options: RecentVerificationOptions): RecentVerificationResult {
  const maxAgeSeconds = readMaxAgeSeconds(options, "requireRecentVerification");
  const verifiedAt: unknown = holder !== null && typeof holder === "object" ? holder.verifiedAt : undefined;
  // Compared in whole seconds, the resolution of vat, as the verifier compares iat, nbf and exp.
  if (typeof verifiedAt === "number" && Number.isFinite(verifiedAt) && Math.floor(Date.now() / 1000) - Math.floor(verifiedAt / 1000) <= maxAgeSeconds) {
    return RECENT;
  }
  return Object.freeze({ ok: false, error: "reverification_required", maxAgeSeconds });
}

const RECENT: RecentVerificationResult = Object.freeze({ ok: true });
