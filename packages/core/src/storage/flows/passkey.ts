// SPDX-License-Identifier: MIT
// The flow family 'passkey' (ARC-0077, REQ-0128 to REQ-0132): the storage operations of passkeys. A verify route reads
// the stored key with getPasskeyByCredentialHash, checks the browser's response outside any transaction, then runs one
// operation here, which takes only the verified facts and reads every row it decides on again before it writes.
//
// - addPasskey stores a credential for the user of a live, recently reverified session and clears lastVerifiedAt, as
//   linkAccount does, so one reverification covers one passkey; a credential already stored, for anyone, is refused.
// - passkeySignIn finds the user by the credential hash only, never by email and never by the user handle alone; the
//   handle must equal the passkey's owner. A banned or deleted user is refused. The counter rule refuses a counter that
//   did not move forward. It starts the session exactly as completeSignIn does.
// - A user holds at most PASSKEYS_PER_USER passkeys; addPasskey answers too_many for one more.
// - renamePasskey and removePasskey act on one of the user's own rows; removal by the user needs a recent
//   reverification, by an admin it does not and records the admin as actor. Neither may remove the last way in.
// - reverifyWithPasskey lives in the reverify family, which stays the only writer of lastVerifiedAt.
//
// passkey_added and passkey_removed carry the user only. Adding and removing call the webhook slot, so a receiver gets
// user.updated, and never onUserUpdated, as for link and unlink (ARC-0013). Every time is tx.now(). Nothing logs, and no
// error quotes a value: no credential id, key, counter or user id.

import type {
  AddPasskeyOutcome,
  PasskeyAssertion,
  PasskeyEntry,
  PasskeyKey,
  PasskeyRegistration,
  PasskeyRemover,
  PasskeySignInOutcome,
  RemovePasskeyOutcome,
  RenamePasskeyOutcome,
  ReplacedSession,
} from "../operations.js";
import { isPasskeyName, type PasskeyDoc, type SessionDoc, type UserDoc } from "../records.js";
import type { Patch, Transaction } from "../transaction.js";
import { recordEvent } from "./audit.js";
import { sessionIsLive } from "./match.js";
import { writeSessionEvents } from "./purge.js";
import { createSession } from "./session.js";
import { revokeForRemovedCredential } from "./revoke.js";
import { endReplacedSession, readReplaced } from "./signin.js";
import { userUpdatedSlot } from "./webhook-slot.js";
import { leavesAWayIn } from "./ways-in.js";

/** The most of a user's passkeys listPasskeys reads, oldest first. */
export const PASSKEYS_LIMIT = 100;

/** The most passkeys one user may hold: addPasskey refuses another with too_many. */
export const PASSKEYS_PER_USER = 20;

/** The COSE algorithms a passkey may use (ARC-0073): ES256 and RS256. */
export const PASSKEY_ALGORITHMS: readonly number[] = Object.freeze([-7, -257]);

/** A credential id is at most 1,023 bytes (WebAuthn), 1,364 characters in base64url. */
const MAX_CREDENTIAL_ID_LENGTH = 1364;
/** A COSE key in base64url: an RSA key of 4,096 bits is under 750 characters. */
const MAX_PUBLIC_KEY_LENGTH = 2048;
const MAX_TRANSPORTS = 8;
const MAX_TRANSPORT_LENGTH = 32;
/** The largest signature counter: an unsigned 32-bit number. */
const MAX_SIGN_COUNT = 0xffff_ffff;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
/** The SHA-256 of the credential id in base64url: 43 characters. */
const CREDENTIAL_HASH = /^[A-Za-z0-9_-]{43}$/;
const TRANSPORT = /^[\x21-\x7e]+$/;

const REFUSED = Object.freeze({ outcome: "refused" } as const);
const NOT_FOUND = Object.freeze({ outcome: "not_found" } as const);

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function fault(caller: string, name: string, rule: string): TypeError {
  return new TypeError(`${caller}: ${name} must be ${rule}`);
}

function requireNonEmptyString(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw fault(caller, name, "a non-empty string");
  return value;
}

function requireHash(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || !CREDENTIAL_HASH.test(value)) throw fault(caller, name, "a SHA-256 hash in base64url (43 characters)");
  return value;
}

function requireBase64url(value: unknown, caller: string, name: string, max: number): string {
  if (typeof value !== "string" || value.length > max || !BASE64URL.test(value)) throw fault(caller, name, `base64url text of 1 to ${max} characters`);
  return value;
}

function requireSignCount(value: unknown, caller: string, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_SIGN_COUNT) {
    throw fault(caller, name, "a whole number from 0 to 4294967295");
  }
  return value;
}

function requireBoolean(value: unknown, caller: string, name: string): boolean {
  if (typeof value !== "boolean") throw fault(caller, name, "true or false");
  return value;
}

/** reverification.maxAgeSeconds as a flow takes it: a positive whole number of seconds; otherwise a TypeError. */
export function requireMaxAge(value: unknown, caller: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw fault(caller, "maxAgeSeconds", "a positive whole number of seconds");
  return value;
}

function requireName(value: unknown, caller: string, name: string): string {
  if (!isPasskeyName(value)) throw fault(caller, name, "1 to 64 characters with no control character");
  return value;
}

/** The transports, copied by index, each a short printable ASCII word; stored as given and never read to decide. */
function readTransports(value: unknown, caller: string): string[] {
  const rule = `a list of at most ${MAX_TRANSPORTS} words of 1 to ${MAX_TRANSPORT_LENGTH} printable ASCII characters`;
  if (!Array.isArray(value)) throw fault(caller, "registration.transports", rule);
  const length = value.length;
  if (length > MAX_TRANSPORTS) throw fault(caller, "registration.transports", rule);
  const copy: string[] = [];
  for (let i = 0; i < length; i += 1) {
    const item: unknown = value[i];
    if (typeof item !== "string" || item.length > MAX_TRANSPORT_LENGTH || !TRANSPORT.test(item)) throw fault(caller, "registration.transports", rule);
    copy.push(item);
  }
  return copy;
}

/** A verified registration, each member read once, so the value checked is the value stored. */
export function readRegistration(registration: unknown, caller = "addPasskey"): PasskeyRegistration {
  if (registration === null || typeof registration !== "object") throw fault(caller, "registration", "an object");
  const source = registration as Record<string, unknown>;
  const credentialId = source.credentialId;
  const credentialIdHash = source.credentialIdHash;
  const publicKey = source.publicKey;
  const algorithm = source.algorithm;
  const signCount = source.signCount;
  const transports = source.transports;
  const backupEligible = source.backupEligible;
  const backedUp = source.backedUp;
  const name = source.name;
  if (typeof algorithm !== "number" || !PASSKEY_ALGORITHMS.includes(algorithm)) throw fault(caller, "registration.algorithm", "-7 (ES256) or -257 (RS256)");
  return {
    credentialId: requireBase64url(credentialId, caller, "registration.credentialId", MAX_CREDENTIAL_ID_LENGTH),
    credentialIdHash: requireHash(credentialIdHash, caller, "registration.credentialIdHash"),
    publicKey: requireBase64url(publicKey, caller, "registration.publicKey", MAX_PUBLIC_KEY_LENGTH),
    algorithm,
    signCount: requireSignCount(signCount, caller, "registration.signCount"),
    transports: readTransports(transports, caller),
    backupEligible: requireBoolean(backupEligible, caller, "registration.backupEligible"),
    backedUp: requireBoolean(backedUp, caller, "registration.backedUp"),
    name: requireName(name, caller, "registration.name"),
  };
}

/** A verified assertion, each member read once. The user handle is the authenticator's, as text, or null for none. */
export function readAssertion(assertion: unknown, caller: string): PasskeyAssertion {
  if (assertion === null || typeof assertion !== "object") throw fault(caller, "assertion", "an object");
  const source = assertion as Record<string, unknown>;
  const credentialIdHash = source.credentialIdHash;
  const signCount = source.signCount;
  const backupEligible = source.backupEligible;
  const backedUp = source.backedUp;
  const userHandle = source.userHandle;
  if (userHandle !== null && (typeof userHandle !== "string" || userHandle.length === 0)) {
    throw fault(caller, "assertion.userHandle", "a non-empty string or null");
  }
  return {
    credentialIdHash: requireHash(credentialIdHash, caller, "assertion.credentialIdHash"),
    signCount: requireSignCount(signCount, caller, "assertion.signCount"),
    backupEligible: requireBoolean(backupEligible, caller, "assertion.backupEligible"),
    backedUp: requireBoolean(backedUp, caller, "assertion.backedUp"),
    userHandle,
  };
}

/**
 * The counter rule (ARC-0077, WebAuthn Level 3 section 7.2): once the stored counter is non-zero, a returned counter that
 * is not greater than it, 0 included, suggests a cloned authenticator and is refused. A stored 0 passes any returned
 * value: synced passkeys report 0 every time, and an authenticator that starts counting later starts the rule then.
 */
export function counterRegressed(stored: number, returned: number): boolean {
  return stored !== 0 && returned <= stored;
}

/**
 * What a passing assertion writes on its passkey: the highest counter seen, the backup flags it reported and
 * lastUsedAt. Under the counter rule a passing counter is never lower than the stored one, so this is the returned one.
 */
export function passkeyUse(passkey: PasskeyDoc, given: PasskeyAssertion, now: number): Patch<"passkeys"> {
  return {
    signCount: Math.max(passkey.signCount, given.signCount),
    backupEligible: given.backupEligible,
    backedUp: given.backedUp,
    lastUsedAt: now,
  };
}

/**
 * The user handle a user's passkeys carry (ARC-0127, review 17 section 12 point 4): the passkeyUserHandle that passkey
 * sign-up gave them, or, for everyone else, their id. A response's handle is compared with this as text.
 */
export function expectedHandle(user: UserDoc): string {
  return user.passkeyUserHandle ?? user._id;
}

/** True when a session's last reverification time is set and from 0 up to maxAgeSeconds before now. */
export function recentlyVerified(verifiedAt: number | undefined, now: number, maxAgeSeconds: number): boolean {
  return typeof verifiedAt === "number" && now - verifiedAt >= 0 && now - verifiedAt <= maxAgeSeconds * 1000;
}

/** A user's passkeys, oldest first, at most PASSKEYS_LIMIT; null for a missing or deleted user. */
export async function listPasskeys(tx: Transaction, userId: string): Promise<readonly PasskeyEntry[] | null> {
  requireNonEmptyString(userId, "listPasskeys", "userId");
  const user = await tx.get("users", userId);
  if (user === null || user.deletedAt !== undefined) return null;
  const rows = await tx.query("passkeys", "by_userId", { eq: [user._id], limit: PASSKEYS_LIMIT });
  return rows.map((row) => ({
    id: row._id,
    credentialId: row.credentialId,
    transports: [...row.transports],
    name: row.name,
    createdAt: row.createdAt,
    ...(row.lastUsedAt === undefined ? {} : { lastUsedAt: row.lastUsedAt }),
    backupEligible: row.backupEligible,
    backedUp: row.backedUp,
  }));
}

/**
 * The stored key of the passkey with that credential hash, for a verify route to check a response against before it
 * calls an operation: the public key and its algorithm, nothing else. Null when no passkey has the hash.
 */
export async function getPasskeyByCredentialHash(tx: Transaction, credentialIdHash: string): Promise<PasskeyKey | null> {
  const hash = requireHash(credentialIdHash, "getPasskeyByCredentialHash", "credentialIdHash");
  const [row] = await tx.query("passkeys", "by_credentialIdHash", { eq: [hash], limit: 1 });
  return row === undefined ? null : { publicKey: row.publicKey, algorithm: row.algorithm };
}

/**
 * The register route's change (ARC-0077, REQ-0128), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument. `maxAgeSeconds` is reverification.maxAgeSeconds.
 * 2. The session by its id and its user; a missing session, or one sessionIsLive refuses (revoked, expired, its user
 *    banned, deleted or revoked-all), is `refused`.
 * 3. The session's lastVerifiedAt must be set and tx.now() minus it from 0 up to maxAgeSeconds; otherwise `refused`.
 * 4. A passkey already stored with that credential hash, the user's own or anyone's, is `refused`. It is read before
 *    the insert in the same operation, so the unique index never has to refuse it.
 * 5. A user who already holds PASSKEYS_PER_USER passkeys gets `too_many`.
 * 6. The row is inserted for the session's user; passkey_added is recorded with the user; the session's lastVerifiedAt
 *    is cleared, so another passkey or link needs another reverification; the webhook slot gets user.updated.
 * No session is created, replaced, rotated or revoked; nothing is issued; no bucket is counted.
 */
export async function addPasskey(tx: Transaction, sessionId: string, registration: PasskeyRegistration, maxAgeSeconds: number): Promise<AddPasskeyOutcome> {
  requireNonEmptyString(sessionId, "addPasskey", "sessionId");
  const given = readRegistration(registration);
  const maxAge = requireMaxAge(maxAgeSeconds, "addPasskey");

  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return REFUSED;
  const user = await tx.get("users", session.userId);
  const now = tx.now();
  if (user === null || !sessionIsLive(user, session, now)) return REFUSED;
  if (!recentlyVerified(session.lastVerifiedAt, now, maxAge)) return REFUSED;

  const [existing] = await tx.query("passkeys", "by_credentialIdHash", { eq: [given.credentialIdHash], limit: 1 });
  if (existing !== undefined) return REFUSED;
  const held = await tx.query("passkeys", "by_userId", { eq: [user._id], limit: PASSKEYS_PER_USER });
  if (held.length >= PASSKEYS_PER_USER) return { outcome: "too_many" };

  const id = await tx.insert("passkeys", {
    userId: user._id,
    credentialId: given.credentialId,
    credentialIdHash: given.credentialIdHash,
    publicKey: given.publicKey,
    algorithm: given.algorithm,
    signCount: given.signCount,
    transports: given.transports,
    backupEligible: given.backupEligible,
    backedUp: given.backedUp,
    name: given.name,
    createdAt: now,
  });
  await recordEvent(tx, { type: "passkey_added", userId: user._id });
  await tx.patch("sessions", session._id, { lastVerifiedAt: undefined });
  await userUpdatedSlot(tx, "addPasskey", user._id);
  return { outcome: "added", id };
}

/**
 * The passkey sign-in route's change (ARC-0077, REQ-0129), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. A session with `newSessionId` already exists: `session_exists`, nothing written.
 * 3. The passkey is read by credentialIdHash only. None: `refused`.
 * 4. The passkey's user: missing, banned or deleted is `refused`. The user handle must be present and equal the
 *    owner's expected handle, passkeyUserHandle ?? _id (ARC-0127): the handle alone never picks the user. Otherwise
 *    `refused`.
 * 5. The counter rule: `counter_regressed`, nothing written.
 * 6. The passkey's counter, backup flags and lastUsedAt are written.
 * 7. Then as completeSignIn from its step 6: the session named in uat, when given, is ended by matchRefresh; the session
 *    is created with `newSessionId`, `userAgent` and `newNonceHash`, lastVerifiedAt unset; onSignIn runs with the user
 *    and the new session id; the sign_in event is written with ids only.
 * Returns the session id, generation 0 and the claim inputs from the stored user and session rows. No user row changes,
 * so neither onUserUpdated nor the webhook slot runs.
 */
export async function passkeySignIn(
  tx: Transaction,
  assertion: PasskeyAssertion,
  userAgent: string,
  replaced: ReplacedSession | null,
  newSessionId: string,
  newNonceHash: string,
): Promise<PasskeySignInOutcome> {
  const caller = "passkeySignIn";
  const given = readAssertion(assertion, caller);
  if (typeof userAgent !== "string") throw fault(caller, "userAgent", "a string");
  const toReplace = readReplaced(replaced, caller);
  const sessionId = requireNonEmptyString(newSessionId, caller, "newSessionId");
  const nonceHash = requireNonEmptyString(newNonceHash, caller, "newNonceHash");

  const [existingSession] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (existingSession !== undefined) return { outcome: "session_exists" };

  const [passkey] = await tx.query("passkeys", "by_credentialIdHash", { eq: [given.credentialIdHash], limit: 1 });
  if (passkey === undefined || given.userHandle === null) return REFUSED;
  const user = await tx.get("users", passkey.userId);
  if (user === null || user.bannedAt !== undefined || user.deletedAt !== undefined) return REFUSED;
  if (given.userHandle !== expectedHandle(user)) return REFUSED;
  if (counterRegressed(passkey.signCount, given.signCount)) return { outcome: "counter_regressed" };

  const now = tx.now();
  await tx.patch("passkeys", passkey._id, passkeyUse(passkey, given, now));
  await endReplacedSession(tx, toReplace);

  const created = await createSession(tx, { sessionId, userId: user._id, userAgent, nonceHash });
  // The id was free at the start of this operation, which runs alone, so this means the adapter is broken. Throwing
  // discards every write above rather than committing a sign-in without its session.
  if (created.outcome !== "created") throw new Error("passkeySignIn: the new session id was taken during the operation");
  const session = created.session;

  await tx.hooks.onSignIn?.({ user, sessionId: session.sessionId });
  await writeSessionEvents(tx, session, [{ type: "sign_in" }]);

  return {
    outcome: "signed_in",
    sessionId: session.sessionId,
    generation: 0,
    userId: user._id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    expiresAt: session.expiresAt,
    createdAt: session.createdAt,
    organization: created.organization,
  };
}

/** One of the user's own passkeys by its row id, or null: a missing row and another user's are the same answer. */
async function ownPasskey(tx: Transaction, userId: string, passkeyId: string): Promise<PasskeyDoc | null> {
  const row = await tx.get("passkeys", passkeyId);
  return row === null || row.userId !== userId ? null : row;
}

/**
 * Renames one of the user's passkeys (ARC-0077, REQ-0131), after the route checked the caller's session. `name` must be
 * 1 to 64 characters with no control character; anything else is a TypeError naming it. A missing or deleted user, a
 * missing passkey and another user's are `not_found`. The name is written when it differs; no event is recorded.
 */
export async function renamePasskey(tx: Transaction, userId: string, passkeyId: string, name: string): Promise<RenamePasskeyOutcome> {
  requireNonEmptyString(userId, "renamePasskey", "userId");
  requireNonEmptyString(passkeyId, "renamePasskey", "passkeyId");
  const newName = requireName(name, "renamePasskey", "name");

  const user = await tx.get("users", userId);
  if (user === null || user.deletedAt !== undefined) return NOT_FOUND;
  const row = await ownPasskey(tx, user._id, passkeyId);
  if (row === null) return NOT_FOUND;
  if (row.name !== newName) await tx.patch("passkeys", row._id, { name: newName });
  return { outcome: "renamed" };
}

/** The remover, its members read once: the user's own session with the reverification window, or an admin's call. */
function readRemover(remover: unknown): PasskeyRemover {
  const caller = "removePasskey";
  const rule = "{ sessionId, maxAgeSeconds } for the user's own removal or { userId, actorUserId } for an admin's";
  if (remover === null || typeof remover !== "object") throw fault(caller, "remover", rule);
  const keys = Object.keys(remover).sort().join(",");
  const source = remover as Record<string, unknown>;
  if (keys === "maxAgeSeconds,sessionId") {
    const sessionId = source.sessionId;
    const maxAgeSeconds = source.maxAgeSeconds;
    return { sessionId: requireNonEmptyString(sessionId, caller, "remover.sessionId"), maxAgeSeconds: requireMaxAge(maxAgeSeconds, caller) };
  }
  if (keys === "actorUserId,userId") {
    const userId = source.userId;
    const actorUserId = source.actorUserId;
    return { userId: requireNonEmptyString(userId, caller, "remover.userId"), actorUserId: requireNonEmptyString(actorUserId, caller, "remover.actorUserId") };
  }
  throw fault(caller, "remover", rule);
}

/**
 * Removes one passkey (ARC-0077, REQ-0131), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The user's own removal: the session by its id and its user; a missing session, one sessionIsLive refuses, or a
 *    lastVerifiedAt that is unset or older than maxAgeSeconds is `refused`. An admin's removal: a missing or deleted
 *    user is `not_found`; no reverification is asked.
 * 3. The passkey by its id: missing, or another user's, is `not_found`.
 * 4. The user's last way to sign in, no account and no other passkey, is `last_method`, for the user and for an admin
 *    alike.
 * 5. The row is deleted; passkey_removed is recorded with the user and, for an admin, the admin as actorUserId.
 * 6. The user's other sessions end (revokeForRemovedCredential, reason credential_removed): the user's own removal
 *    keeps the session it was made from; an admin's ends all of them, since none is the admin's, and records the admin
 *    as actorUserId. Then the webhook slot gets user.updated. The removal does not use up the reverification, as
 *    unlinking does not.
 */
export async function removePasskey(tx: Transaction, remover: PasskeyRemover, passkeyId: string): Promise<RemovePasskeyOutcome> {
  const by = readRemover(remover);
  requireNonEmptyString(passkeyId, "removePasskey", "passkeyId");

  let userId: string;
  let actorUserId: string | undefined;
  let spared: SessionDoc | null = null;
  if ("sessionId" in by) {
    const [session] = await tx.query("sessions", "by_sessionId", { eq: [by.sessionId], limit: 1 });
    if (session === undefined) return REFUSED;
    const user = await tx.get("users", session.userId);
    const now = tx.now();
    if (user === null || !sessionIsLive(user, session, now) || !recentlyVerified(session.lastVerifiedAt, now, by.maxAgeSeconds)) return REFUSED;
    userId = user._id;
    spared = session;
  } else {
    const user = await tx.get("users", by.userId);
    if (user === null || user.deletedAt !== undefined) return NOT_FOUND;
    userId = user._id;
    actorUserId = by.actorUserId;
  }

  const row = await ownPasskey(tx, userId, passkeyId);
  if (row === null) return NOT_FOUND;
  if (!(await leavesAWayIn(tx, userId, { table: "passkeys", id: row._id }))) return { outcome: "last_method" };

  await tx.delete("passkeys", row._id);
  await recordEvent(tx, { type: "passkey_removed", userId }, actorUserId);
  await revokeForRemovedCredential(tx, userId, spared, actorUserId);
  await userUpdatedSlot(tx, "removePasskey", userId);
  return { outcome: "removed" };
}
