// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 REQ-0023 REQ-0034 REQ-0058 REQ-0068 REQ-0076 ARC-0005 ARC-0008 ARC-0014 ARC-0036 IMP-0008 IMP-0037
// The flow family 'revoke' (ARC-0036): flag-first revocation and account deletion, and the batched cleanup after a
// deletion. Each revoking operation ends access with its first write, a flag that sessionIsLive (flows/match.ts)
// reads: revokeSession sets the session's revokedAt, revokeAllSessions the user's revokedAllAt and deleteUserStart the
// user's deletedAt. Nothing here walks a user's sessions to revoke them, so revoke-all costs one user-row write
// whatever the number of sessions. cleanupBatch only tidies up after deleteUserStart: it deletes nothing for a user
// whose row is not marked deleted, makes at most CLEANUP_BATCH_SIZE deletes per run, asks each query for no more rows
// than the deletes left in the run, and schedules its own next run while rows remain. Events carry ids and the reason
// only, and, when an admin route made the change, the admin's id as actorUserId (ARC-0045); cleanupBatch keeps those
// events, which belong to the actor, until the event sweep removes them. Nothing here logs, and no error quotes a value.

import type { CleanupBatchOutcome, DeleteUserStartOutcome, RevokeAllSessionsOutcome, RevokeSessionOutcome } from "../operations.js";
import { REVOKE_REASONS, type RevokeReason, type SessionDoc, type UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import { recordEvent } from "./audit.js";
import { sessionIsLive } from "./match.js";
import { deleteMembership } from "./organizations.js";
import { writeRevocation } from "./purge.js";
import { userUpdatedSlot } from "./webhook-slot.js";

/** The most rows one cleanupBatch run deletes (ARC-0036). */
export const CLEANUP_BATCH_SIZE = 1000;

const REASONS: ReadonlySet<string> = new Set(REVOKE_REASONS);

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function requireNonEmptyString(value: unknown, caller: string, name: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`${caller}: ${name} must be a non-empty string`);
}

/**
 * Cancels every pending sign-in of a user (review 16 section 17 point 1): deletes the user's signInChallenges rows, read
 * through by_userId, but `keep`, the challenge id a reset under a pending second step has just made. Every operation
 * that ends a user's sessions for a credential or access reason calls it in the same operation, since a pending sign-in
 * belongs to no session and could be an intruder's. A later step on a deleted challenge finds none: `expired`.
 */
export async function cancelPendingSignIns(tx: Transaction, userId: string, keep?: string): Promise<void> {
  const pending = await tx.query("signInChallenges", "by_userId", { eq: [userId] });
  for (const row of pending) if (row.challengeId !== keep) await tx.delete("signInChallenges", row._id);
}

/** The admin's id an admin route passes, or undefined; checked before any read like the other arguments. */
export function requireActor(value: unknown, caller: string): asserts value is string | undefined {
  if (value !== undefined) requireNonEmptyString(value, caller, "actorUserId");
}

/**
 * Revokes one live session as `reason` (ARC-0036). Reads the session through by_sessionId and then its user, for
 * sessionIsLive. No row is `not_found`. A session that is not live (already revoked, at or past expiresAt, its user
 * banned, deleted, missing or with revokedAllAt at or after the session's createdAt) is `already_ended` with the
 * session's user id, and nothing is written: no flag, no purgeAt change, no event, since nothing changes for anyone
 * holding it, and every event naming a session records a change to it while it was live. Liveness never comes back,
 * so `already_ended` stays true. Otherwise it sets revokedAt to now and revokeReason and brings purgeAt forward
 * (writeRevocation), and records session_revoked with the user id, the session id and the reason. Schedules nothing:
 * there are no refresh rows to remove. `sessionId` must be a non-empty string and `reason` one of REVOKE_REASONS;
 * anything else is a TypeError naming the argument, before any read. `actorUserId`, which only an admin route passes,
 * is written on the event as the admin who acted.
 */
export async function revokeSession(tx: Transaction, sessionId: string, reason: RevokeReason, actorUserId?: string): Promise<RevokeSessionOutcome> {
  requireNonEmptyString(sessionId, "revokeSession", "sessionId");
  if (typeof reason !== "string" || !REASONS.has(reason)) throw new TypeError("revokeSession: reason must be one of the revoke reasons");
  requireActor(actorUserId, "revokeSession");

  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return { outcome: "not_found" };
  const user = await tx.get("users", session.userId);
  if (!sessionIsLive(user, session, tx.now())) return { outcome: "already_ended", userId: session.userId };
  await writeRevocation(tx, session, reason, [{ type: "session_revoked", reason }], actorUserId);
  return { outcome: "revoked" };
}

/**
 * Ends every session of a user in one write (ARC-0036): sets users.revokedAllAt (and updatedAt) to now, which
 * sessionIsLive reads, so every session created at or before that instant is refused, and one created later is not
 * affected. Records one session_revoked event with the user id, no session id and reason revoke_all. It reads and
 * writes no session row and never lists the sessions, so the cost is the same for 3 sessions or 2,500. No user row,
 * or a user marked deleted, is `not_found` with nothing written and nothing recorded, as banUser answers: deletion has
 * already ended every session, and an event recorded now would outlive the cleanup that removes the user's events
 * (REQ-0023). A second call moves the flag forward and records again; a banned user's flag is still set. `userId` must
 * be a non-empty string; anything else is a TypeError naming it, before any read. `actorUserId`, which only an admin
 * route passes, is written on the event as the admin who acted.
 */
export async function revokeAllSessions(tx: Transaction, userId: string, actorUserId?: string): Promise<RevokeAllSessionsOutcome> {
  requireNonEmptyString(userId, "revokeAllSessions", "userId");
  requireActor(actorUserId, "revokeAllSessions");

  const user = await tx.get("users", userId);
  if (user === null || user.deletedAt !== undefined) return { outcome: "not_found" };
  const now = tx.now();
  await tx.patch("users", user._id, { revokedAllAt: now, updatedAt: now });
  await cancelPendingSignIns(tx, user._id);
  await recordEvent(tx, { type: "session_revoked", userId: user._id, reason: "revoke_all" }, actorUserId);
  await userUpdatedSlot(tx, "revokeAllSessions", user._id);
  return { outcome: "revoked" };
}

/**
 * Ends the user's other sessions when a way of signing in is removed (review 14 section 16.2), with the same one
 * user-row write as revokeAllSessions: sets users.revokedAllAt (and updatedAt) to now and, when a session is spared,
 * that session's sparedAt to the same instant, which sessionIsLive reads as still live. So every session but the spared
 * one ends, however many there are, and none is read. Records one session_revoked event with the user id, no session
 * id and reason credential_removed, with the admin as actorUserId when an admin acted. The removal calls it in its own
 * operation, after deleting the row, so there is no moment at which the credential is gone and the other sessions are
 * still live. It calls no webhook slot: the removal calls it once afterwards, so the user.updated it sends carries the
 * new revokedAllAt. A password reset or change calls it with reason credential_changed (review 15 section 5), sparing
 * the caller's session or the one the reset just issued, and calls no slot afterwards: a password change sends no
 * webhook. Every pending sign-in of the user is cancelled too (cancelPendingSignIns), but `keepChallengeId`, the challenge
 * a reset under a pending second step has just made (review 16 section 17 point 1).
 */
export async function revokeForRemovedCredential(
  tx: Transaction,
  userId: string,
  spared: SessionDoc | null,
  actorUserId?: string,
  reason: "credential_removed" | "credential_changed" = "credential_removed",
  keepChallengeId?: string,
): Promise<void> {
  const now = tx.now();
  await tx.patch("users", userId, { revokedAllAt: now, updatedAt: now });
  if (spared !== null) await tx.patch("sessions", spared._id, { sparedAt: now });
  await cancelPendingSignIns(tx, userId, keepChallengeId);
  await recordEvent(tx, { type: "session_revoked", userId, reason }, actorUserId);
}

/**
 * Starts deleting a user (ARC-0036, REQ-0023). No user row is `not_found`; a user already marked deleted is
 * `already_deleted`, with nothing written, nothing scheduled and the hook not called. Otherwise, in this order and in
 * this one operation: sets deletedAt (and updatedAt) to now, which ends every session at once through sessionIsLive, and
 * clears the username in the same write, freeing it;
 * records user_deleted, and session_revoked with no session id and reason delete; calls the onUserDeleted hook, when
 * set, with the user row as it now is; schedules the first cleanupBatch run at once. No row is deleted here. A hook
 * that throws discards the whole operation, the deleted flag, the events and the job included, because the adapter
 * applies an operation's writes all or none; the error reaches the caller and the user is left as before.
 * `userId` must be a non-empty string; anything else is a TypeError naming it, before any read. `actorUserId`, which
 * only an admin route passes, is written on both events as the admin who acted, so cleanupBatch keeps them.
 */
export async function deleteUserStart(tx: Transaction, userId: string, actorUserId?: string): Promise<DeleteUserStartOutcome> {
  requireNonEmptyString(userId, "deleteUserStart", "userId");
  requireActor(actorUserId, "deleteUserStart");

  const user = await tx.get("users", userId);
  if (user === null) return { outcome: "not_found" };
  if (user.deletedAt !== undefined) return { outcome: "already_deleted" };
  const now = tx.now();
  // The username is freed at the start, in the same write as deletedAt (review 18 section 12 point 10), so another
  // person can take it at once.
  await tx.patch("users", user._id, { deletedAt: now, updatedAt: now, ...(user.username === undefined ? {} : { username: undefined }) });
  await cancelPendingSignIns(tx, user._id);
  await recordEvent(tx, { type: "user_deleted", userId: user._id }, actorUserId);
  await recordEvent(tx, { type: "session_revoked", userId: user._id, reason: "delete" }, actorUserId);
  const onUserDeleted = tx.hooks.onUserDeleted;
  if (onUserDeleted !== undefined) {
    const deleted = await tx.get("users", user._id);
    if (deleted === null) throw new Error("deleteUserStart: the user row cannot be read back");
    await onUserDeleted({ user: deleted });
  }
  await tx.schedule(0, { operation: "cleanupBatch", userId: user._id });
  return { outcome: "started" };
}

/** True when the user row holds no profile value any more: the anonymising write has already been made. */
function isAnonymised(user: UserDoc): boolean {
  return (
    user.displayName === "" &&
    user.avatarUrl === null &&
    Object.keys(user.publicMetadata).length === 0 &&
    Object.keys(user.privateMetadata).length === 0 &&
    user.passkeyUserHandle === undefined &&
    user.username === undefined
  );
}

/**
 * One run of the cleanup after deleteUserStart (ARC-0036, REQ-0076, REQ-0023). First the safety rule: it reads the
 * user row and deletes nothing unless that row exists and has deletedAt set. A missing row is `done` with 0 deleted,
 * since there is nothing left to tidy; a row without deletedAt is a fault in the caller and throws a TypeError, with
 * nothing deleted or changed.
 *
 * Then at most CLEANUP_BATCH_SIZE deletes, in order: the user's sessions through sessions.by_userId, then accounts
 * through accounts.by_userId, each after its password through passwords.by_accountId (ARC-0102), then passkeys through passkeys.by_userId (ARC-0077), then the
 * second factor through secondFactors.by_userId_kind (ARC-0115), then memberships through
 * memberships.by_userId (ARC-0087), then the auth events that name the user and carry no actorUserId, through
 * authEvents.by_userId_actorUserId with userId equal and actorUserId absent. An event an admin wrote about the user
 * belongs to the admin: it stays until the event sweep removes it at its expiresAt, and since the query never returns
 * it, no run reads a kept row and the chain ends (ARC-0045). Each query asks for no more rows than the deletes left in
 * the run, so a run reads no more of those rows than it deletes. When the run has used all its
 * deletes it schedules the next run at once and returns `more`; it does not look further to see whether rows remain,
 * so the run after a run that ended exactly on the last row finds nothing and finishes. When every query came back
 * short of what it asked for, no row of the user is left: it anonymises the user row (displayName "", avatarUrl null,
 * both metadata objects empty, passkeyUserHandle cleared (ARC-0132), username cleared (review 18 section 12 point 10), updatedAt now; the id, createdAt and deletedAt stay) and returns `done`. A run that
 * finds the row already anonymised writes nothing, so running again after `done` changes nothing. `deleted` counts
 * the rows this run deleted; the anonymising write is not a delete. `userId` must be a non-empty string; anything
 * else is a TypeError naming it, before any read.
 */
export async function cleanupBatch(tx: Transaction, userId: string): Promise<CleanupBatchOutcome> {
  requireNonEmptyString(userId, "cleanupBatch", "userId");

  const user = await tx.get("users", userId);
  if (user === null) return { outcome: "done", deleted: 0 };
  if (user.deletedAt === undefined) throw new TypeError("cleanupBatch: userId must name a user marked deleted by deleteUserStart");

  let left = CLEANUP_BATCH_SIZE;
  const sessions = await tx.query("sessions", "by_userId", { eq: [user._id], limit: left });
  for (const row of sessions) await tx.delete("sessions", row._id);
  left -= sessions.length;
  if (left > 0) {
    // Each account goes with its password (ARC-0102), which counts as a delete of its own; an account whose password
    // fills the run is deleted by the next run.
    const accounts = await tx.query("accounts", "by_userId", { eq: [user._id], limit: left });
    for (const row of accounts) {
      if (left === 0) break;
      const [password] = await tx.query("passwords", "by_accountId", { eq: [row._id], limit: 1 });
      if (password !== undefined) {
        await tx.delete("passwords", password._id);
        left -= 1;
        if (left === 0) break;
      }
      await tx.delete("accounts", row._id);
      left -= 1;
    }
  }
  if (left > 0) {
    const passkeys = await tx.query("passkeys", "by_userId", { eq: [user._id], limit: left });
    for (const row of passkeys) await tx.delete("passkeys", row._id);
    left -= passkeys.length;
  }
  if (left > 0) {
    // The user's second factor (ARC-0115): the one authenticator row, with its pending replacement and backup codes.
    const factors = await tx.query("secondFactors", "by_userId_kind", { eq: [user._id], limit: left });
    for (const row of factors) await tx.delete("secondFactors", row._id);
    left -= factors.length;
  }
  if (left > 0) {
    // The user's memberships (ARC-0087). The last-manager rule does not stop a deletion: an organisation left with no
    // manager is repaired by an app admin. Each deletion takes the membership from its organisation's member count.
    const memberships = await tx.query("memberships", "by_userId", { eq: [user._id], limit: left });
    for (const row of memberships) await deleteMembership(tx, row);
    left -= memberships.length;
  }
  if (left > 0) {
    // An absent field is an index value of its own that sorts before every other, so eq undefined reads exactly the
    // rows with no actorUserId.
    const events = await tx.query("authEvents", "by_userId_actorUserId", { eq: [user._id, undefined], limit: left });
    for (const row of events) await tx.delete("authEvents", row._id);
    left -= events.length;
  }

  const deleted = CLEANUP_BATCH_SIZE - left;
  if (left === 0) {
    await tx.schedule(0, { operation: "cleanupBatch", userId: user._id });
    return { outcome: "more", deleted };
  }
  if (!isAnonymised(user)) {
    await tx.patch("users", user._id, {
      displayName: "",
      avatarUrl: null,
      publicMetadata: {},
      privateMetadata: {},
      passkeyUserHandle: undefined,
      username: undefined,
      updatedAt: tx.now(),
    });
  }
  return { outcome: "done", deleted };
}
