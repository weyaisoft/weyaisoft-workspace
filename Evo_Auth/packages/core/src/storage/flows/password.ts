// SPDX-License-Identifier: MIT
// The flow family 'password' (ARC-0099 to ARC-0103; review 15 sections 2 and 5): the passwords table's operations and the
// display name. A flow never hashes: every password arrives as the finished string hashPassword made in the HTTP action
// or the server's handler, and a password a person typed never reaches storage.
//
// - readPassword reads the stored hash of an address's email account for the route to verify outside storage.
// - recordPasswordFailure is the one operation of every refused password sign-in, the same whatever the address (review
//   15 section 5, the first security review, point 1): it counts the failure in the sign-in buckets and, for a wrong
//   password, on the row whose stored value is still the one verified, turning the password off at the hundredth failure
//   in a row (password_disabled) until a reset by email, and starting the email that says so.
// - checkResetCode checks a reset code before the route runs the password rules or the hash (point 2 of that review).
// - passwordSignIn signs in with a right password through completeSignIn, so a session is made exactly as for any other
//   way in, sets the failure count back to 0 and stores the new hash a rehash gives.
// - completePasswordReset checks the reset code, signs in the browser that completed it, sets the password (clearing the
//   count and any disable), ends every other session of the user (credential_changed) and records password_reset, or
//   password_set when the account had no password.
// - changePassword sets or replaces the password of a signed-in user's email account, ends the user's other sessions
//   (credential_changed) and records password_set or password_changed. A password change sends no webhook.
// - completeAddEmail checks a verify_address code, in the session that started it, and adds the email account to the
//   signed-in user, or changes the address of the one they have, or answers that the address belongs to someone else,
//   only once the code has proved the mailbox (account_linked, provider email).
// - setDisplayName sets a user's own display name (REQ-0177): user.updated through the webhook slot, no auth event.
//
// Every time is tx.now(). Nothing logs, and no error or event carries a hash, an address or a name.

import type {
  ChangePasswordOutcome,
  CompleteAddEmailOutcome,
  CheckResetCodeOutcome,
  CompletePasswordResetOutcome,
  EmailCodeProof,
  PasswordFailureBucket,
  PasswordFailureTarget,
  PasswordSignInOutcome,
  PendingSlot,
  ReadPasswordOutcome,
  RecordPasswordFailureOutcome,
  ReplacedSession,
  SetDisplayNameOutcome,
} from "../operations.js";
import type { AccountDoc, SessionDoc, UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import { recordEvent } from "./audit.js";
import { EMAIL_CODE_ATTEMPTS, EMAIL_PROVIDER, emailProfile, provenChallenge, readProof, requirePasswordHash, startPasswordDisabledNotice } from "./email.js";
import { sessionIsLive } from "./match.js";
import { recentlyVerified, requireMaxAge } from "./passkey.js";
import { hitRateLimit } from "./ratelimit.js";
import { revokeForRemovedCredential } from "./revoke.js";
import { readReplaced, signInWithProfile } from "./signin.js";
import { userUpdatedSlot } from "./webhook-slot.js";

/** The consecutive failures that turn a password off until a reset by email (ARC-0101, NIST's ceiling). */
export const PASSWORD_FAILURE_LIMIT = 100;
/** The most of a user's accounts a flow reads to find its email account: one per provider, far above any real config. */
const USER_ACCOUNTS_LIMIT = 100;
/** The longest display name, in UTF-16 code units: the name claim's bound (MAX_NAME_UNITS). */
export const MAX_DISPLAY_NAME_UNITS = 128;

const REFUSED = Object.freeze({ outcome: "refused" } as const);
const NONE = Object.freeze({ outcome: "none" } as const);

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function fault(caller: string, name: string, rule: string): TypeError {
  return new TypeError(`${caller}: ${name} must be ${rule}`);
}

function requireString(value: unknown, caller: string, name: string, nonEmpty = true): string {
  if (typeof value !== "string" || (nonEmpty && value.length === 0)) throw fault(caller, name, nonEmpty ? "a non-empty string" : "a string");
  return value;
}

/** True for a user who may sign in: the row exists and is neither banned nor deleted. */
function usable(user: UserDoc | null): user is UserDoc {
  return user !== null && user.bannedAt === undefined && user.deletedAt === undefined;
}

/**
 * True for a display name a person may set (REQ-0177): 1 to 128 UTF-16 code units, no control character (U+0000 to
 * U+001F, U+007F to U+009F) and no unpaired surrogate. The route trims first and refuses, never removes, what fails.
 */
export function isDisplayName(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_DISPLAY_NAME_UNITS) return false;
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x20 || (unit >= 0x7f && unit <= 0x9f)) return false;
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

/** The email account of a user, or undefined: a user holds at most one (one account per provider, ARC-0048). */
async function emailAccountOf(tx: Transaction, userId: string): Promise<AccountDoc | undefined> {
  const held = await tx.query("accounts", "by_userId", { eq: [userId], limit: USER_ACCOUNTS_LIMIT });
  return held.find((account) => account.provider === EMAIL_PROVIDER);
}

/** Writes the account's password: a new row, or the existing one with the new hash, the count at 0 and no disable. */
async function storePassword(tx: Transaction, account: AccountDoc, hash: string): Promise<"set" | "changed"> {
  const [existing] = await tx.query("passwords", "by_accountId", { eq: [account._id], limit: 1 });
  const now = tx.now();
  if (existing === undefined) {
    await tx.insert("passwords", { userId: account.userId, accountId: account._id, hash, failedCount: 0, updatedAt: now });
    return "set";
  }
  await tx.patch("passwords", existing._id, { hash, failedCount: 0, disabledAt: undefined, updatedAt: now });
  return "changed";
}

/** The code proof of a reset or an added address, each member read once. */
function readCodeProof(proof: unknown, caller: string): EmailCodeProof {
  const given = readProof(proof, caller);
  if (given.kind !== "code") throw fault(caller, "proof.kind", "code");
  return given;
}

/** The live session with that id and its user, or null. */
async function liveSession(tx: Transaction, sessionId: string): Promise<{ readonly session: SessionDoc; readonly user: UserDoc } | null> {
  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return null;
  const user = await tx.get("users", session.userId);
  if (user === null || !sessionIsLive(user, session, tx.now())) return null;
  return { session, user };
}

/**
 * The password of the address's email account (ARC-0100), read only: `found` with the stored value and whether it is
 * off, for an email account with a password whose user is neither banned nor deleted; `none` otherwise.
 */
export async function readPassword(tx: Transaction, emailLower: string): Promise<ReadPasswordOutcome> {
  const address = requireString(emailLower, "readPassword", "emailLower");
  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, address], limit: 1 });
  if (account === undefined) return NONE;
  if (!usable(await tx.get("users", account.userId))) return NONE;
  const [password] = await tx.query("passwords", "by_accountId", { eq: [account._id], limit: 1 });
  if (password === undefined) return NONE;
  return { outcome: "found", accountId: account._id, hash: password.hash, disabled: password.disabledAt !== undefined };
}

/** The buckets, each member read once; a fault is a TypeError (hitRateLimit checks each bucket's members). */
function readBuckets(buckets: unknown, caller: string): readonly PasswordFailureBucket[] {
  if (!Array.isArray(buckets) || buckets.length === 0 || buckets.some((bucket) => bucket === null || typeof bucket !== "object")) {
    throw fault(caller, "buckets", "a non-empty list of { key, limit, windowSeconds }");
  }
  return buckets.map(({ key, limit, windowSeconds }: PasswordFailureBucket) => ({ key, limit, windowSeconds }));
}

/** The password a failure counts against, read once, or null. */
function readTarget(password: unknown, caller: string): PasswordFailureTarget | null {
  if (password === null) return null;
  if (typeof password !== "object") throw fault(caller, "password", "null or { accountId, verifiedHash }");
  const { accountId, verifiedHash } = password as Record<string, unknown>;
  return { accountId: requireString(accountId, caller, "password.accountId"), verifiedHash: requireString(verifiedHash, caller, "password.verifiedHash") };
}

/**
 * A refused password sign-in (ARC-0101; review 15 section 5, the first security review, point 1), as one operation and
 * the only one the route makes after its reads, whatever the address, so its timing tells nothing:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. One hit on each bucket, in order (hitRateLimit); a full bucket counts nothing and gives retryAfterSeconds.
 * 3. With `password` (a wrong password for an address that has one): the password of `password.accountId` whose stored
 *    value is still `password.verifiedHash` and which is not off gets failedCount plus one. At PASSWORD_FAILURE_LIMIT
 *    disabledAt is set, password_disabled is recorded and the password_disabled notice is started through the email job
 *    (the twelve readings, point 9). A password that is gone, changed since it was read or already off is left as it is.
 */
export async function recordPasswordFailure(
  tx: Transaction,
  buckets: readonly PasswordFailureBucket[],
  password: PasswordFailureTarget | null,
): Promise<RecordPasswordFailureOutcome> {
  const caller = "recordPasswordFailure";
  const given = readBuckets(buckets, caller);
  const target = readTarget(password, caller);
  let retryAfterSeconds: number | null = null;
  for (const bucket of given) {
    const hit = await hitRateLimit(tx, bucket.key, bucket.limit, bucket.windowSeconds);
    if (hit.outcome === "rate_limited" && retryAfterSeconds === null) retryAfterSeconds = hit.retryAfterSeconds;
  }
  if (target === null) return { outcome: "recorded", disabled: false, retryAfterSeconds };
  const [row] = await tx.query("passwords", "by_accountId", { eq: [target.accountId], limit: 1 });
  if (row === undefined || row.hash !== target.verifiedHash || row.disabledAt !== undefined) return { outcome: "recorded", disabled: false, retryAfterSeconds };
  const failedCount = row.failedCount + 1;
  const now = tx.now();
  const disabled = failedCount >= PASSWORD_FAILURE_LIMIT;
  // updatedAt stays: it is when a person last set the password, which a failure is not.
  await tx.patch("passwords", row._id, { failedCount, ...(disabled ? { disabledAt: now } : {}) });
  if (disabled) {
    await recordEvent(tx, { type: "password_disabled", userId: row.userId });
    const account = await tx.get("accounts", row.accountId);
    if (account !== null && account.provider === EMAIL_PROVIDER) await startPasswordDisabledNotice(tx, account.providerUserId, row.userId);
  }
  return { outcome: "recorded", disabled, retryAfterSeconds };
}

/**
 * The reset code against the reset challenge the email cookie names (review 15 section 5, the first security review,
 * point 2), as one operation, before the route runs the password rules or the hash: a missing, voided, expired or
 * foreign challenge is `refused`, and a wrong code counts and the fifth deletes the challenge (provenChallenge). A right
 * code is `valid`; with `spend` true it also uses up one of the challenge's EMAIL_CODE_ATTEMPTS, the fifth deleting it,
 * for a new password the rules refused.
 */
export async function checkResetCode(tx: Transaction, proof: EmailCodeProof, spend: boolean): Promise<CheckResetCodeOutcome> {
  const caller = "checkResetCode";
  const given = readCodeProof(proof, caller);
  if (typeof spend !== "boolean") throw fault(caller, "spend", "a boolean");
  const proven = await provenChallenge(tx, { ...given, purposes: ["reset_password"] }, tx.now());
  if (!("_id" in proven)) return REFUSED;
  if (spend) {
    const attempts = proven.attempts + 1;
    if (attempts >= EMAIL_CODE_ATTEMPTS) await tx.delete("emailChallenges", proven._id);
    else await tx.patch("emailChallenges", proven._id, { attempts });
  }
  return { outcome: "valid" };
}

/**
 * A right password (ARC-0100, ARC-0101), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. A session with `newSessionId` already exists: `session_exists`, nothing written.
 * 3. The password of `accountId`: gone, changed since it was read (its value is not `verifiedHash`) or off is `refused`.
 * 4. completeSignIn with the email account's profile, exactly as a code sign-in makes one: a session, or the pending
 *    challenge (`second_factor`) when a second step applies.
 * 5. On `signed_in` or `second_factor` the failure count goes back to 0, and `rehash`, when given, replaces the stored value; updatedAt,
 *    when a person last set the password, stays.
 */
export async function passwordSignIn(
  tx: Transaction,
  accountId: string,
  verifiedHash: string,
  rehash: string | null,
  accountSubject: string,
  userAgent: string,
  replaced: ReplacedSession | null,
  newSessionId: string,
  newNonceHash: string,
  pending?: PendingSlot | null,
): Promise<PasswordSignInOutcome> {
  const caller = "passwordSignIn";
  const id = requireString(accountId, caller, "accountId");
  const verified = requireString(verifiedHash, caller, "verifiedHash");
  const newHash = rehash === null ? null : requirePasswordHash(rehash, caller, "rehash");
  const subject = requireString(accountSubject, caller, "accountSubject");
  const agent = requireString(userAgent, caller, "userAgent", false);
  const toReplace = readReplaced(replaced, caller);
  const sessionId = requireString(newSessionId, caller, "newSessionId");
  const nonceHash = requireString(newNonceHash, caller, "newNonceHash");

  const [existingSession] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (existingSession !== undefined) return { outcome: "session_exists" };
  const [password] = await tx.query("passwords", "by_accountId", { eq: [id], limit: 1 });
  if (password === undefined || password.hash !== verified || password.disabledAt !== undefined) return REFUSED;
  const account = await tx.get("accounts", id);
  if (account === null || account.provider !== EMAIL_PROVIDER) return REFUSED;
  const user = await tx.get("users", account.userId);

  const outcome = await signInWithProfile(tx, emailProfile(account.providerUserId, user), subject, agent, toReplace, sessionId, nonceHash, pending, "password");
  // The password was right whether the session is made now or after the second step: the count goes back to 0 either way.
  if (outcome.outcome !== "signed_in" && outcome.outcome !== "second_factor") return outcome;
  if (password.failedCount !== 0 || newHash !== null) {
    await tx.patch("passwords", password._id, { failedCount: 0, ...(newHash === null ? {} : { hash: newHash }) });
  }
  return outcome;
}

/**
 * Completes a reset by email (ARC-0101, ARC-0103), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. A session with `newSessionId` already exists: `session_exists`, nothing written.
 * 3. The code against the reset challenge the email cookie names: a wrong code counts and the fifth voids it; a missing,
 *    used, expired or other challenge is `refused`.
 * 4. The email account by (email, address) and its user: none, or a banned or deleted user, is `refused`.
 * 5. completeSignIn signs in the browser that completed the reset, or, when a second step applies, makes the pending
 *    challenge instead (`second_factor`), so the browser is signed in only after the step; any other answer ends here
 *    with the challenge kept.
 * 6. The password becomes `hash`, with the failure count at 0 and any disable cleared; every other session of the user
 *    ends (reason credential_changed), the new one spared, and every one when no session was made; password_reset is recorded when a password was replaced, and
 *    password_set when the account had none (review 15 section 5, the twelve readings, point 4); the challenge is deleted.
 */
export async function completePasswordReset(
  tx: Transaction,
  proof: EmailCodeProof,
  hash: string,
  accountSubject: string,
  userAgent: string,
  replaced: ReplacedSession | null,
  newSessionId: string,
  newNonceHash: string,
  pending?: PendingSlot | null,
): Promise<CompletePasswordResetOutcome> {
  const caller = "completePasswordReset";
  const given = readCodeProof(proof, caller);
  const newHash = requirePasswordHash(hash, caller, "hash");
  const subject = requireString(accountSubject, caller, "accountSubject");
  const agent = requireString(userAgent, caller, "userAgent", false);
  const toReplace = readReplaced(replaced, caller);
  const sessionId = requireString(newSessionId, caller, "newSessionId");
  const nonceHash = requireString(newNonceHash, caller, "newNonceHash");

  const [existingSession] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (existingSession !== undefined) return { outcome: "session_exists" };
  const proven = await provenChallenge(tx, { ...given, purposes: ["reset_password"] }, tx.now());
  if (!("_id" in proven)) return REFUSED;
  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, proven.emailLower], limit: 1 });
  if (account === undefined) return REFUSED;
  const user = await tx.get("users", account.userId);
  if (!usable(user)) return REFUSED;

  const outcome = await signInWithProfile(tx, emailProfile(proven.emailLower, user), subject, agent, toReplace, sessionId, nonceHash, pending, "reset");
  if (outcome.outcome !== "signed_in" && outcome.outcome !== "second_factor") return outcome;
  const stored = await storePassword(tx, account, newHash);
  // With a second step pending no session was made, so every session of the user ends here (review 16 section 14 point 12),
  // and every pending sign-in of the user is cancelled but the one this reset has just made (section 17 point 1).
  const [issued] = outcome.outcome === "signed_in" ? await tx.query("sessions", "by_sessionId", { eq: [outcome.sessionId], limit: 1 }) : [];
  const made = outcome.outcome === "second_factor" ? outcome.pending.challengeId : undefined;
  await revokeForRemovedCredential(tx, user._id, issued ?? null, undefined, "credential_changed", made);
  await recordEvent(tx, { type: stored === "set" ? "password_set" : "password_reset", userId: user._id });
  await tx.delete("emailChallenges", proven._id);
  return outcome;
}

/**
 * Sets or changes the password of the signed-in user's email account (ARC-0103), as one operation, so of two changes
 * sent together on one reverification exactly one is made (review 15 section 5, "a reverification is used up when a
 * change starts"):
 * 1. Argument checks; a fault is a TypeError naming the argument. `maxAgeSeconds` is reverification.maxAgeSeconds.
 * 2. The session must be live: otherwise `not_live`.
 * 3. The session's lastVerifiedAt must be set and tx.now() minus it from 0 up to maxAgeSeconds; otherwise
 *    `reverification_required`, nothing written.
 * 4. The user's email account: none is `no_email_account`, since a password belongs to an email account.
 * 5. The password becomes `hash`, the count at 0 and any disable cleared; the session's lastVerifiedAt is cleared, so
 *    one reverification covers one change; every other session of the user ends (reason credential_changed) while
 *    `sessionId` stays; password_set (no password before) or password_changed is recorded. No webhook: the password is
 *    not in the payload.
 */
export async function changePassword(tx: Transaction, sessionId: string, hash: string, maxAgeSeconds: number): Promise<ChangePasswordOutcome> {
  const caller = "changePassword";
  const id = requireString(sessionId, caller, "sessionId");
  const newHash = requirePasswordHash(hash, caller, "hash");
  const maxAge = requireMaxAge(maxAgeSeconds, caller);
  const live = await liveSession(tx, id);
  if (live === null) return { outcome: "not_live" };
  if (!recentlyVerified(live.session.lastVerifiedAt, tx.now(), maxAge)) return { outcome: "reverification_required" };
  const account = await emailAccountOf(tx, live.user._id);
  if (account === undefined) return { outcome: "no_email_account" };
  const stored = await storePassword(tx, account, newHash);
  await tx.patch("sessions", live.session._id, { lastVerifiedAt: undefined });
  await revokeForRemovedCredential(tx, live.user._id, live.session, undefined, "credential_changed");
  await recordEvent(tx, { type: stored === "set" ? "password_set" : "password_changed", userId: live.user._id });
  return { outcome: stored };
}

/**
 * Adds a proven address to the signed-in user, or changes the address of their email account (ARC-0099; review 15
 * section 5, the twelve readings, points 1 and 8), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The session must be live: otherwise `refused`.
 * 3. The code against the verify_address challenge the email cookie names, which must have been started by this very
 *    session (so the reverification startAddEmail used up covers it): a wrong code counts and the fifth voids it; anything
 *    else is `refused`.
 * 4. The email account by (email, address): another user's is `taken`, said only now that the code proved the mailbox;
 *    the user's own is `added` with nothing more written. The challenge is deleted in each of these cases.
 * 5. The account row is inserted (login and email the address, emailVerified true); account_linked is recorded with
 *    provider email, and user.updated goes to the webhook slot. For a user with no email account (`added`), users.email
 *    follows it when it is the user's only account. For a user who has one (`changed`), its password moves to the new
 *    account, the old row is deleted (account_unlinked, provider email), users.email follows when it named the old
 *    address, and every other session of the user ends (reason credential_changed) while this one stays. The session's
 *    lastVerifiedAt is not touched: startAddEmail used the reverification up when the change started (review 15 section
 *    5, "a reverification is used up when a change starts"), and one the person has given since belongs to their next
 *    change.
 */
export async function completeAddEmail(tx: Transaction, proof: EmailCodeProof, sessionId: string): Promise<CompleteAddEmailOutcome> {
  const caller = "completeAddEmail";
  const given = readCodeProof(proof, caller);
  const id = requireString(sessionId, caller, "sessionId");
  const live = await liveSession(tx, id);
  if (live === null) return REFUSED;
  const user = live.user;
  const now = tx.now();
  // A challenge of another user or another session is refused before the code is compared, so it counts no try.
  const named = await tx.get("emailChallenges", given.challengeId);
  if (named === null || named.purpose !== "verify_address" || named.userId !== user._id || named.sessionId !== live.session.sessionId) return REFUSED;
  const proven = await provenChallenge(tx, { ...given, purposes: ["verify_address"] }, now);
  if (!("_id" in proven)) return REFUSED;
  const address = proven.emailLower;

  const [holder] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, address], limit: 1 });
  const held = await tx.query("accounts", "by_userId", { eq: [user._id], limit: USER_ACCOUNTS_LIMIT });
  const previous = held.find((account) => account.provider === EMAIL_PROVIDER);
  let outcome: CompleteAddEmailOutcome;
  if (holder !== undefined) outcome = holder.userId === user._id ? { outcome: "added" } : { outcome: "taken" };
  else {
    const accountId = await tx.insert("accounts", {
      userId: user._id,
      provider: EMAIL_PROVIDER,
      providerUserId: address,
      linkedAt: now,
      login: address,
      loginLower: address,
      email: address,
      emailLower: address,
      emailVerified: true,
    });
    await recordEvent(tx, { type: "account_linked", userId: user._id, provider: EMAIL_PROVIDER, providerUserId: address });
    if (previous === undefined) {
      if (held.length === 0 && user.email !== address) await tx.patch("users", user._id, { email: address, updatedAt: now });
      outcome = { outcome: "added" };
    } else {
      // A change of address: one email account per user, so the password moves and the old row goes.
      const [password] = await tx.query("passwords", "by_accountId", { eq: [previous._id], limit: 1 });
      if (password !== undefined) await tx.patch("passwords", password._id, { accountId });
      await tx.delete("accounts", previous._id);
      await recordEvent(tx, { type: "account_unlinked", userId: user._id, provider: EMAIL_PROVIDER, providerUserId: previous.providerUserId });
      if (user.email === previous.email) await tx.patch("users", user._id, { email: address, updatedAt: now });
      await revokeForRemovedCredential(tx, user._id, live.session, undefined, "credential_changed");
      outcome = { outcome: "changed" };
    }
    await userUpdatedSlot(tx, caller, user._id);
  }
  await tx.delete("emailChallenges", proven._id);
  return outcome;
}

/**
 * Sets the user's display name (REQ-0177), as one operation: a missing or deleted user is `not_found`; otherwise the
 * name and updatedAt are written, onUserUpdated runs and user.updated goes to the webhook slot. No auth event.
 * `displayName` must pass isDisplayName; the route trims it first.
 */
export async function setDisplayName(tx: Transaction, userId: string, displayName: string): Promise<SetDisplayNameOutcome> {
  const caller = "setDisplayName";
  const id = requireString(userId, caller, "userId");
  if (!isDisplayName(displayName)) throw fault(caller, "displayName", `text of 1 to ${MAX_DISPLAY_NAME_UNITS} UTF-16 code units with no control character or unpaired surrogate`);
  const user = await tx.get("users", id);
  if (user === null || user.deletedAt !== undefined) return { outcome: "not_found" };
  if (user.displayName !== displayName) {
    await tx.patch("users", user._id, { displayName, updatedAt: tx.now() });
    const updated = await tx.get("users", user._id);
    if (updated === null) throw new Error("setDisplayName: the user row cannot be read back");
    await tx.hooks.onUserUpdated?.({ user: updated });
  }
  await userUpdatedSlot(tx, caller, user._id);
  return { outcome: "updated" };
}
