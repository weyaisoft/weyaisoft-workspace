// SPDX-License-Identifier: MIT
// Passkey sign-up's storage operations (ARC-0126; review 17 sections 3 and 4, section 12 points 1, 2, 7, 8, 12, 13 and 18):
// a new person proves an address with an emailed code or link, then creates a passkey, and only then does an account
// exist. The row is an emailChallenges row of purpose sign_up_passkey, started by startEmailChallenge as the other
// purposes are, and sent by the email job's claim.
//
// - verifyPasskeySignUp is the options route's proof. In order: the binding (a code or {} names the row by the email
//   cookie; a mismatch is not_found, with nothing counted; a link finds its row by the hash, and a browser without that
//   row's cookie is other_browser, with nothing counted), then that the row is live, then the proof. On a proved row a
//   code, a link or {} gives the row's handle again and changes nothing (point 12). On a row not yet proved, {} is
//   wrong_code, not counted (point 1), and a wrong code, or any code for a row with no hashes, adds one to attempts, the
//   fifth deleting the row: a row whose address has an account keeps no hashes (the job sent a notice), so its codes fail
//   exactly as an unknown address's wrong ones do. The first right proof sets verifiedAt and the handle the route made,
//   removes both hashes, sets attempts back to 0 (point 7) and gives the row 5 minutes (point 2). A registration that fails
//   at verify is counted through the same write (ceremony_failed).
// - readPasskeySignUp is verify's read of the row before it checks the registration, outside the transaction that
//   creates anything, as passkey sign-in reads the stored key first.
// - completePasskeySignUp makes the account. It reads the email account of the address and the credential before it
//   inserts anything (point 13), so a duplicate is an answer, never a unique-index throw; then it re-checks the row and
//   creates the user (passkeyUserHandle from the row), the verified email account, the passkey and the session, records
//   sign_up, passkey_added and sign_in, runs onUserCreated and onSignIn, and deletes the row. It makes no second-step
//   decision and counts no sign_in_account (point 10), as passkey sign-in does.
//
// Every time is tx.now(). Nothing logs, and no error quotes a value: no address, hash, binding, handle or id.

import type {
  CompletePasskeySignUpOutcome,
  PasskeyRegistration,
  PasskeySignUpProof,
  ReadPasskeySignUpOutcome,
  ReplacedSession,
  VerifyPasskeySignUpOutcome,
} from "../operations.js";
import type { EmailChallengeDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import { recordEvent } from "./audit.js";
import { EMAIL_CODE_ATTEMPTS, EMAIL_PROVIDER, emailProfile } from "./email.js";
import { readRegistration } from "./passkey.js";
import { accountDisplay, readReplaced, startSignedInSession } from "./signin.js";

/** How long a proved sign-up row lives, in milliseconds (review 17 section 12 point 2). */
export const PASSKEY_SIGN_UP_VERIFIED_LIFETIME_MS = 300_000;

const PURPOSE = "sign_up_passkey";
/** A keyed hash: 32 bytes as 43 base64url characters. */
const HASH = /^[A-Za-z0-9_-]{43}$/;
/** A binding, and a user handle: 16 bytes as 22 base64url characters. */
const SIXTEEN_BYTES = /^[A-Za-z0-9_-]{22}$/;
const MAX_ADDRESS_LENGTH = 254;

const NOT_FOUND = Object.freeze({ outcome: "not_found" } as const);
const EXPIRED = Object.freeze({ outcome: "expired" } as const);

function fault(caller: string, name: string, rule: string): TypeError {
  return new TypeError(`${caller}: ${name} must be ${rule}`);
}

function requireId(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw fault(caller, name, "a non-empty string");
  return value;
}

function requireSixteen(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || !SIXTEEN_BYTES.test(value)) throw fault(caller, name, "16 bytes in base64url (22 characters)");
  return value;
}

function requireHash(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || !HASH.test(value)) throw fault(caller, name, "a keyed hash in base64url (43 characters)");
  return value;
}

/** The proof, each member read once, so the value checked is the value used. */
function readProof(proof: unknown): PasskeySignUpProof {
  const caller = "verifyPasskeySignUp";
  if (proof === null || typeof proof !== "object") throw fault(caller, "proof", "an object");
  const source = proof as Record<string, unknown>;
  const { kind, challengeId, binding } = source;
  if (kind === "link") {
    const linkHash = requireHash(source.linkHash, caller, "proof.linkHash");
    if ((challengeId === null) !== (binding === null)) throw fault(caller, "proof.challengeId and proof.binding", "both given or both null");
    return {
      kind,
      linkHash,
      challengeId: challengeId === null ? null : requireId(challengeId, caller, "proof.challengeId"),
      binding: binding === null ? null : requireSixteen(binding, caller, "proof.binding"),
    };
  }
  if (kind !== "code" && kind !== "none" && kind !== "ceremony_failed") throw fault(caller, "proof.kind", "code, link, none or ceremony_failed");
  const id = requireId(challengeId, caller, "proof.challengeId");
  const checkedBinding = requireSixteen(binding, caller, "proof.binding");
  if (kind === "code") return { kind, challengeId: id, binding: checkedBinding, codeHash: requireHash(source.codeHash, caller, "proof.codeHash") };
  return { kind, challengeId: id, binding: checkedBinding };
}

/** Compares two values of the same length without stopping at the first difference. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/** The sign_up_passkey row the email cookie names, or null for a missing row, another purpose or another binding. */
async function cookieRow(tx: Transaction, challengeId: string, binding: string): Promise<EmailChallengeDoc | null> {
  const row = await tx.get("emailChallenges", challengeId);
  if (row === null || row.purpose !== PURPOSE || !same(row.binding, binding)) return null;
  return row;
}

/** A proved row's answer: its handle and expiry, for fresh options. */
function provedAnswer(row: EmailChallengeDoc): VerifyPasskeySignUpOutcome {
  if (row.userHandle === undefined) return NOT_FOUND;
  return { outcome: "verified", challengeId: row._id, emailLower: row.emailLower, userHandle: row.userHandle, expiresAt: row.expiresAt };
}

/** One wrong attempt on the row, the write a wrong code makes: the fifth deletes it. */
async function countAttempt(tx: Transaction, row: EmailChallengeDoc, counted: "wrong_code" | "counted"): Promise<VerifyPasskeySignUpOutcome> {
  const attempts = row.attempts + 1;
  if (attempts >= EMAIL_CODE_ATTEMPTS) {
    await tx.delete("emailChallenges", row._id);
    return { outcome: "too_many_attempts" };
  }
  await tx.patch("emailChallenges", row._id, { attempts });
  return { outcome: counted };
}

/** The first right proof: verifiedAt, the handle, no hashes, attempts 0 and 5 minutes more. */
async function markProved(tx: Transaction, row: EmailChallengeDoc, userHandle: string, now: number): Promise<VerifyPasskeySignUpOutcome> {
  const expiresAt = now + PASSKEY_SIGN_UP_VERIFIED_LIFETIME_MS;
  await tx.patch("emailChallenges", row._id, { verifiedAt: now, userHandle, codeHash: undefined, linkHash: undefined, attempts: 0, expiresAt });
  return { outcome: "verified", challengeId: row._id, emailLower: row.emailLower, userHandle, expiresAt };
}

/**
 * The options route's proof (ARC-0126), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument. `userHandle` is the handle the route made, used only on
 *    the first right proof.
 * 2. The binding. A code, {} or a failed registration: the row the cookie names, of purpose sign_up_passkey and that
 *    binding, else `not_found`. A link: the row whose linkHash it is, of that purpose, and a cookie of that row's
 *    binding, else `other_browser`; with no row of that hash, the cookie's row when it is proved, as for {}, else
 *    `not_found`.
 * 3. A row at or past expiresAt is `expired`.
 * 4. A proved row (verifiedAt set): a code, a link or {} is `verified` with its handle, nothing written; a failed
 *    registration adds one to attempts (`counted`, the fifth `too_many_attempts`).
 * 5. A row not yet proved: {} is `wrong_code`, not counted; a failed registration is `not_found`, nothing written; a code
 *    that is not the row's adds one to attempts (`wrong_code`, the fifth `too_many_attempts`); the right code or link is
 *    the first proof, written as markProved writes it.
 */
export async function verifyPasskeySignUp(tx: Transaction, proof: PasskeySignUpProof, userHandle: string): Promise<VerifyPasskeySignUpOutcome> {
  const given = readProof(proof);
  const handle = requireSixteen(userHandle, "verifyPasskeySignUp", "userHandle");
  const now = tx.now();

  if (given.kind === "link") {
    const [byHash] = await tx.query("emailChallenges", "by_linkHash", { eq: [given.linkHash], limit: 1 });
    if (byHash === undefined || byHash.purpose !== PURPOSE) {
      // The link was used or replaced: in the browser that asked, the proved row answers as {} (point 12).
      if (given.challengeId === null || given.binding === null) return NOT_FOUND;
      const row = await cookieRow(tx, given.challengeId, given.binding);
      if (row === null || row.verifiedAt === undefined) return NOT_FOUND;
      return now >= row.expiresAt ? EXPIRED : provedAnswer(row);
    }
    if (given.binding === null || !same(byHash.binding, given.binding)) return { outcome: "other_browser" };
    if (now >= byHash.expiresAt) return EXPIRED;
    return markProved(tx, byHash, handle, now);
  }

  const row = await cookieRow(tx, given.challengeId, given.binding);
  if (row === null) return NOT_FOUND;
  if (now >= row.expiresAt) return EXPIRED;
  if (row.verifiedAt !== undefined) return given.kind === "ceremony_failed" ? countAttempt(tx, row, "counted") : provedAnswer(row);
  switch (given.kind) {
    case "none":
      return { outcome: "wrong_code" };
    case "ceremony_failed":
      return NOT_FOUND;
    case "code":
      if (row.codeHash !== undefined && same(row.codeHash, given.codeHash)) return markProved(tx, row, handle, now);
      return countAttempt(tx, row, "wrong_code");
  }
}

/**
 * Verify's read of the row (ARC-0126): `found` with the address, handle and expiry for a sign_up_passkey row of that
 * binding that is proved and live; `expired` for such a row past its expiry; `not_found` for anything else. Writes nothing.
 */
export async function readPasskeySignUp(tx: Transaction, challengeId: string, binding: string): Promise<ReadPasskeySignUpOutcome> {
  const caller = "readPasskeySignUp";
  const row = await cookieRow(tx, requireId(challengeId, caller, "challengeId"), requireSixteen(binding, caller, "binding"));
  if (row === null || row.verifiedAt === undefined || row.userHandle === undefined) return NOT_FOUND;
  if (tx.now() >= row.expiresAt) return EXPIRED;
  return { outcome: "found", emailLower: row.emailLower, userHandle: row.userHandle, expiresAt: row.expiresAt };
}

/**
 * Makes the account (ARC-0126, ARC-0128), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. A session with `newSessionId` already exists: `session_exists`.
 * 3. The row by its id: one that exists but is of another purpose, another binding or another address is `refused`.
 * 4. An email account of `emailLower` is `address_taken`, and a passkey with the credential's hash is `passkey_exists`
 *    (point 13), each read before anything is inserted. Two completions of one row are serialised: the second finds the
 *    first one's account here.
 * 5. The row missing, not proved or past its expiry is `expired`.
 * 6. The user (display name the address's local part, no picture, the address as its email, passkeyUserHandle the row's
 *    handle), onUserCreated, the verified email account, the passkey, the events sign_up and passkey_added, the row
 *    deleted, then the session as every sign-in starts one (startSignedInSession: the session named in uat ended, the
 *    session created, onSignIn, sign_in). No second-step decision and no sign_in_account count (point 10).
 * Steps 2 to 5 write nothing and count nothing.
 */
export async function completePasskeySignUp(
  tx: Transaction,
  challengeId: string,
  binding: string,
  emailLower: string,
  registration: PasskeyRegistration,
  userAgent: string,
  replaced: ReplacedSession | null,
  newSessionId: string,
  newNonceHash: string,
): Promise<CompletePasskeySignUpOutcome> {
  const caller = "completePasskeySignUp";
  const id = requireId(challengeId, caller, "challengeId");
  const checkedBinding = requireSixteen(binding, caller, "binding");
  if (typeof emailLower !== "string" || emailLower.length === 0 || emailLower.length > MAX_ADDRESS_LENGTH) {
    throw fault(caller, "emailLower", `a normalised address of 1 to ${MAX_ADDRESS_LENGTH} characters`);
  }
  const given = readRegistration(registration, caller);
  if (typeof userAgent !== "string") throw fault(caller, "userAgent", "a string");
  const toReplace = readReplaced(replaced, caller);
  const sessionId = requireId(newSessionId, caller, "newSessionId");
  const nonceHash = requireId(newNonceHash, caller, "newNonceHash");

  const [existingSession] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (existingSession !== undefined) return { outcome: "session_exists" };

  const row = await tx.get("emailChallenges", id);
  if (row !== null && (row.purpose !== PURPOSE || !same(row.binding, checkedBinding) || row.emailLower !== emailLower)) return { outcome: "refused" };

  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, emailLower], limit: 1 });
  if (account !== undefined) return { outcome: "address_taken" };
  const [stored] = await tx.query("passkeys", "by_credentialIdHash", { eq: [given.credentialIdHash], limit: 1 });
  if (stored !== undefined) return { outcome: "passkey_exists" };

  const now = tx.now();
  if (row === null || row.verifiedAt === undefined || row.userHandle === undefined || now >= row.expiresAt) return EXPIRED;

  const profile = emailProfile(emailLower, null);
  const display = accountDisplay(profile);
  const userId = await tx.insert("users", {
    displayName: profile.displayName,
    avatarUrl: null,
    createdAt: now,
    updatedAt: now,
    publicMetadata: {},
    privateMetadata: {},
    email: emailLower,
    passkeyUserHandle: row.userHandle,
  });
  await tx.insert("accounts", {
    userId,
    provider: profile.provider,
    providerUserId: profile.providerUserId,
    linkedAt: now,
    login: display.login,
    loginLower: display.loginLower,
    email: emailLower,
    emailLower,
    emailVerified: true,
  });
  const user = await tx.get("users", userId);
  if (user === null) throw new Error("completePasskeySignUp: the user row cannot be read back");
  await tx.hooks.onUserCreated?.({ user });
  await tx.insert("passkeys", {
    userId,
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
  await recordEvent(tx, { type: "sign_up", userId });
  await recordEvent(tx, { type: "passkey_added", userId });
  await tx.delete("emailChallenges", row._id);
  return startSignedInSession(tx, user, toReplace, sessionId, userAgent, nonceHash, caller);
}
