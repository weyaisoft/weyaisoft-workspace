// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0008 REQ-0009 REQ-0020 REQ-0034 REQ-0058 REQ-0066 REQ-0068 REQ-0081 ARC-0005 ARC-0008 ARC-0014 ARC-0022 IMP-0008 IMP-0010
// The flow family 'session' (ARC-0008): the refresh state machine and the session reads. exchangeRefresh and signOut
// classify their verified candidates with matchRefresh, once, and write only from the rows it hands back; the
// session_refresh bucket is counted only after classification and only for a current or grace match, so a tripped
// limit never hides a reuse. checkSession and listSessions apply sessionIsLive and write nothing. createSession is the
// helper sign-in calls inside its own transaction. Every time is tx.now(); expiresAt is set once, at creation, and
// purgeAt with it. Revocation goes through writeRevocation (flows/purge.ts), which sets revokedAt and brings purgeAt
// forward together. No path here clears revokedAt or revokes a session that is already revoked, nothing logs, and no
// error or event carries a nonce hash, a token or a candidate.

import type {
  CheckSessionOutcome,
  ExchangeRefreshOutcome,
  IssuedSession,
  ListSessionsOutcome,
  SessionSummary,
  SignOutOutcome,
} from "../operations.js";
import type { SessionDoc, UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import type { VerifiedCandidate } from "../verified-candidate.js";
import { matchRefresh, sessionIsLive } from "./match.js";
import { type ActiveOrganization, activeOrganizationOf, sessionOrganization } from "./active-organization.js";
import { ensureSessionSweep, purgeAfter, writeRevocation, writeSessionEvents } from "./purge.js";
import { hitRateLimit } from "./ratelimit.js";

/** The rate-limit bucket counted for each current or grace exchange of one session (ARC-0011). */
export const SESSION_REFRESH_BUCKET = "session_refresh";

/**
 * The limiter key of a session's refresh bucket, in the `<bucket>:<subject>` form of the rate-limit module's
 * bucketKey, which this storage file may not import.
 */
export function sessionRefreshKey(sessionId: string): string {
  return `${SESSION_REFRESH_BUCKET}:${sessionId}`;
}

/**
 * What sign-in passes to createSession. sessionId, userId and nonceHash are non-empty strings; userAgent is a string
 * and may be empty, since a request without a User-Agent header is ordinary input and the value is display text only.
 */
export interface NewSession {
  readonly sessionId: string;
  readonly userId: string;
  readonly userAgent: string;
  readonly nonceHash: string;
}

/**
 * createSession's result: the inserted row with the active organisation it starts with, or a refusal because a session
 * with that id already exists.
 */
export type CreateSessionResult =
  | { readonly outcome: "created"; readonly session: SessionDoc; readonly organization: ActiveOrganization | null }
  | { readonly outcome: "session_exists" };

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function requireNonEmptyString(value: unknown, caller: string, name: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`${caller}: ${name} must be a non-empty string`);
}

function requireCandidates(candidates: unknown, caller: string): asserts candidates is readonly VerifiedCandidate[] {
  if (!Array.isArray(candidates)) throw new TypeError(`${caller}: candidates must be a list of verified candidates`);
  for (const candidate of candidates as unknown[]) {
    const generation = (candidate as { generation?: unknown } | null)?.generation;
    const nonceHash = (candidate as { nonceHash?: unknown } | null)?.nonceHash;
    if (
      typeof generation !== "number" ||
      !Number.isSafeInteger(generation) ||
      generation < 0 ||
      typeof nonceHash !== "string" ||
      nonceHash.length === 0
    ) {
      throw new TypeError(`${caller}: candidates must be a list of verified candidates`);
    }
  }
}

/**
 * Inserts a new session for sign-in (ARC-0008), inside the caller's transaction: createdAt and lastActiveAt now,
 * lastVerifiedAt unset, expiresAt createdAt plus session.lifetimeSeconds (never changed afterwards), purgeAt expiresAt
 * plus authEvents.retentionSeconds, eventsUntil createdAt plus that retention (the expiresAt of the sign_in event that
 * sign-in records for this session in the same operation, and later than any other event's, since none names the
 * session before it exists), generation 0 and the first token's nonce hash as the only current one; then makes
 * sure a session sweep is pending (ensureSessionSweep). The session starts at the user's lastActiveOrganizationId while
 * the user is still a member of that organisation, and with no active organisation otherwise (ARC-0083). A session id
 * that already exists is refused with `session_exists` before the insert, so the caller never meets the unique index's
 * error. Records no event and counts
 * no bucket: those belong to sign-in. sessionId, userId and nonceHash must be non-empty strings and userAgent a string,
 * possibly empty; anything else is a TypeError naming the field. The user agent is stored as given, with no cut: the
 * 256-character cut is the route's on the way out, and any bound on what is stored belongs to sign-in.
 */
export async function createSession(tx: Transaction, input: NewSession): Promise<CreateSessionResult> {
  if (input === null || typeof input !== "object") throw new TypeError("createSession: the input must be an object");
  const { sessionId, userId, userAgent, nonceHash } = input;
  requireNonEmptyString(sessionId, "createSession", "sessionId");
  requireNonEmptyString(userId, "createSession", "userId");
  if (typeof userAgent !== "string") throw new TypeError("createSession: userAgent must be a string");
  requireNonEmptyString(nonceHash, "createSession", "nonceHash");

  const [existing] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (existing !== undefined) return { outcome: "session_exists" };
  const user = await tx.get("users", userId);
  const organization = user === null ? null : await activeOrganizationOf(tx, user.lastActiveOrganizationId, user);
  const now = tx.now();
  const expiresAt = now + tx.settings.sessionLifetimeSeconds * 1000;
  const id = await tx.insert("sessions", {
    sessionId,
    userId,
    createdAt: now,
    lastActiveAt: now,
    expiresAt,
    purgeAt: purgeAfter(tx, expiresAt),
    eventsUntil: purgeAfter(tx, now),
    userAgent,
    currentGeneration: 0,
    currentNonceHashes: [nonceHash],
    ...(organization === null ? {} : { activeOrganizationId: organization.id }),
  });
  await ensureSessionSweep(tx);
  const session = await tx.get("sessions", id);
  if (session === null) throw new Error("createSession: the inserted session cannot be read back");
  return { outcome: "created", session, organization };
}

/**
 * The claim inputs of ARC-0034 step 2 for a success on `generation`, with the session's active organisation read now
 * (sessionOrganization), so a removed member's next token carries none and a changed role or slug is carried, and the
 * session's lastVerifiedAt, so the token after a reverification carries it as vat (ARC-0121).
 */
async function issued(tx: Transaction, session: SessionDoc, user: UserDoc, generation: number): Promise<IssuedSession> {
  return {
    sessionId: session.sessionId,
    generation,
    userId: user._id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    expiresAt: session.expiresAt,
    createdAt: session.createdAt,
    organization: await sessionOrganization(tx, session, user),
    lastVerifiedAt: session.lastVerifiedAt ?? null,
  };
}

/**
 * Revokes a live session as `reason` through writeRevocation and records the revocation; for refresh_reuse also the
 * refresh_reuse event. The matcher hands over only live sessions for reuse or a match, so revokedAt is unset here and
 * is never overwritten.
 */
export async function revokeLiveSession(tx: Transaction, session: SessionDoc, reason: "refresh_reuse" | "sign_out"): Promise<void> {
  await writeRevocation(tx, session, reason, [{ type: reason }, { type: "session_revoked", reason }]);
}

/**
 * Exchanges a refresh token (ARC-0008): one serializable operation over the session named in uat, its verified
 * candidates and the nonce hash of the token to issue. In order: matchRefresh; not_live is session_ended and none is
 * invalid_refresh, each writing nothing; reuse revokes the session as refresh_reuse, records refresh_reuse and
 * session_revoked and returns `reuse` so the revocation commits; then, for a current or grace match only, one hit on
 * the session_refresh bucket, refused as rate_limited with nothing else written. Admitted, (a) current rotates:
 * previousNonceHash the matched hash, previousUsedAt now, currentNonceHashes [newNonceHash], generation plus one,
 * lastActiveAt now, and no event; (b) grace appends newNonceHash to currentNonceHashes, changes nothing else and
 * records refresh_grace_reuse. A newNonceHash the row already holds, as a current or the previous hash, is a fault in
 * the caller and throws before the bucket, writing nothing, so one token can never count as two.
 */
export async function exchangeRefresh(
  tx: Transaction,
  sessionId: string,
  candidates: readonly VerifiedCandidate[],
  newNonceHash: string,
): Promise<ExchangeRefreshOutcome> {
  requireNonEmptyString(newNonceHash, "exchangeRefresh", "newNonceHash");
  requireNonEmptyString(sessionId, "exchangeRefresh", "sessionId");
  requireCandidates(candidates, "exchangeRefresh");

  const match = await matchRefresh(tx, sessionId, candidates);
  if (match.outcome === "not_live") return { outcome: "session_ended" };
  if (match.outcome === "none") return { outcome: "invalid_refresh" };
  const { session, user } = match;
  if (match.outcome === "reuse") {
    await revokeLiveSession(tx, session, "refresh_reuse");
    return { outcome: "reuse" };
  }

  if (session.currentNonceHashes.includes(newNonceHash) || session.previousNonceHash === newNonceHash) {
    throw new TypeError("exchangeRefresh: newNonceHash must be the hash of a new nonce, not one the session already holds");
  }

  const { limit, windowSeconds } = tx.settings.sessionRefreshLimit;
  const bucket = await hitRateLimit(tx, sessionRefreshKey(session.sessionId), limit, windowSeconds);
  if (bucket.outcome === "rate_limited") return { outcome: "rate_limited", retryAfterSeconds: bucket.retryAfterSeconds };

  const now = tx.now();
  if (match.kind === "current") {
    const generation = session.currentGeneration + 1;
    await tx.patch("sessions", session._id, {
      previousNonceHash: match.candidate.nonceHash,
      previousUsedAt: now,
      currentNonceHashes: [newNonceHash],
      currentGeneration: generation,
      lastActiveAt: now,
    });
    return { outcome: "rotated", ...(await issued(tx, session, user, generation)) };
  }

  await writeSessionEvents(tx, session, [{ type: "refresh_grace_reuse" }], { currentNonceHashes: [...session.currentNonceHashes, newNonceHash] });
  return { outcome: "grace", ...(await issued(tx, session, user, session.currentGeneration)) };
}

/**
 * Signs out the session named in uat (ARC-0008, REQ-0007): matchRefresh; a current or grace match revokes it as
 * sign_out and records sign_out and session_revoked; reuse revokes it as refresh_reuse and records refresh_reuse and
 * session_revoked; anything else is `no_match` and writes nothing. Counts no bucket.
 */
export async function signOut(tx: Transaction, sessionId: string, candidates: readonly VerifiedCandidate[]): Promise<SignOutOutcome> {
  requireNonEmptyString(sessionId, "signOut", "sessionId");
  requireCandidates(candidates, "signOut");

  const match = await matchRefresh(tx, sessionId, candidates);
  if (match.outcome === "reuse") {
    await revokeLiveSession(tx, match.session, "refresh_reuse");
    return { outcome: "reuse" };
  }
  if (match.outcome === "match") {
    await revokeLiveSession(tx, match.session, "sign_out");
    return { outcome: "signed_out" };
  }
  return { outcome: "no_match" };
}

/** The caller's session and user when the session is live; null for a missing or non-live session alike. */
async function liveSession(tx: Transaction, sessionId: string): Promise<{ session: SessionDoc; user: UserDoc } | null> {
  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return null;
  const user = await tx.get("users", session.userId);
  if (!sessionIsLive(user, session, tx.now())) return null;
  return { session, user: user as UserDoc };
}

/**
 * Applies sessionIsLive to the session a verified Bearer token names (ARC-0022): `live` with the user id and the row,
 * or `not_live` for a missing session and a non-live one, the latter with the session's user id. The same reads either
 * way: the session, then its user when the row exists. Writes nothing.
 */
export async function checkSession(tx: Transaction, sessionId: string): Promise<CheckSessionOutcome> {
  requireNonEmptyString(sessionId, "checkSession", "sessionId");
  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return { outcome: "not_live" };
  const user = await tx.get("users", session.userId);
  if (!sessionIsLive(user, session, tx.now())) return { outcome: "not_live", userId: session.userId };
  return { outcome: "live", userId: session.userId, session };
}

/** A session as GET /sessions may show it (ARC-0022): no nonce hash, no revocation detail, no reverification time. */
function summary(session: SessionDoc): SessionSummary {
  return {
    sessionId: session.sessionId,
    createdAt: session.createdAt,
    lastActiveAt: session.lastActiveAt,
    expiresAt: session.expiresAt,
    userAgent: session.userAgent,
  };
}

/** The most session rows listSessions reads for one user. */
export const LIST_SESSIONS_READ_LIMIT = 1_000;
/** The most live sessions listSessions returns. */
export const LIST_SESSIONS_RESULT_LIMIT = 100;

/**
 * The caller's live sessions (ARC-0022), bounded in what it reads and returns. Finds the caller's session by its id and
 * applies sessionIsLive, answering `not_live` for a missing session and a non-live one alike before reading the list.
 * Then reads at most LIST_SESSIONS_READ_LIMIT of the user's rows through by_userId, newest first, keeps the ones
 * sessionIsLive admits with the same user row and returns at most the LIST_SESSIONS_RESULT_LIMIT newest of them, newest
 * first. The read cap is on rows, not on live sessions, so live sessions older than the rows read are not listed.
 * `truncated` means the list may be incomplete: true when the read returned LIST_SESSIONS_READ_LIMIT rows (more may
 * exist) or when more than LIST_SESSIONS_RESULT_LIMIT live sessions were found among them; false otherwise.
 * `currentSessionId` is the caller's own session whether or not it is among those listed. Writes nothing.
 */
export async function listSessions(tx: Transaction, sessionId: string): Promise<ListSessionsOutcome> {
  requireNonEmptyString(sessionId, "listSessions", "sessionId");
  const live = await liveSession(tx, sessionId);
  if (live === null) return { outcome: "not_live" };
  const now = tx.now();
  const rows = await tx.query("sessions", "by_userId", { eq: [live.user._id], order: "desc", limit: LIST_SESSIONS_READ_LIMIT });
  const liveRows = rows.filter((row) => sessionIsLive(live.user, row, now));
  const truncated = rows.length === LIST_SESSIONS_READ_LIMIT || liveRows.length > LIST_SESSIONS_RESULT_LIMIT;
  const sessions = liveRows.slice(0, LIST_SESSIONS_RESULT_LIMIT).map(summary);
  return { outcome: "found", currentSessionId: live.session.sessionId, sessions, truncated };
}
