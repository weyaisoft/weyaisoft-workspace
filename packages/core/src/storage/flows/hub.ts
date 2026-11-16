// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0112 ARC-0052 IMP-0066
// The flow family 'hub' (ARC-0052, REQ-0112): the hub's one-time authorization codes. issueAuthCode reads the hub's own
// session with reverify start's rules (ARC-0037) and, for a live session, writes one code row; redeemAuthCode reads a
// row by the hash of its code and deletes it in the same operation, whatever the caller decides next, so a code is used
// once; sweepAuthCodes removes expired rows behind the cleanupJobs record `authcodes_sweep` (ARC-0036's pattern). A row
// holds only the SHA-256 of its code, made by the caller, since a flow never hashes. Every time is tx.now(). Nothing
// logs, and no error quotes a value.

import type { AuthCodeGrant, AuthCodeUser, IssueAuthCodeOutcome, RedeemAuthCodeOutcome, SweepOutcome } from "../operations.js";
import type { UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import type { VerifiedCandidate } from "../verified-candidate.js";
import { matchRefresh } from "./match.js";
import { lastSignInAt, requireCandidates } from "./reverify.js";
import { revokeLiveSession } from "./session.js";

/** How long a code lives, in milliseconds (ARC-0052). */
export const AUTH_CODE_LIFETIME_MS = 60_000;
/** The key of the singleton cleanupJobs record that holds the id of the pending code sweep job. */
export const AUTH_CODE_SWEEP_GUARD_KEY = "authcodes_sweep";
/** The most expired code rows one sweep run deletes. */
export const AUTH_CODE_SWEEP_BATCH_SIZE = 1000;
/** The wait before the next sweep run while code rows remain and the last batch was not full. */
export const AUTH_CODE_SWEEP_IDLE_DELAY_MS = 600_000;

/** A SHA-256 or an S256 code challenge: 32 bytes as 43 base64url characters, no padding. */
const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;
/** The longest client id and redirect_uri a row holds, the client rule's bound (ARC-0050). */
const MAX_BOUND_TEXT = 2_048;
/** The longest nonce, the authorize route's bound (review 12 section 9, choice 3). */
const MAX_NONCE = 255;

/** One refusal for every code that cannot be redeemed, so the answers cannot be told apart. */
const REFUSED: RedeemAuthCodeOutcome = Object.freeze({ outcome: "refused" });

function isPrintableAscii(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x20 || unit > 0x7e) return false;
  }
  return true;
}

// A wrong argument is a fault in the calling code, never request input that reached here unchecked, so it throws before
// anything is read and the operation is discarded. The message names the member and never quotes a value.
function readGrant(grant: unknown): AuthCodeGrant {
  if (grant === null || typeof grant !== "object") throw new TypeError("issueAuthCode: grant must be an object");
  // Each member is read once, so the value checked is the value written.
  const { codeHash, clientId, redirectUri, codeChallenge, nonce } = grant as Record<keyof AuthCodeGrant, unknown>;
  if (typeof codeHash !== "string" || !BASE64URL_43.test(codeHash)) {
    throw new TypeError("issueAuthCode: grant.codeHash must be a SHA-256 as 43 base64url characters");
  }
  if (typeof codeChallenge !== "string" || !BASE64URL_43.test(codeChallenge)) {
    throw new TypeError("issueAuthCode: grant.codeChallenge must be 43 base64url characters");
  }
  for (const [name, value] of [
    ["clientId", clientId],
    ["redirectUri", redirectUri],
  ] as const) {
    if (typeof value !== "string" || value.length === 0 || value.length > MAX_BOUND_TEXT) {
      throw new TypeError(`issueAuthCode: grant.${name} must be a non-empty string of at most ${MAX_BOUND_TEXT} characters`);
    }
  }
  if (typeof nonce !== "string" || nonce.length === 0 || nonce.length > MAX_NONCE || !isPrintableAscii(nonce)) {
    throw new TypeError(`issueAuthCode: grant.nonce must be 1 to ${MAX_NONCE} printable ASCII characters`);
  }
  return { codeHash, clientId: clientId as string, redirectUri: redirectUri as string, codeChallenge, nonce };
}

/**
 * The hub's authorize step (ARC-0052, ARC-0037): one serializable operation over the hub session named in uat and the
 * candidates the route verified. One matchRefresh call, as reverify start makes it: reuse, even beside a live token,
 * revokes the session as refresh_reuse, records refresh_reuse and session_revoked, writes no code and returns `reuse`
 * without throwing so the revocation commits; no session, a session that is not live (ended, expired, or its user
 * banned, deleted or revoked-all), no candidate or only newer generations is `refused` with nothing written. A current
 * or grace match inserts the code row bound to `grant`, with authTime the later of the session's createdAt and
 * lastVerifiedAt and expiresAt now plus 60 seconds, makes sure the code sweep is pending, and returns `issued`. Nothing
 * rotates, nothing else is written and no bucket is counted. A codeHash already stored is refused by the unique index.
 */
export async function issueAuthCode(
  tx: Transaction,
  sessionId: string,
  candidates: readonly VerifiedCandidate[],
  grant: AuthCodeGrant,
): Promise<IssueAuthCodeOutcome> {
  if (typeof sessionId !== "string" || sessionId.length === 0) throw new TypeError("issueAuthCode: sessionId must be a non-empty string");
  requireCandidates(candidates, "issueAuthCode");
  const bound = readGrant(grant);

  const match = await matchRefresh(tx, sessionId, candidates);
  if (match.outcome === "reuse") {
    await revokeLiveSession(tx, match.session, "refresh_reuse");
    return { outcome: "reuse" };
  }
  if (match.outcome !== "match") return { outcome: "refused" };

  const { session } = match;
  const authTime = lastSignInAt(session);
  const expiresAt = tx.now() + AUTH_CODE_LIFETIME_MS;
  await tx.insert("authCodes", { ...bound, userId: session.userId, authTime, expiresAt });
  await ensureAuthCodeSweep(tx);
  return { outcome: "issued", userId: session.userId, authTime, expiresAt };
}

/**
 * The user's claims for an id_token (ARC-0053), from the user row and the primary account, the earliest linked: the
 * account's login and, when they hold one, the user's username. A flow reads no config, so the hub's token route puts
 * the username in place of the login only while usernames.enabled is on (review 18 section 16, A4; ARC-0140).
 */
async function claimsOf(tx: Transaction, user: UserDoc): Promise<AuthCodeUser> {
  const [primary] = await tx.query("accounts", "by_userId", { eq: [user._id], limit: 1 });
  const login = primary?.login;
  return {
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    ...(login === undefined || login.length === 0 ? {} : { login }),
    ...(user.username === undefined || user.username.length === 0 ? {} : { username: user.username }),
    ...(user.email === undefined ? {} : { email: user.email, emailVerified: primary?.emailVerified === true }),
  };
}

/**
 * The hub's token step (ARC-0052): reads the row through authCodes.by_codeHash and deletes it in the same operation,
 * before anything is decided, so a code is used up by its first redemption attempt, even a refused one (review 12
 * section 9, choice 7). A missing row, a row whose expiresAt has come (60 seconds after issue: at most 60 seconds of
 * life), and a row whose user is missing, banned or marked deleted (choice 8) are each the one `refused`. Otherwise it
 * returns the bound fields, the user id, authTime and the user's claims; the caller compares client id, redirect_uri
 * and the PKCE verifier with them. Two redemptions of one code, in one adapter's serializable operations, give one
 * `redeemed`. A codeHash that is not a string is a fault of the calling code and throws.
 */
export async function redeemAuthCode(tx: Transaction, codeHash: string): Promise<RedeemAuthCodeOutcome> {
  if (typeof codeHash !== "string") throw new TypeError("redeemAuthCode: codeHash must be a string");
  if (!BASE64URL_43.test(codeHash)) return REFUSED;
  const [row] = await tx.query("authCodes", "by_codeHash", { eq: [codeHash], limit: 1 });
  if (row === undefined) return REFUSED;
  await tx.delete("authCodes", row._id);
  if (!(tx.now() < row.expiresAt)) return REFUSED;
  const user = await tx.get("users", row.userId);
  if (user === null || user.bannedAt !== undefined || user.deletedAt !== undefined) return REFUSED;
  return {
    outcome: "redeemed",
    clientId: row.clientId,
    redirectUri: row.redirectUri,
    codeChallenge: row.codeChallenge,
    nonce: row.nonce,
    userId: row.userId,
    authTime: row.authTime,
    user: await claimsOf(tx, user),
  };
}

/**
 * Makes sure one code sweep job is pending (ARC-0036's pattern). Reads the guard record: when it names a job that has
 * not run nothing is written; otherwise it schedules a sweep to run at once and records the job's id in the same
 * operation, so two triggers, in one operation or in two, leave one chain.
 */
export async function ensureAuthCodeSweep(tx: Transaction): Promise<void> {
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [AUTH_CODE_SWEEP_GUARD_KEY], limit: 1 });
  if (guard !== undefined && (await tx.jobPending(guard.jobId))) return;
  const jobId = await tx.schedule(0, { operation: "sweepAuthCodes" });
  if (guard === undefined) await tx.insert("cleanupJobs", { key: AUTH_CODE_SWEEP_GUARD_KEY, jobId });
  else await tx.patch("cleanupJobs", guard._id, { jobId });
}

/**
 * One run of the code sweep: deletes at most AUTH_CODE_SWEEP_BATCH_SIZE rows whose expiresAt is at or before now, found
 * through authCodes.by_expiresAt, then records its successor in the same operation. After a full batch it schedules the
 * next run at once and reports `more`; otherwise it schedules the next run after 600 s while any code row remains, and
 * clears the guard record when none remain.
 */
export async function sweepAuthCodes(tx: Transaction): Promise<SweepOutcome> {
  const now = tx.now();
  const expired = await tx.query("authCodes", "by_expiresAt", { lte: now, limit: AUTH_CODE_SWEEP_BATCH_SIZE });
  for (const row of expired) await tx.delete("authCodes", row._id);
  const full = expired.length === AUTH_CODE_SWEEP_BATCH_SIZE;
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [AUTH_CODE_SWEEP_GUARD_KEY], limit: 1 });

  let delayMs: number | null = null;
  if (full) delayMs = 0;
  else if ((await tx.query("authCodes", "by_expiresAt", { limit: 1 })).length > 0) delayMs = AUTH_CODE_SWEEP_IDLE_DELAY_MS;

  if (delayMs === null) {
    if (guard !== undefined) await tx.delete("cleanupJobs", guard._id);
  } else {
    const jobId = await tx.schedule(delayMs, { operation: "sweepAuthCodes" });
    if (guard === undefined) await tx.insert("cleanupJobs", { key: AUTH_CODE_SWEEP_GUARD_KEY, jobId });
    else await tx.patch("cleanupJobs", guard._id, { jobId });
  }
  return { outcome: "swept", deleted: expired.length, more: full };
}
