// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0065 REQ-0081 ARC-0009 ARC-0032 ARC-0035 ARC-0037 IMP-0036
// The route-side pieces of reverification (ARC-0037, REQ-0065). requireRecentVerification is the account-deletion
// check: it reads lastVerifiedAt from the session row it is given, never from a token claim, and answers with an
// outcome the route turns into 403 reverification_required. startReverification is what the start route runs for
// intent reverify: the handler part of the matcher (verifiedCandidates), no storage call without a valid candidate,
// then the reverifyStart operation, and on acceptance exactly what the route seals into the oauth cookie (intent and
// session id) and adds to the authorize URL (prompt). Nothing here logs, reads a clock or counts a bucket.

import { SETTINGS } from "../config/index.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { AuthError } from "../errors/index.js";
import type { AuthorizationUrlInput } from "../providers/index.js";
import type { SessionDoc, Storage } from "../storage/index.js";
import type { FlowIntent } from "./flow-cookie.js";

// The bounds of reverification.maxAgeSeconds, taken from the settings definition so they cannot drift from what the
// validator allows. A value outside them is a caller fault, such as milliseconds passed for seconds, which would
// otherwise widen the account-deletion window.
const MAX_AGE_SETTING = SETTINGS.find((setting) => setting.name === "reverification.maxAgeSeconds");
if (MAX_AGE_SETTING?.min === undefined || MAX_AGE_SETTING.max === undefined) {
  throw new Error("the setting reverification.maxAgeSeconds has no bounds in the settings definition");
}
const MAX_AGE_MIN_SECONDS: number = MAX_AGE_SETTING.min;
const MAX_AGE_MAX_SECONDS: number = MAX_AGE_SETTING.max;

/** requireRecentVerification's outcome: recent, or the reverification_required refusal (HTTP 403). */
export type RecentVerification = { readonly ok: true } | { readonly ok: false; readonly error: AuthError };

/**
 * True when the session's last reverification is recent at `now` (ARC-0037): lastVerifiedAt is set and `now` minus it
 * is from 0 up to and including `maxAgeSeconds` in milliseconds. Unset, older, or later than `now` (the clock stepped
 * back, the same reason the grace window refuses a negative elapsed time) is reverification_required. `session` is the
 * session row, as checkSession returns it; `now` is the current time in milliseconds since the epoch; `maxAgeSeconds`
 * is the validated reverification.maxAgeSeconds, a whole number within that setting's bounds (60 to 3600). A wrong
 * argument is a TypeError naming it, never quoting a value.
 */
export function requireRecentVerification(session: SessionDoc, now: number, maxAgeSeconds: number): RecentVerification {
  if (session === null || typeof session !== "object") throw new TypeError("requireRecentVerification: session must be the session row");
  if (typeof now !== "number" || !Number.isFinite(now) || now < 0 || now > Number.MAX_SAFE_INTEGER) {
    throw new TypeError("requireRecentVerification: now must be the current time in milliseconds since the epoch");
  }
  if (
    typeof maxAgeSeconds !== "number" ||
    !Number.isSafeInteger(maxAgeSeconds) ||
    maxAgeSeconds < MAX_AGE_MIN_SECONDS ||
    maxAgeSeconds > MAX_AGE_MAX_SECONDS
  ) {
    throw new TypeError(
      `requireRecentVerification: maxAgeSeconds must be a whole number of seconds from ${MAX_AGE_MIN_SECONDS} to ${MAX_AGE_MAX_SECONDS}`,
    );
  }
  const lastVerifiedAt: unknown = session.lastVerifiedAt;
  if (typeof lastVerifiedAt === "number" && Number.isFinite(lastVerifiedAt)) {
    const elapsed = now - lastVerifiedAt;
    if (elapsed >= 0 && elapsed <= maxAgeSeconds * 1000) return { ok: true };
  }
  return { ok: false, error: new AuthError("reverification_required") };
}

/** The slice of the cookie jar startReverification uses. */
export type ReverificationCookies = Pick<AuthCookieJar, "verifiedCandidates">;

/** The slice of the storage adapter startReverification uses. */
export type ReverificationStorage = Pick<Storage, "reverifyStart">;

/**
 * startReverification's outcome.
 * - `accepted`: reverifyStart accepted a current or grace token. The route seals `intent` and `sessionId` into the
 *   oauth cookie with sealFlow and passes `prompt` to the provider's authorizationUrl.
 * - `reuse`: a valid superseded token came back and reverifyStart revoked the session.
 * - `refused`: no valid candidate (no storage call was made), or reverifyStart refused.
 */
export type ReverificationStart =
  | {
      readonly outcome: "accepted";
      readonly intent: Extract<FlowIntent, "reverify">;
      readonly sessionId: string;
      readonly prompt: NonNullable<AuthorizationUrlInput["prompt"]>;
    }
  | { readonly outcome: "reuse" }
  | { readonly outcome: "refused" };

const REFUSED: ReverificationStart = Object.freeze({ outcome: "refused" });
const REUSE: ReverificationStart = Object.freeze({ outcome: "reuse" });

function requireArguments(header: unknown, macKey: unknown, jar: unknown, storage: unknown): void {
  if (header !== null && header !== undefined && typeof header !== "string") {
    throw new TypeError("startReverification: header must be the Cookie header, or null or undefined when there is none");
  }
  const algorithm = (macKey as { algorithm?: { name?: unknown } } | null | undefined)?.algorithm;
  if (algorithm?.name !== "HMAC") throw new TypeError("startReverification: macKey must be the refresh MAC key from deriveRefreshMacKey");
  if (typeof (jar as { verifiedCandidates?: unknown } | null | undefined)?.verifiedCandidates !== "function") {
    throw new TypeError("startReverification: jar must be the cookie jar from createCookies");
  }
  if (typeof (storage as { reverifyStart?: unknown } | null | undefined)?.reverifyStart !== "function") {
    throw new TypeError("startReverification: storage must be the storage adapter");
  }
}

/**
 * Reverify start (ARC-0037, REQ-0081): verifies the refresh values naming the session in uat with
 * `jar.verifiedCandidates(header, macKey)`; with no valid candidate it makes no storage call and returns `refused`.
 * Otherwise it calls `storage.reverifyStart` once with the session id and candidates verifiedCandidates returned, and
 * returns its outcome; on `accepted` it adds intent reverify, that session id and prompt select_account. The session
 * id handed back is never one read from uat alone.
 */
export async function startReverification(
  header: string | null | undefined,
  macKey: CryptoKey,
  jar: ReverificationCookies,
  storage: ReverificationStorage,
): Promise<ReverificationStart> {
  requireArguments(header, macKey, jar, storage);
  const { sessionId, candidates } = await jar.verifiedCandidates(header, macKey);
  if (sessionId === null || candidates.length === 0) return REFUSED;
  // An outcome the interface does not name, or none at all, is an adapter fault and is refused, never accepted.
  const result: { readonly outcome?: unknown } | null | undefined = await storage.reverifyStart(sessionId, candidates);
  if (result?.outcome === "accepted") return Object.freeze({ outcome: "accepted", intent: "reverify", sessionId, prompt: "select_account" });
  if (result?.outcome === "reuse") return REUSE;
  return REFUSED;
}
