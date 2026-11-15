// SPDX-License-Identifier: MIT
// The flow family 'email' (ARC-0095, ARC-0096, ARC-0099; review 15 sections 1, 2 and 5): one-time codes and links.
//
// - startEmailChallenge is the code route's one write, and it reads no account (review 15 section 5, the code route's
//   timing): it deletes every earlier challenge of the same address and purpose, so a new code voids the earlier ones and
//   at most one is live (review 15 section 5, the last ruling), inserts the challenge with the binding the email cookie
//   also holds and no hashes, schedules the email job with the row's id as its only argument, and starts the guarded
//   sweep. Every address, known or not, gets the same row, job and answer.
// - emailChallengeToSend and setEmailChallengeHashes are the email job's (core's email/job.ts). The first reads the
//   challenge and its address's account and decides whether a message is sent: for an address with a usable email
//   account, or, with sign-up on, for an address with none. The second writes the keyed hash of each thing the message
//   carries, which the job made, since a flow never hashes, onto a live challenge that has none, once. A challenge nothing was sent for keeps no
//   hashes, so every code and link meets the generic refusal and the sweep removes it.
// - completeEmailSignIn checks a code against the challenge the email cookie names, or a link token against the
//   challenge whose linkHash it is and whose binding the cookie holds. A wrong code adds one to attempts in the same
//   operation and the fifth deletes the row, so a voided challenge refuses the right code too. A link opened without
//   the challenge's cookie answers other_browser and writes nothing. A right proof signs in through completeSignIn with
//   the email account, provider email and subject the normalised address, found by that pair only (REQ-0095), so a
//   session is made exactly as a provider sign-in makes one; the challenge is deleted in the same operation, so it works
//   once. With sign-up off an address with no account is refused, so no user or account is ever made for it.
// - sweepEmailChallenges removes expired rows behind the cleanupJobs record `email_challenges_sweep` (ARC-0036).
//
// Every time is tx.now(). Nothing logs, and no error quotes a value: no address, hash, binding or id.

import type {
  CompleteEmailSignInOutcome,
  EmailChallengeInput,
  EmailChallengeToSend,
  EmailProof,
  ReplacedSession,
  SetEmailChallengeHashesOutcome,
  StartEmailChallengeOutcome,
  SweepOutcome,
} from "../operations.js";
import { EMAIL_CHALLENGE_PURPOSES, type EmailChallengeDoc, type EmailChallengePurpose } from "../records.js";
import type { Transaction } from "../transaction.js";
import { completeSignIn, readReplaced } from "./signin.js";

/** The provider id of an email account (review 15 section 2): its subject is the normalised address. */
export const EMAIL_PROVIDER = "email";
/** How long a challenge lives, in milliseconds (review 15 section 1). */
export const EMAIL_CHALLENGE_LIFETIME_MS = 600_000;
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

/** The input, each member read once, so the value checked is the value stored. */
function readInput(input: unknown): EmailChallengeInput {
  const caller = "startEmailChallenge";
  if (input === null || typeof input !== "object") throw fault(caller, "input", "an object");
  const source = input as Record<string, unknown>;
  const { purpose, emailLower, binding } = source;
  if (purpose !== "sign_in") throw fault(caller, "input.purpose", "sign_in");
  if (typeof emailLower !== "string" || emailLower.length === 0 || emailLower.length > MAX_ADDRESS_LENGTH) {
    throw fault(caller, "input.emailLower", `a normalised address of 1 to ${MAX_ADDRESS_LENGTH} characters`);
  }
  return { purpose, emailLower, binding: requireBinding(binding, caller, "input.binding") };
}

/** The purposes a proof's route accepts, each a purpose's name, copied. */
function readPurposes(value: unknown, caller: string): readonly EmailChallengePurpose[] {
  if (!Array.isArray(value) || !value.every((purpose) => (EMAIL_CHALLENGE_PURPOSES as readonly unknown[]).includes(purpose))) {
    throw fault(caller, "proof.purposes", `a list of ${EMAIL_CHALLENGE_PURPOSES.join(", ")}`);
  }
  return Object.freeze([...(value as EmailChallengePurpose[])]);
}

/** The proof, each member read once. */
function readProof(proof: unknown): EmailProof {
  const caller = "completeEmailSignIn";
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
 * Starts a challenge (ARC-0095), as one operation, the same for every address (review 15 section 5, the code route's
 * timing):
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. Every earlier challenge of the same address and purpose is deleted, used or not, whichever browser asked for it, so
 *    a replaced code or link meets the same refusal as any other dead one (review 15 section 5).
 * 3. The row is inserted with the binding, attempts 0, expiresAt now plus 10 minutes and no hashes.
 * 4. The email job is scheduled at once with the row's id as its only argument; it decides whether anything is sent.
 * 5. The challenge sweep is started.
 * No account is read: whether the address has one plays no part in what this operation does.
 */
export async function startEmailChallenge(tx: Transaction, input: EmailChallengeInput): Promise<StartEmailChallengeOutcome> {
  const given = readInput(input);

  // A new code voids the earlier ones (review 15 section 5): every earlier challenge of this address and purpose is
  // deleted in this operation, whichever browser asked, so at most one is live and the newest cookie names it.
  const earlier = await tx.query("emailChallenges", "by_emailLower", { eq: [given.emailLower] });
  for (const row of earlier) if (row.purpose === given.purpose) await tx.delete("emailChallenges", row._id);

  const expiresAt = tx.now() + EMAIL_CHALLENGE_LIFETIME_MS;
  const challengeId = await tx.insert("emailChallenges", {
    purpose: given.purpose,
    emailLower: given.emailLower,
    attempts: 0,
    binding: given.binding,
    expiresAt,
  });
  await tx.schedule(0, { operation: "sendEmailChallenge", challengeId });
  await ensureEmailChallengeSweep(tx);
  return { outcome: "started", challengeId, expiresAt };
}

/** The challenge the email job may still set hashes on: present, live and without hashes; null otherwise. */
async function unsentChallenge(tx: Transaction, challengeId: string): Promise<EmailChallengeDoc | null> {
  const row = await tx.get("emailChallenges", challengeId);
  if (row === null || tx.now() >= row.expiresAt || row.codeHash !== undefined || row.linkHash !== undefined) return null;
  return row;
}

/**
 * The email job's lookup (review 15 section 5, the code route's timing), reading only:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The challenge: missing, expired or already given its hashes is `none`.
 * 3. For a sign-in challenge, the email account by (email, emailLower) only, and its user when there is one: `send` for
 *    a user who is neither banned nor deleted, and, when `signUp` is true, for an address with no account; `none`
 *    otherwise. The purposes the password task adds are `none` until it builds them.
 */
export async function emailChallengeToSend(tx: Transaction, challengeId: string, signUp: boolean): Promise<EmailChallengeToSend> {
  const caller = "emailChallengeToSend";
  const id = requireString(challengeId, caller, "challengeId", true);
  const allowSignUp = requireBoolean(signUp, caller, "signUp");

  const row = await unsentChallenge(tx, id);
  if (row === null || row.purpose !== "sign_in") return NONE;
  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, row.emailLower], limit: 1 });
  let send = allowSignUp;
  if (account !== undefined) {
    const user = await tx.get("users", account.userId);
    send = user !== null && user.bannedAt === undefined && user.deletedAt === undefined;
  }
  if (!send) return NONE;
  return { outcome: "send", purpose: row.purpose, emailLower: row.emailLower, binding: row.binding, expiresAt: row.expiresAt };
}

/**
 * The email job's write, as one operation: the keyed hash of each thing the message carries onto the challenge, only
 * while it is present, live and has none, so they are set once and a second run of the job sends nothing. Only the hash
 * of what is sent is written (review 15 section 5, records pass 29): `codeHash` null leaves the row without one, so no
 * code can complete it, and `linkHash` null likewise; one of the two must be given. The unique index on linkHash
 * refuses a repeated token, which 32 random bytes never give.
 */
export async function setEmailChallengeHashes(
  tx: Transaction,
  challengeId: string,
  codeHash: string | null,
  linkHash: string | null,
): Promise<SetEmailChallengeHashesOutcome> {
  const caller = "setEmailChallengeHashes";
  const id = requireString(challengeId, caller, "challengeId", true);
  const code = codeHash === null ? null : requireHash(codeHash, caller, "codeHash");
  const link = linkHash === null ? null : requireHash(linkHash, caller, "linkHash");
  if (code === null && link === null) throw fault(caller, "codeHash or linkHash", "given: a message carries a code, a link or both");
  const row = await unsentChallenge(tx, id);
  if (row === null) return NONE;
  await tx.patch("emailChallenges", row._id, { ...(code === null ? {} : { codeHash: code }), ...(link === null ? {} : { linkHash: link }) });
  return { outcome: "set" };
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
async function provenChallenge(tx: Transaction, proof: EmailProof, now: number): Promise<EmailChallengeDoc | CompleteEmailSignInOutcome> {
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
 * 4. A challenge for another purpose than sign_in is refused; those purposes come with the password task.
 * 5. The email account by (email, emailLower) only. None while `signUp` is false: refused, nothing written.
 * 6. completeSignIn with the email profile: login and email the address, emailVerified true, and the user's own name and
 *    picture for an existing account, so a sign-in changes neither, or the address's local part and no picture for a new
 *    one. It counts the sign_in_account bucket, makes or finds the account, ends the session named in uat, creates the
 *    session, runs onSignIn and records sign_in, exactly as for a provider.
 * 7. On `signed_in` the challenge is deleted, so it works once; any other answer of completeSignIn leaves it as it was.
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
): Promise<CompleteEmailSignInOutcome> {
  const caller = "completeEmailSignIn";
  const given = readProof(proof);
  const allowSignUp = requireBoolean(signUp, caller, "signUp");
  const subject = accountSubject === null ? null : requireString(accountSubject, caller, "accountSubject", true);
  const agent = requireString(userAgent, caller, "userAgent", false);
  const toReplace = readReplaced(replaced, caller);
  const sessionId = requireString(newSessionId, caller, "newSessionId", true);
  const nonceHash = requireString(newNonceHash, caller, "newNonceHash", true);

  const [existingSession] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (existingSession !== undefined) return { outcome: "session_exists" };

  const proven = await provenChallenge(tx, given, tx.now());
  if (!("_id" in proven)) return proven;
  if (proven.purpose !== "sign_in") return REFUSED;
  // The proof matched the challenge the cookie names, so the caller had that cookie and the subject made from it.
  if (subject === null) throw fault(caller, "accountSubject", "given when the proof carries the email cookie's binding");

  const address = proven.emailLower;
  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, address], limit: 1 });
  if (account === undefined && !allowSignUp) return REFUSED;
  const user = account === undefined ? null : await tx.get("users", account.userId);

  const outcome = await completeSignIn(
    tx,
    {
      provider: EMAIL_PROVIDER,
      providerUserId: address,
      login: address,
      displayName: user === null ? localPart(address) : user.displayName,
      avatarUrl: user === null ? null : user.avatarUrl,
      email: address,
      emailVerified: true,
    },
    subject,
    agent,
    toReplace,
    sessionId,
    nonceHash,
  );
  if (outcome.outcome === "signed_in") await tx.delete("emailChallenges", proven._id);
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
