// SPDX-License-Identifier: MIT
// The flow family 'email' (ARC-0095, ARC-0096, ARC-0099; review 15 sections 1, 2 and 5): one-time codes and links.
//
// - startEmailChallenge is the one write of each route that sends (the code route, and the password task's sign-up,
//   reset request and adding an address), and it reads no account by the address (review 15 section 5, the code route's
//   timing): it deletes every earlier challenge of the same address and purpose, so a new code voids the earlier ones and
//   at most one is live (review 15 section 5, the last ruling), inserts the challenge with the binding the email cookie
//   also holds and no hashes (a sign-up's row also holds the password's hash, a verify-address row the signed-in user),
//   schedules the email job with the row's id as its only argument, and starts the guarded sweep. Every address, known or
//   not, gets the same row, job and answer.
// - claimEmailChallenge is the email job's one operation (core's email/job.ts), so no request can void the row between
//   the decision and the write: it re-checks that the challenge is live and has no hashes, reads its address's account,
//   decides whether a message is sent (for a sign-in, an address with a usable email account, or, with sign-up on, one
//   with none; for a sign-up, a new address, while one with an account gets the existing_account_notice; for a reset, an
//   address with a usable email account; for adding an address, the signed-in user, whoever holds the address) and only
//   then writes the keyed hash of each thing the message carries, which the job made, since a flow never hashes. A
//   challenge nothing was sent for keeps no hashes, so every code and link meets the generic refusal and the sweep
//   removes it.
// - completeEmailSignIn checks a code against the challenge the email cookie names, or a link token against the
//   challenge whose linkHash it is and whose binding the cookie holds. A wrong code adds one to attempts in the same
//   operation and the fifth deletes the row, so a voided challenge refuses the right code too. A link opened without
//   the challenge's cookie answers other_browser and writes nothing. A right proof signs in through completeSignIn with
//   the email account, provider email and subject the normalised address, found by that pair only (REQ-0095), so a
//   session is made exactly as a provider sign-in makes one; the challenge is deleted in the same operation, so it works
//   once. With sign-up off an address with no account is refused, so no user or account is ever made for it. A sign_up
//   challenge (ARC-0099) makes the user, the email account, the password from the hash the row holds and the session in
//   that one operation, and records sign_up and password_set; nothing of it exists before.
// - sweepEmailChallenges removes expired rows behind the cleanupJobs record `email_challenges_sweep` (ARC-0036).
//
// Every time is tx.now(). Nothing logs, and no error quotes a value: no address, hash, binding or id.

import type {
  ClaimEmailChallengeOutcome,
  CompleteEmailSignInOutcome,
  EmailChallengeInput,
  EmailProof,
  PendingSlot,
  ReplacedSession,
  StartAddEmailOutcome,
  StartEmailChallengeOutcome,
  StartReverifyCodeOutcome,
  SweepOutcome,
} from "../operations.js";
import { EMAIL_CHALLENGE_PURPOSES, type EmailChallengeDoc, type EmailChallengePurpose, type UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import { recordEvent } from "./audit.js";
import { sessionIsLive } from "./match.js";
import { recentlyVerified, requireMaxAge } from "./passkey.js";
import { confirmsOnlyBySecondFactor } from "./second-factor.js";
import { readReplaced, signInWithProfile } from "./signin.js";
import { holderOf } from "./username.js";
import { isUsername } from "../username-rule.js";

/** The provider id of an email account (review 15 section 2): its subject is the normalised address. */
export const EMAIL_PROVIDER = "email";
/** How long a challenge lives, in milliseconds (review 15 section 1). */
export const EMAIL_CHALLENGE_LIFETIME_MS = 600_000;
/**
 * How long a notice row lives (review 16 section 16 point 3): a row that carries no code and no one-time link, the
 * password_disabled notice and the second-factor notices, waits 7 days for the email job, since a notice is not
 * time-sensitive and running a command while the server is stopped is a normal thing to do. The existing sweep removes
 * it after that. A row carrying a code or a link keeps EMAIL_CHALLENGE_LIFETIME_MS.
 */
export const EMAIL_NOTICE_LIFETIME_MS = 7 * 24 * 3_600_000;
/** The wrong codes a challenge takes: the fifth deletes it. */
export const EMAIL_CODE_ATTEMPTS = 5;
/** The key of the singleton cleanupJobs record that holds the id of the pending challenge sweep job. */
export const EMAIL_CHALLENGE_SWEEP_GUARD_KEY = "email_challenges_sweep";
/** The most expired challenge rows one sweep run deletes. */
export const EMAIL_CHALLENGE_SWEEP_BATCH_SIZE = 1000;
/** The wait before the next sweep run while challenge rows remain and the last batch was not full. */
export const EMAIL_CHALLENGE_SWEEP_IDLE_DELAY_MS = 600_000;
/** The longest address a challenge holds, the bound of an email address. */
const MAX_ADDRESS_LENGTH = 254;

/** A keyed hash: 32 bytes as 43 base64url characters. */
const HASH = /^[A-Za-z0-9_-]{43}$/;
/** A stored password hash of core's scheme, as hashPassword writes it (ARC-0100); a flow checks only its shape. */
const PASSWORD_HASH = /^\$evo-pbkdf2-sha256\$i=[1-9][0-9]{0,9}\$p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/;
/** A binding: 16 bytes as 22 base64url characters. */
const BINDING = /^[A-Za-z0-9_-]{22}$/;

const REFUSED = Object.freeze({ outcome: "refused" } as const);
const NONE = Object.freeze({ outcome: "none" } as const);
const OTHER_BROWSER = Object.freeze({ outcome: "other_browser" } as const);

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function fault(caller: string, name: string, rule: string): TypeError {
  return new TypeError(`${caller}: ${name} must be ${rule}`);
}

function requireHash(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || !HASH.test(value)) throw fault(caller, name, "a keyed hash in base64url (43 characters)");
  return value;
}

function requireBinding(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || !BINDING.test(value)) throw fault(caller, name, "a binding in base64url (22 characters)");
  return value;
}

function requireString(value: unknown, caller: string, name: string, nonEmpty: boolean): string {
  if (typeof value !== "string" || (nonEmpty && value.length === 0)) throw fault(caller, name, nonEmpty ? "a non-empty string" : "a string");
  return value;
}

function requireBoolean(value: unknown, caller: string, name: string): boolean {
  if (typeof value !== "boolean") throw fault(caller, name, "true or false");
  return value;
}

/** A stored password hash's shape (ARC-0100); the flow never derives, so it checks no more. */
export function requirePasswordHash(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || !PASSWORD_HASH.test(value)) throw fault(caller, name, "a password hash of core's scheme");
  return value;
}

/** The input, each member read once, so the value checked is the value stored. */
function readInput(input: unknown): EmailChallengeInput {
  const caller = "startEmailChallenge";
  if (input === null || typeof input !== "object") throw fault(caller, "input", "an object");
  const source = input as Record<string, unknown>;
  const { purpose, emailLower, binding } = source;
  if (typeof purpose !== "string" || !(EMAIL_CHALLENGE_PURPOSES as readonly string[]).includes(purpose)) {
    throw fault(caller, "input.purpose", EMAIL_CHALLENGE_PURPOSES.join(", "));
  }
  if (typeof emailLower !== "string" || emailLower.length === 0 || emailLower.length > MAX_ADDRESS_LENGTH) {
    throw fault(caller, "input.emailLower", `a normalised address of 1 to ${MAX_ADDRESS_LENGTH} characters`);
  }
  if (purpose !== "sign_in" && purpose !== "sign_up" && purpose !== "reset_password" && purpose !== "sign_up_passkey") {
    throw fault(
      caller,
      "input.purpose",
      "sign_in, sign_up, reset_password or sign_up_passkey (startAddEmail starts verify_address, recordPasswordFailure password_disabled, startReverifyCode reverify, and the second-factor operations their notices)",
    );
  }
  const checkedBinding = requireBinding(binding, caller, "input.binding");
  if (purpose === "sign_up") {
    const pendingPasswordHash = requirePasswordHash(source.pendingPasswordHash, caller, "input.pendingPasswordHash");
    const pendingUsername = source.pendingUsername;
    if (pendingUsername === undefined) return { purpose, emailLower, binding: checkedBinding, pendingPasswordHash };
    if (!isUsername(pendingUsername)) throw fault(caller, "input.pendingUsername", "a username in its stored form, by the username rule, or absent");
    return { purpose, emailLower, binding: checkedBinding, pendingPasswordHash, pendingUsername };
  }
  return { purpose: purpose as "sign_in" | "reset_password" | "sign_up_passkey", emailLower, binding: checkedBinding };
}

/** The row a started challenge has beyond its purpose, address and binding. */
type ChallengeExtras = { readonly pendingPasswordHash?: string; readonly pendingUsername?: string; readonly userId?: string; readonly sessionId?: string };

/** Steps 2 to 5 of startEmailChallenge, shared with startAddEmail. */
async function insertChallenge(
  tx: Transaction,
  purpose: EmailChallengePurpose,
  emailLower: string,
  binding: string,
  extras: ChallengeExtras,
  lifetimeMs: number = EMAIL_CHALLENGE_LIFETIME_MS,
): Promise<StartEmailChallengeOutcome> {
  // A new code voids the earlier ones (review 15 section 5): every earlier challenge of this address and purpose is
  // deleted in this operation, whichever browser asked, so at most one is live and the newest cookie names it.
  const earlier = await tx.query("emailChallenges", "by_emailLower", { eq: [emailLower] });
  for (const row of earlier) if (row.purpose === purpose) await tx.delete("emailChallenges", row._id);

  const expiresAt = tx.now() + lifetimeMs;
  const challengeId = await tx.insert("emailChallenges", { purpose, emailLower, attempts: 0, binding, ...extras, expiresAt });
  await tx.schedule(0, { operation: "sendEmailChallenge", challengeId });
  await ensureEmailChallengeSweep(tx);
  return { outcome: "started", challengeId, expiresAt };
}

/** The purposes a proof's route accepts, each a purpose's name, copied. */
function readPurposes(value: unknown, caller: string): readonly EmailChallengePurpose[] {
  if (!Array.isArray(value) || !value.every((purpose) => (EMAIL_CHALLENGE_PURPOSES as readonly unknown[]).includes(purpose))) {
    throw fault(caller, "proof.purposes", `a list of ${EMAIL_CHALLENGE_PURPOSES.join(", ")}`);
  }
  return Object.freeze([...(value as EmailChallengePurpose[])]);
}

/** The proof, each member read once. */
export function readProof(proof: unknown, caller = "completeEmailSignIn"): EmailProof {
  if (proof === null || typeof proof !== "object") throw fault(caller, "proof", "an object");
  const source = proof as Record<string, unknown>;
  const kind = source.kind;
  if (kind === "code") {
    const { challengeId, binding, codeHash } = source;
    return {
      kind,
      challengeId: requireString(challengeId, caller, "proof.challengeId", true),
      binding: requireBinding(binding, caller, "proof.binding"),
      codeHash: requireHash(codeHash, caller, "proof.codeHash"),
      purposes: readPurposes(source.purposes, caller),
    };
  }
  if (kind === "link") {
    const { linkHash, binding } = source;
    return {
      kind,
      linkHash: requireHash(linkHash, caller, "proof.linkHash"),
      binding: binding === null ? null : requireBinding(binding, caller, "proof.binding"),
      purposes: readPurposes(source.purposes, caller),
    };
  }
  throw fault(caller, "proof.kind", "code or link");
}

/** Compares two hashes of the same length without stopping at the first difference. */
function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/** The part of a normalised address before its last @: the name a new email user is shown by. */
function localPart(address: string): string {
  const at = address.lastIndexOf("@");
  return at > 0 ? address.slice(0, at) : address;
}

/**
 * The profile completeSignIn is given for the email account of `address`: login and email the address, emailVerified
 * true, and the user's own name and picture for an existing user, so a sign-in changes neither, or the address's local
 * part and no picture for a new one (REQ-0165).
 */
export function emailProfile(address: string, user: UserDoc | null) {
  return {
    provider: EMAIL_PROVIDER,
    providerUserId: address,
    login: address,
    displayName: user === null ? localPart(address) : user.displayName,
    avatarUrl: user === null ? null : user.avatarUrl,
    email: address,
    emailVerified: true,
  } as const;
}

/** True for a user who may sign in or get mail: the row exists and is neither banned nor deleted. */
function usable(user: UserDoc | null): user is UserDoc {
  return user !== null && user.bannedAt === undefined && user.deletedAt === undefined;
}

/**
 * Starts a challenge (ARC-0095), as one operation, the same for every address (review 15 section 5, the code route's
 * timing):
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. Every earlier challenge of the same address and purpose is deleted, used or not, whichever browser asked for it, so
 *    a replaced code or link meets the same refusal as any other dead one (review 15 section 5).
 * 3. The row is inserted with the binding, attempts 0, expiresAt now plus 10 minutes and no hashes; a sign_up row holds
 *    the password's hash.
 * 4. The email job is scheduled at once with the row's id as its only argument; it decides whether anything is sent.
 * 5. The challenge sweep is started.
 * No account is read: whether the address has one plays no part in what this operation does.
 */
export async function startEmailChallenge(tx: Transaction, input: EmailChallengeInput): Promise<StartEmailChallengeOutcome> {
  const given = readInput(input);
  if (given.purpose !== "sign_up") return insertChallenge(tx, given.purpose, given.emailLower, given.binding, {});
  const extras = { pendingPasswordHash: given.pendingPasswordHash, ...(given.pendingUsername === undefined ? {} : { pendingUsername: given.pendingUsername }) };
  return insertChallenge(tx, given.purpose, given.emailLower, given.binding, extras);
}

/**
 * Starts adding an address to the signed-in user, or changing the one they have (ARC-0099; review 15 section 5, the
 * twelve readings, points 1 and 8, and "a reverification is used up when a change starts"), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument. `maxAgeSeconds` is reverification.maxAgeSeconds.
 * 2. A session that is not live, or whose user is banned or deleted, is `user_not_found`: nothing written, no address read.
 * 3. The session's lastVerifiedAt must be set and tx.now() minus it from 0 up to maxAgeSeconds; otherwise
 *    `reverification_required`, nothing written.
 * 4. The reverification is used up (lastVerifiedAt cleared), so a second add needs a fresh one, and every earlier
 *    verify_address challenge of the user is deleted, whatever its address or session: at most one address change is
 *    pending at a time.
 * 5. The verify_address challenge holding the user and the session is started as startEmailChallenge starts one, whoever
 *    holds the address, so the answer says nothing about it; only that session can complete it.
 */
export async function startAddEmail(tx: Transaction, sessionId: string, emailLower: string, binding: string, maxAgeSeconds: number): Promise<StartAddEmailOutcome> {
  const caller = "startAddEmail";
  const id = requireString(sessionId, caller, "sessionId", true);
  if (typeof emailLower !== "string" || emailLower.length === 0 || emailLower.length > MAX_ADDRESS_LENGTH) {
    throw fault(caller, "emailLower", `a normalised address of 1 to ${MAX_ADDRESS_LENGTH} characters`);
  }
  const checkedBinding = requireBinding(binding, caller, "binding");
  const maxAge = requireMaxAge(maxAgeSeconds, caller);
  const [session] = await tx.query("sessions", "by_sessionId", { eq: [id], limit: 1 });
  const user = session === undefined ? null : await tx.get("users", session.userId);
  const now = tx.now();
  if (session === undefined || !usable(user) || !sessionIsLive(user, session, now)) return { outcome: "user_not_found" };
  if (!recentlyVerified(session.lastVerifiedAt, now, maxAge)) return { outcome: "reverification_required" };
  await tx.patch("sessions", session._id, { lastVerifiedAt: undefined });
  const pending = await tx.query("emailChallenges", "by_userId", { eq: [user._id] });
  for (const row of pending) if (row.purpose === "verify_address") await tx.delete("emailChallenges", row._id);
  return insertChallenge(tx, "verify_address", emailLower, checkedBinding, { userId: user._id, sessionId: id });
}

/**
 * Starts a code that confirms the identity of a signed-in user (review 15 section 5, the five points found while the
 * screens of gap 1 were drawn, point 1), as one operation, after the route read the user's address: a session that is not
 * live, or whose user is banned or deleted, is `not_live`; a user whose email account is not `emailLower` (none, or the
 * address changed since the route read it) is `no_email_account`; both write nothing. Otherwise the reverify challenge,
 * holding the user and the session, is started as startEmailChallenge starts one, and only that session can complete it
 * (reverifyWithCode).
 */
export async function startReverifyCode(tx: Transaction, sessionId: string, emailLower: string, binding: string): Promise<StartReverifyCodeOutcome> {
  const caller = "startReverifyCode";
  const id = requireString(sessionId, caller, "sessionId", true);
  if (typeof emailLower !== "string" || emailLower.length === 0 || emailLower.length > MAX_ADDRESS_LENGTH) {
    throw fault(caller, "emailLower", `a normalised address of 1 to ${MAX_ADDRESS_LENGTH} characters`);
  }
  const checkedBinding = requireBinding(binding, caller, "binding");
  const [session] = await tx.query("sessions", "by_sessionId", { eq: [id], limit: 1 });
  const user = session === undefined ? null : await tx.get("users", session.userId);
  if (session === undefined || !usable(user) || !sessionIsLive(user, session, tx.now())) return { outcome: "not_live" };
  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, emailLower], limit: 1 });
  if (account === undefined || account.userId !== user._id) return { outcome: "no_email_account" };
  // While secondFactor.enabled is on, an emailed code does not confirm a user with a second factor (ARC-0120): no code is
  // sent, and the answer is the one for a user this way is not open to.
  if (await confirmsOnlyBySecondFactor(tx, user._id, caller)) return { outcome: "no_email_account" };
  return insertChallenge(tx, "reverify", emailLower, checkedBinding, { userId: user._id, sessionId: id });
}

/**
 * Starts the password_disabled notice (review 15 section 5, the twelve readings, point 9), inside the operation that
 * turned the password off: a challenge row of that purpose for the account's address, scheduled through the email job as
 * every other message is. It carries no code and no link: no browser holds it, so its binding is empty and no proof
 * matches it, and the job's claim deletes it as it sends the notice.
 */
export async function startPasswordDisabledNotice(tx: Transaction, emailLower: string, userId: string): Promise<void> {
  await insertChallenge(tx, "password_disabled", emailLower, "", { userId }, EMAIL_NOTICE_LIFETIME_MS);
}

/**
 * The email job's one operation (review 15 section 5, the code route's timing), so a request that voids the challenge
 * cannot land between the decision and the write:
 * 1. Argument checks; a fault is a TypeError naming the argument. One of `codeHash`, `linkHash` and `requiredCodeHash`
 *    must be given.
 * 2. The challenge: missing (voided by a newer one, used or swept), expired or already given its hashes is `none`,
 *    and nothing is written, so a second run of the job sends nothing.
 * 3. The decision, by purpose, from the email account by (email, emailLower) only and its user:
 *    - sign_in: send for a user who is neither banned nor deleted, and, when `signUp` is true, for an address with no
 *      account; the message carries `codeHash`'s code and `linkHash`'s link.
 *    - sign_up: for an address with no account, send while `signUp` is true, with `requiredCodeHash`'s code and
 *      `linkHash`'s link; for an address whose user may sign in, `notice`, and the row is deleted in the same operation,
 *      so a second run sends nothing and no code completes it.
 *    - sign_up_passkey (ARC-0129): as sign_up, except that for an address whose user may sign in the notice keeps the row,
 *      with no hashes and noticedAt set, so every code then counts as wrong exactly as for an address with no account
 *      (review 17 section 12 point 1); a banned or deleted owner gets nothing and the row stays as it is. A row with
 *      verifiedAt or noticedAt set is `none` (point 11), so a rerun never sends a second message.
 *    - reset_password: send `requiredCodeHash`'s code for an address whose user may sign in.
 *    - verify_address: send `requiredCodeHash`'s code while the row's user may still sign in, whoever holds the
 *      address: that is said only after the code proves the mailbox.
 *    - reverify: send `requiredCodeHash`'s code while the address is still the email account of the row's user and that
 *      user may sign in.
 *    - password_disabled: `notice` of that type while the address's email account and its usable user remain, and the
 *      row is deleted in the same operation.
 *    Anything else is `none`, with nothing written; so is a password purpose while `requiredCodeHash` is null.
 * 4. On send, the hash of each thing the message carries is written, and only that one (review 15 section 5, records
 *    pass 29): a row left without a code hash takes no code, and one without a link hash no link. The unique index on
 *    linkHash refuses a repeated token, which 32 random bytes never give.
 */
export async function claimEmailChallenge(
  tx: Transaction,
  challengeId: string,
  signUp: boolean,
  codeHash: string | null,
  linkHash: string | null,
  requiredCodeHash: string | null = null,
): Promise<ClaimEmailChallengeOutcome> {
  const caller = "claimEmailChallenge";
  const id = requireString(challengeId, caller, "challengeId", true);
  const allowSignUp = requireBoolean(signUp, caller, "signUp");
  const code = codeHash === null ? null : requireHash(codeHash, caller, "codeHash");
  const link = linkHash === null ? null : requireHash(linkHash, caller, "linkHash");
  const required = requiredCodeHash === null || requiredCodeHash === undefined ? null : requireHash(requiredCodeHash, caller, "requiredCodeHash");
  if (code === null && link === null && required === null) {
    throw fault(caller, "codeHash, linkHash or requiredCodeHash", "given: a message carries a code, a link or both");
  }

  const row = await tx.get("emailChallenges", id);
  if (row === null || tx.now() >= row.expiresAt || row.codeHash !== undefined || row.linkHash !== undefined) return NONE;
  if (row.verifiedAt !== undefined || row.noticedAt !== undefined) return NONE;
  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, row.emailLower], limit: 1 });
  const owner = account === undefined ? null : await tx.get("users", account.userId);

  // What the message carries, or null when nothing is sent.
  let carries: { readonly code: string | null; readonly link: string | null } | null = null;
  switch (row.purpose) {
    case "sign_in":
      if (account === undefined ? allowSignUp : usable(owner)) carries = { code, link };
      break;
    case "sign_up":
      if (account !== undefined) {
        if (!usable(owner)) return NONE;
        await tx.delete("emailChallenges", row._id);
        return { outcome: "notice", type: "existing_account_notice", emailLower: row.emailLower };
      }
      if (allowSignUp && required !== null) carries = { code: required, link };
      break;
    case "sign_up_passkey":
      if (account !== undefined) {
        if (!usable(owner)) return NONE;
        await tx.patch("emailChallenges", row._id, { noticedAt: tx.now() });
        return { outcome: "notice", type: "existing_account_notice", emailLower: row.emailLower };
      }
      if (allowSignUp && required !== null) carries = { code: required, link };
      break;
    case "reset_password":
      if (account !== undefined && usable(owner) && required !== null) carries = { code: required, link: null };
      break;
    case "verify_address":
      if (row.userId !== undefined && usable(await tx.get("users", row.userId)) && required !== null) carries = { code: required, link: null };
      break;
    case "reverify":
      // Only to the address of the row's user's own email account, while that user may sign in.
      if (account !== undefined && account.userId === row.userId && usable(owner) && required !== null) carries = { code: required, link: null };
      break;
    case "password_disabled":
      if (account === undefined || !usable(owner)) return NONE;
      await tx.delete("emailChallenges", row._id);
      return { outcome: "notice", type: "password_disabled", emailLower: row.emailLower };
    case "second_factor_enabled":
    case "second_factor_removed":
    case "second_factor_removed_by_admin":
    case "backup_code_used":
    case "authenticator_replaced":
    case "backup_codes_regenerated": {
      // A second-factor notice (ARC-0119): only to the address that is still the email account of the row's user, while
      // that user may sign in. The row is deleted as the notice is claimed, so a second run sends nothing. The factor
      // itself is not read: a used code's notice goes out even if the factor has gone since (review 16 section 15 point 5).
      if (account === undefined || account.userId !== row.userId || !usable(owner)) return NONE;
      await tx.delete("emailChallenges", row._id);
      return secondFactorNotice(row);
    }
  }
  if (carries === null || (carries.code === null && carries.link === null)) return NONE;
  await tx.patch("emailChallenges", row._id, {
    ...(carries.code === null ? {} : { codeHash: carries.code }),
    ...(carries.link === null ? {} : { linkHash: carries.link }),
  });
  return { outcome: "send", purpose: row.purpose, emailLower: row.emailLower, expiresAt: row.expiresAt };
}

/** The claim's answer for a second-factor notice row: the message type, its wording, and the count a used code fixed. */
function secondFactorNotice(row: EmailChallengeDoc): ClaimEmailChallengeOutcome {
  const emailLower = row.emailLower;
  switch (row.purpose) {
    case "second_factor_enabled":
      return { outcome: "notice", type: "second_factor_enabled", emailLower };
    case "second_factor_removed":
      return { outcome: "notice", type: "second_factor_removed", emailLower, wording: "self" };
    case "second_factor_removed_by_admin":
      return { outcome: "notice", type: "second_factor_removed", emailLower, wording: "admin" };
    case "authenticator_replaced":
      return { outcome: "notice", type: "second_factor_changed", emailLower, wording: "authenticator" };
    case "backup_codes_regenerated":
      return { outcome: "notice", type: "second_factor_changed", emailLower, wording: "backup_codes" };
    case "backup_code_used":
      return { outcome: "notice", type: "backup_code_used", emailLower, codesLeft: typeof row.codesLeft === "number" ? row.codesLeft : 0 };
    default:
      return NONE;
  }
}

/**
 * The challenge a proof names, or the answer that ends the operation: refused for a missing or expired challenge, a
 * code checked against another binding, or a wrong code (which counts, and the fifth deletes the row); other_browser
 * for a link whose challenge the browser holds no cookie of. A challenge without hashes, one nothing was sent for, takes
 * every code as a wrong one, counted the same way, and no link finds it; nor does a code find one sent with a link only,
 * or a link one sent with a code only. A challenge whose purpose is not among the proof's purposes, one whose message
 * did not carry what this route takes, is refused before anything is compared or counted (review 15 section 5, records
 * pass 29); the missing hash already refuses it, and this is the second line.
 */
export async function provenChallenge(
  tx: Transaction,
  proof: EmailProof,
  now: number,
): Promise<EmailChallengeDoc | { readonly outcome: "refused" } | { readonly outcome: "other_browser" }> {
  if (proof.kind === "code") {
    const row = await tx.get("emailChallenges", proof.challengeId);
    if (row === null || now >= row.expiresAt || !proof.purposes.includes(row.purpose) || !sameHash(row.binding, proof.binding)) return REFUSED;
    if (row.codeHash !== undefined && sameHash(row.codeHash, proof.codeHash)) return row;
    const attempts = row.attempts + 1;
    if (attempts >= EMAIL_CODE_ATTEMPTS) await tx.delete("emailChallenges", row._id);
    else await tx.patch("emailChallenges", row._id, { attempts });
    return REFUSED;
  }
  const [row] = await tx.query("emailChallenges", "by_linkHash", { eq: [proof.linkHash], limit: 1 });
  if (row === undefined || now >= row.expiresAt || !proof.purposes.includes(row.purpose)) return REFUSED;
  if (proof.binding === null || !sameHash(row.binding, proof.binding)) return OTHER_BROWSER;
  return row;
}

/**
 * Completes a sign-in by code or link (ARC-0095, ARC-0099), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. A session with `newSessionId` already exists: `session_exists`, nothing written.
 * 3. The challenge, by the proof (provenChallenge): a wrong code counts and may void it; any refusal ends here.
 * 4. A challenge of another purpose than sign_in and sign_up is refused: a reset and adding an address have their own
 *    operations.
 * 5. The email account by (email, emailLower) only. None while `signUp` is false: refused, nothing written. A sign_up
 *    challenge for an address that has an account by now is refused too: its row holds a password chosen before.
 * 6. completeSignIn with the email profile (emailProfile). It counts the sign_in_account bucket, makes or finds the
 *    account, ends the session named in uat, creates the session, runs onSignIn and records sign_in, exactly as for a
 *    provider. When it made the user, sign_up is recorded; for a sign_up challenge the password row is inserted with the
 *    hash the challenge held, and password_set is recorded.
 *    A sign_up challenge holding pendingUsername, while `usernames` (usernames.enabled) is true (review 18 section 5,
 *    section 12 point 11; ARC-0135, ARC-0137): the name is read by by_username in this operation, before the user is
 *    made; when no user holds it the new user row is inserted with it and username_changed is recorded with the user
 *    only, and when one does the user is made without it and the outcome carries usernameTaken: true. The account is
 *    never refused for a taken name. With `usernames` false the pending name is ignored. Two completions racing for one
 *    name are serialised by the adapter's transactions (SQLite's unique index is the backstop), so one holds it and the
 *    other is told.
 * 7. On `signed_in`, or `second_factor` when a second step applies (the address is proven either way), the challenge
 *    is deleted, pendingUsername with it, so it works once; any other answer of completeSignIn leaves it as it was.
 */
export async function completeEmailSignIn(
  tx: Transaction,
  proof: EmailProof,
  signUp: boolean,
  accountSubject: string | null,
  userAgent: string,
  replaced: ReplacedSession | null,
  newSessionId: string,
  newNonceHash: string,
  pending?: PendingSlot | null,
  usernames?: boolean,
): Promise<CompleteEmailSignInOutcome> {
  const caller = "completeEmailSignIn";
  const given = readProof(proof);
  const allowSignUp = requireBoolean(signUp, caller, "signUp");
  const usernamesOn = usernames === undefined ? false : requireBoolean(usernames, caller, "usernames");
  const subject = accountSubject === null ? null : requireString(accountSubject, caller, "accountSubject", true);
  const agent = requireString(userAgent, caller, "userAgent", false);
  const toReplace = readReplaced(replaced, caller);
  const sessionId = requireString(newSessionId, caller, "newSessionId", true);
  const nonceHash = requireString(newNonceHash, caller, "newNonceHash", true);

  const [existingSession] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (existingSession !== undefined) return { outcome: "session_exists" };

  const proven = await provenChallenge(tx, given, tx.now());
  if (!("_id" in proven)) return proven;
  if (proven.purpose !== "sign_in" && proven.purpose !== "sign_up") return REFUSED;
  // The proof matched the challenge the cookie names, so the caller had that cookie and the subject made from it.
  if (subject === null) throw fault(caller, "accountSubject", "given when the proof carries the email cookie's binding");

  const address = proven.emailLower;
  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, address], limit: 1 });
  if (account === undefined && !allowSignUp) return REFUSED;
  const signingUp = proven.purpose === "sign_up";
  if (signingUp && (account !== undefined || proven.pendingPasswordHash === undefined)) return REFUSED;
  const user = account === undefined ? null : await tx.get("users", account.userId);

  // A sign-up's chosen name, decided inside this operation: set when free, otherwise the account is made without it.
  const chosen = signingUp && usernamesOn && isUsername(proven.pendingUsername) ? proven.pendingUsername : undefined;
  const usernameTaken = chosen !== undefined && (await holderOf(tx, chosen)) !== undefined;
  const newUser = chosen === undefined || usernameTaken ? {} : { username: chosen };

  const firstFactor = given.kind === "code" ? "email_code" : "email_link";
  const signedIn = await signInWithProfile(tx, emailProfile(address, user), subject, agent, toReplace, sessionId, nonceHash, pending, firstFactor, newUser);
  if (signedIn.outcome !== "signed_in" && signedIn.outcome !== "second_factor") return signedIn;
  const outcome = usernameTaken ? { ...signedIn, usernameTaken: true as const } : signedIn;
  // The address is proven whether the session is made now or after the second step, so the challenge is used up either way.
  if (account === undefined) {
    const userId = outcome.outcome === "signed_in" ? outcome.userId : outcome.pending.userId;
    await recordEvent(tx, { type: "sign_up", userId });
    if (signingUp) {
      const [created] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, address], limit: 1 });
      if (created === undefined) throw new Error("completeEmailSignIn: the new email account cannot be read back");
      await tx.insert("passwords", {
        userId,
        accountId: created._id,
        hash: proven.pendingPasswordHash as string,
        failedCount: 0,
        updatedAt: tx.now(),
      });
      await recordEvent(tx, { type: "password_set", userId });
      if (newUser.username !== undefined) await recordEvent(tx, { type: "username_changed", userId });
    }
  }
  await tx.delete("emailChallenges", proven._id);
  return outcome;
}

/**
 * Makes sure one challenge sweep job is pending (ARC-0036's pattern): when the guard names a job that has not run nothing
 * is written; otherwise a sweep is scheduled at once and its id recorded in the same operation.
 */
export async function ensureEmailChallengeSweep(tx: Transaction): Promise<void> {
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [EMAIL_CHALLENGE_SWEEP_GUARD_KEY], limit: 1 });
  if (guard !== undefined && (await tx.jobPending(guard.jobId))) return;
  const jobId = await tx.schedule(0, { operation: "sweepEmailChallenges" });
  if (guard === undefined) await tx.insert("cleanupJobs", { key: EMAIL_CHALLENGE_SWEEP_GUARD_KEY, jobId });
  else await tx.patch("cleanupJobs", guard._id, { jobId });
}

/**
 * One run of the challenge sweep: deletes at most EMAIL_CHALLENGE_SWEEP_BATCH_SIZE rows whose expiresAt is at or before
 * now, found through emailChallenges.by_expiresAt, then records its successor in the same operation. After a full batch
 * it schedules the next run at once and reports `more`; otherwise it schedules the next run after 600 s while any row
 * remains, and clears the guard record when none remain.
 */
export async function sweepEmailChallenges(tx: Transaction): Promise<SweepOutcome> {
  const now = tx.now();
  const expired = await tx.query("emailChallenges", "by_expiresAt", { lte: now, limit: EMAIL_CHALLENGE_SWEEP_BATCH_SIZE });
  for (const row of expired) await tx.delete("emailChallenges", row._id);
  const full = expired.length === EMAIL_CHALLENGE_SWEEP_BATCH_SIZE;
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [EMAIL_CHALLENGE_SWEEP_GUARD_KEY], limit: 1 });

  let delayMs: number | null = null;
  if (full) delayMs = 0;
  else if ((await tx.query("emailChallenges", "by_expiresAt", { limit: 1 })).length > 0) delayMs = EMAIL_CHALLENGE_SWEEP_IDLE_DELAY_MS;

  if (delayMs === null) {
    if (guard !== undefined) await tx.delete("cleanupJobs", guard._id);
  } else {
    const jobId = await tx.schedule(delayMs, { operation: "sweepEmailChallenges" });
    if (guard === undefined) await tx.insert("cleanupJobs", { key: EMAIL_CHALLENGE_SWEEP_GUARD_KEY, jobId });
    else await tx.patch("cleanupJobs", guard._id, { jobId });
  }
  return { outcome: "swept", deleted: expired.length, more: full };
}
