// SPDX-License-Identifier: MIT
// The flow family 'signinChallenge' (ARC-0116 to ARC-0118; review 16 sections 2, 5, 6 and 13 to 15): the pending step
// between a correct first factor and the second, one row per challenge in signInChallenges.
//
// - openSignInChallenge is the one decision every first factor's sign-in goes through (completeSignIn and the email and
//   password flows that sign in through it): with secondFactor.enabled off nothing happens; with it on a user with a
//   confirmed authenticator, or under secondFactor.required any user, gets a challenge instead of a session. A passkey
//   sign-in (passkeySignIn) never comes here: a passkey with user verification is two factors already.
// - readSignInChallenge reads a challenge for GET /signin/second-factor and the routes that check one first.
// - completeSignInChallenge is the second step: it checks the proof against the challenge's user and, when it is right,
//   deletes the row and makes the session in the same operation, so two correct requests make one session; when it is
//   wrong it counts the attempt on the row and in the two second-factor buckets, the fifth deleting the row.
// - cancelSignInChallenge deletes a challenge; sweepSignInChallenges removes expired ones behind the cleanupJobs record
//   `signin_challenges_sweep`.
//
// A flow never makes a random value, hashes or seals: the route gives the challenge id and the binding's SHA-256, the
// stored text of the authenticator secret and the step its code matched, the stored sealed backup code a code matched,
// the reseal when some of the row is under the previous key (review 20) and a verified passkey assertion. When the
// matched text is no longer stored the answer is `changed`, with nothing written or counted. A binding mismatch is refused before anything is counted, so a stolen id alone can neither use a row nor
// use up its owner's attempts. No failure here changes the factor, the password or its failure count: there is no
// turn-off (ARC-0118). Every time is tx.now(). Nothing logs, and no error quotes a value.

import type {
  CancelSignInChallengeOutcome,
  CompleteSignInChallengeOutcome,
  PasskeyAssertion,
  PasswordFailureBucket,
  PendingSignIn,
  PendingSlot,
  ReadSignInChallengeOutcome,
  ReplacedSession,
  SecondFactorMethod,
  SecondFactorReseal,
  SecondStepProof,
  SignInProfile,
  SweepOutcome,
} from "../operations.js";
import type { FirstFactor, SignInChallengeDoc, UserDoc } from "../records.js";
import type { SecondFactorPolicy, Transaction } from "../transaction.js";
import { EMAIL_PROVIDER } from "./email.js";
import { counterRegressed, expectedHandle, passkeyUse, readAssertion } from "./passkey.js";
import { hitRateLimit } from "./ratelimit.js";
import { SECOND_FACTOR_KIND, acceptTotpStep, confirmSecondFactor, consumeBackupCode, policyOf, requireSealedCode, requireSealedCodes } from "./second-factor.js";
import { readReplaced, startSignedInSession } from "./signin.js";

/** How long a pending challenge lives: ten minutes (ARC-0116). */
export const SIGN_IN_CHALLENGE_LIFETIME_MS = 600_000;
/** The wrong second steps a challenge allows; the fifth deletes it (ARC-0116). */
export const SIGN_IN_CHALLENGE_ATTEMPTS = 5;
/** The key of the singleton cleanupJobs record that holds the id of the pending sweep of expired challenges. */
export const SIGN_IN_CHALLENGE_SWEEP_GUARD_KEY = "signin_challenges_sweep";
/** The most expired challenges one sweep run deletes (ARC-0036). */
export const SIGN_IN_CHALLENGE_SWEEP_BATCH_SIZE = 1000;
/** The most of a user's accounts a flow reads: one per provider, far above any real config. */
const USER_ACCOUNTS_LIMIT = 100;

/** A challenge id: 16 random bytes as 22 base64url characters, as a session id. */
const CHALLENGE_ID = /^[A-Za-z0-9_-]{22}$/;
/** A binding's SHA-256: 32 bytes as 43 base64url characters. A backup code is a sealed code (SEALED_BACKUP_CODE). */
const HASH_43 = /^[A-Za-z0-9_-]{43}$/;

const EXPIRED = Object.freeze({ outcome: "expired" } as const);
const MISMATCH = Object.freeze({ outcome: "mismatch" } as const);
const WRONG_STEP = Object.freeze({ outcome: "wrong_step" } as const);
const NOT_FOUND = Object.freeze({ outcome: "not_found" } as const);
const CHANGED = Object.freeze({ outcome: "changed" } as const);

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function fault(caller: string, name: string, rule: string): TypeError {
  return new TypeError(`${caller}: ${name} must be ${rule}`);
}

function requireChallengeId(value: unknown, caller: string): string {
  if (typeof value !== "string" || !CHALLENGE_ID.test(value)) throw fault(caller, "challengeId", "22 base64url characters");
  return value;
}

function requireBindingHash(value: unknown, caller: string): string {
  if (typeof value !== "string" || !HASH_43.test(value)) throw fault(caller, "bindingHash", "a SHA-256 in base64url (43 characters)");
  return value;
}

/**
 * The pending slot of a first factor's sign-in, each member read once: null or absent when the caller gave none, which
 * is refused later only if a second step applies.
 */
export function readPendingSlot(pending: unknown, caller: string): PendingSlot | null {
  if (pending === undefined || pending === null) return null;
  if (typeof pending !== "object") throw fault(caller, "pending", "null or { challengeId, bindingHash, redirect }");
  const source = pending as Record<string, unknown>;
  const redirect = source.redirect;
  if (redirect !== null && (typeof redirect !== "string" || redirect.length === 0)) throw fault(caller, "pending.redirect", "a non-empty string or null");
  return {
    challengeId: requireChallengeId(source.challengeId, `${caller}: pending`),
    bindingHash: requireBindingHash(source.bindingHash, `${caller}: pending`),
    redirect,
  };
}

/** Compares two hashes of the same length without stopping at the first difference. */
function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/** True for a user who may sign in: the row exists and is neither banned nor deleted. */
function usable(user: UserDoc | null): user is UserDoc {
  return user !== null && user.bannedAt === undefined && user.deletedAt === undefined;
}

/** Whether the user has a confirmed authenticator, and a passkey that counts (passkeys on and one stored). */
async function waysOf(tx: Transaction, userId: string, policy: SecondFactorPolicy): Promise<{ readonly authenticator: boolean; readonly passkey: boolean }> {
  const [factor] = await tx.query("secondFactors", "by_userId_kind", { eq: [userId, SECOND_FACTOR_KIND], limit: 1 });
  const authenticator = factor !== undefined && factor.confirmedAt !== undefined;
  const passkey = policy.passkeys && (await tx.query("passkeys", "by_userId", { eq: [userId], limit: 1 })).length > 0;
  return { authenticator, passkey };
}

/**
 * A challenge as it is shown (review 16 sections 14 and 15), built here alone, for the first factor's answer and for the
 * read: the step, the methods open to the user now, the expiry and what the account label is made from.
 */
async function pendingOf(tx: Transaction, row: SignInChallengeDoc, user: UserDoc, policy: SecondFactorPolicy): Promise<PendingSignIn> {
  let methods: SecondFactorMethod[];
  if (row.setupOnly) methods = ["authenticator"];
  else {
    const ways = await waysOf(tx, user._id, policy);
    methods = [...(ways.authenticator ? (["authenticator", "backup_code"] as const) : []), ...(ways.passkey ? (["passkey"] as const) : [])];
  }
  const accounts = await tx.query("accounts", "by_userId", { eq: [user._id], limit: USER_ACCOUNTS_LIMIT });
  const email = accounts.find((account) => account.provider === EMAIL_PROVIDER)?.providerUserId ?? null;
  const login = accounts.find((account) => account.provider !== EMAIL_PROVIDER && account.login.length > 0)?.login ?? null;
  return {
    challengeId: row.challengeId,
    userId: user._id,
    firstFactor: row.firstFactor,
    step: row.setupOnly ? "set_up" : "verify",
    methods,
    expiresAt: row.expiresAt,
    email,
    displayName: user.displayName,
    login,
  };
}

/**
 * The one decision after every first factor (ARC-0117), inside the first factor's operation once the user is known:
 * - secondFactor.enabled off: null, and the first factor signs in as it always has.
 * - a confirmed authenticator: a challenge to verify.
 * - secondFactor.required: a challenge to verify for a user with a passkey that counts, and one with setupOnly, which can
 *   only set up an authenticator, for a user with neither.
 * - otherwise null: having a passkey alone does not turn two-step sign-in on.
 * A challenge is inserted from `slot`, which a caller must have given (a TypeError otherwise, discarding the operation),
 * and the sweep is started. Returns the challenge as it is shown, or null.
 */
export async function openSignInChallenge(
  tx: Transaction,
  user: UserDoc,
  firstFactor: FirstFactor,
  profile: SignInProfile,
  slot: PendingSlot | null,
  caller: string,
): Promise<PendingSignIn | null> {
  const policy = policyOf(tx, caller);
  if (!policy.enabled) return null;
  const ways = await waysOf(tx, user._id, policy);
  if (!ways.authenticator && !policy.required) return null;
  if (slot === null) throw fault(caller, "pending", "given when a second step applies");
  const now = tx.now();
  const id = await tx.insert("signInChallenges", {
    challengeId: slot.challengeId,
    userId: user._id,
    firstFactor,
    ...(firstFactor === "provider" ? { provider: profile.provider, providerUserId: profile.providerUserId } : {}),
    bindingHash: slot.bindingHash,
    attempts: 0,
    ...(slot.redirect === null ? {} : { redirect: slot.redirect }),
    setupOnly: !ways.authenticator && !ways.passkey,
    expiresAt: now + SIGN_IN_CHALLENGE_LIFETIME_MS,
    createdAt: now,
  });
  await ensureSignInChallengeSweep(tx);
  const row = await tx.get("signInChallenges", id);
  if (row === null) throw new Error(`${caller}: the new challenge cannot be read back`);
  return pendingOf(tx, row, user, policy);
}

/** The live row a cookie names, or why there is none: no row or an expired one, or another browser's binding. */
async function liveChallenge(tx: Transaction, challengeId: string, bindingHash: string): Promise<SignInChallengeDoc | typeof EXPIRED | typeof MISMATCH> {
  const [row] = await tx.query("signInChallenges", "by_challengeId", { eq: [challengeId], limit: 1 });
  if (row === undefined) return EXPIRED;
  // The binding first: another browser learns nothing, not even whether the row has expired.
  if (!sameHash(row.bindingHash, bindingHash)) return MISMATCH;
  if (tx.now() >= row.expiresAt) return EXPIRED;
  return row;
}

/**
 * The challenge the cookie names, read only (ARC-0116, ARC-0117): `found` with it as it is shown for a live row whose
 * binding matches and whose user may sign in; `mismatch` for another browser's; `expired` for anything else.
 */
export async function readSignInChallenge(tx: Transaction, challengeId: string, bindingHash: string): Promise<ReadSignInChallengeOutcome> {
  const caller = "readSignInChallenge";
  const id = requireChallengeId(challengeId, caller);
  const binding = requireBindingHash(bindingHash, caller);
  const policy = policyOf(tx, caller);
  const row = await liveChallenge(tx, id, binding);
  if (!("_id" in row)) return row;
  const user = await tx.get("users", row.userId);
  if (!usable(user)) return EXPIRED;
  return { outcome: "found", pending: await pendingOf(tx, row, user, policy) };
}

/** The proof, each member read once; a fault is a TypeError naming it. */
function readProof(proof: unknown, caller: string): SecondStepProof {
  if (proof === null || typeof proof !== "object") throw fault(caller, "proof", "a second-step proof");
  const source = proof as Record<string, unknown>;
  const method = source.method;
  const sealed = (value: unknown, name: string): string => {
    if (typeof value !== "string" || value.length === 0) throw fault(caller, name, "a sealed secret");
    return value;
  };
  const step = (value: unknown, name: string): number => {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw fault(caller, name, "a whole number from 0");
    return value;
  };
  const notify = (value: unknown): boolean => {
    if (typeof value !== "boolean") throw fault(caller, "proof.notify", "true or false");
    return value;
  };
  // The reseal is checked by the operation it is passed to; here it is only taken as null or an object.
  const reseal = (value: unknown): SecondFactorReseal | null => {
    if (value === undefined || value === null) return null;
    if (typeof value !== "object") throw fault(caller, "proof.reseal", "null or { expected, next }");
    return value as SecondFactorReseal;
  };
  if (method === "authenticator") {
    return {
      method,
      matchedSealed: sealed(source.matchedSealed, "proof.matchedSealed"),
      step: source.step === null ? null : step(source.step, "proof.step"),
      reseal: reseal(source.reseal),
    };
  }
  if (method === "backup_code") {
    const code = source.matchedSealedCode;
    if (code !== null) requireSealedCode(code, caller, "proof.matchedSealedCode");
    return { method, matchedSealedCode: code as string | null, notify: notify(source.notify), reseal: reseal(source.reseal) };
  }
  if (method === "passkey") {
    const assertion: PasskeyAssertion | null = source.assertion === null ? null : readAssertion(source.assertion, caller);
    return { method, assertion };
  }
  if (method === "set_up") {
    return {
      method,
      matchedSealed: sealed(source.matchedSealed, "proof.matchedSealed"),
      currentSealed: sealed(source.currentSealed, "proof.currentSealed"),
      step: step(source.step, "proof.step"),
      // Ten sealed codes of 95 characters each, by the one shared pattern (review 20 section 2).
      backupCodeHashes: requireSealedCodes(source.backupCodeHashes, caller, "proof.backupCodeHashes"),
      notify: notify(source.notify),
    };
  }
  throw fault(caller, "proof.method", "authenticator, backup_code, passkey or set_up");
}

/** The failure buckets, each member read once; hitRateLimit checks each one's members. */
function readBuckets(buckets: unknown, caller: string): readonly PasswordFailureBucket[] {
  if (!Array.isArray(buckets) || buckets.length === 0 || buckets.some((bucket) => bucket === null || typeof bucket !== "object")) {
    throw fault(caller, "failureBuckets", "a non-empty list of { key, limit, windowSeconds }");
  }
  return buckets.map(({ key, limit, windowSeconds }: PasswordFailureBucket) => ({ key, limit, windowSeconds }));
}

/**
 * A verified passkey assertion as the second step for `user` (ARC-0117, REQ-0183): the passkey must be that user's,
 * found by its credential hash; a user handle, when the browser sent one, must be their expected handle (ARC-0127); and the counter must move
 * forward. Then its counter, backup flags and lastUsedAt are written and true is returned; otherwise nothing is written.
 */
async function passkeyPasses(tx: Transaction, user: UserDoc, assertion: PasskeyAssertion): Promise<boolean> {
  const [passkey] = await tx.query("passkeys", "by_credentialIdHash", { eq: [assertion.credentialIdHash], limit: 1 });
  if (passkey === undefined || passkey.userId !== user._id) return false;
  // A handle, when the authenticator sent one, is the user's expected handle (ARC-0127); none is still accepted.
  if (assertion.userHandle !== null && assertion.userHandle !== expectedHandle(user)) return false;
  if (counterRegressed(passkey.signCount, assertion.signCount)) return false;
  await tx.patch("passkeys", passkey._id, passkeyUse(passkey, assertion, tx.now()));
  return true;
}

/**
 * The second step (ARC-0117, ARC-0118), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. A session with `newSessionId` already exists: `session_exists`, nothing written.
 * 3. The row by `challengeId`: none or expired is `expired`; another browser's binding is `mismatch`; nothing is written
 *    or counted on either.
 * 4. The user: banned, deleted or gone is `user_refused`, nothing written, as completeSignIn refuses one.
 * 5. A set-up proof for a row that asks to verify, or the reverse: `wrong_step`, nothing written.
 * 6. The proof, in this operation, so a code or backup code cannot pass twice: an authenticator code's step goes through
 *    acceptTotpStep, a backup code's hash through consumeBackupCode (which records backup_code_used and starts its notice
 *    with the codes left), a passkey assertion through the passkey rule, and set-up through confirmSecondFactor (which
 *    records second_factor_enabled and starts its notice); a refused set-up is `setup_refused`, nothing written.
 * 7. A wrong proof adds 1 to the row's attempts, the fifth deleting the row (`too_many_attempts`), and hits each failure
 *    bucket once: `wrong_code` with the wait of the first full bucket, or null.
 * 8. A right one deletes the row and makes the session as completeSignIn makes one (startSignedInSession): the session
 *    named in uat ended, onSignIn, the sign_in event. `signed_in`, with the redirect the row kept.
 */
export async function completeSignInChallenge(
  tx: Transaction,
  challengeId: string,
  bindingHash: string,
  proof: SecondStepProof,
  failureBuckets: readonly PasswordFailureBucket[],
  userAgent: string,
  replaced: ReplacedSession | null,
  newSessionId: string,
  newNonceHash: string,
): Promise<CompleteSignInChallengeOutcome> {
  const caller = "completeSignInChallenge";
  const id = requireChallengeId(challengeId, caller);
  const binding = requireBindingHash(bindingHash, caller);
  const given = readProof(proof, caller);
  const buckets = readBuckets(failureBuckets, caller);
  if (typeof userAgent !== "string") throw fault(caller, "userAgent", "a string");
  const toReplace = readReplaced(replaced, caller);
  if (typeof newSessionId !== "string" || newSessionId.length === 0) throw fault(caller, "newSessionId", "a non-empty string");
  if (typeof newNonceHash !== "string" || newNonceHash.length === 0) throw fault(caller, "newNonceHash", "a non-empty string");

  const [existingSession] = await tx.query("sessions", "by_sessionId", { eq: [newSessionId], limit: 1 });
  if (existingSession !== undefined) return { outcome: "session_exists" };
  const row = await liveChallenge(tx, id, binding);
  if (!("_id" in row)) return row;
  const user = await tx.get("users", row.userId);
  if (!usable(user)) return { outcome: "user_refused" };
  if ((given.method === "set_up") !== row.setupOnly) return WRONG_STEP;

  // `changed` (review 20 Q2): the stored text the route matched is no longer stored, so another write came in between;
  // it is passed back with nothing written and nothing counted, and the route reads again and retries once.
  let passed: boolean;
  switch (given.method) {
    case "authenticator": {
      const accepted = given.step === null ? null : await acceptTotpStep(tx, user._id, given.matchedSealed, given.step, given.reseal);
      if (accepted?.outcome === "changed") return CHANGED;
      passed = accepted?.outcome === "accepted";
      break;
    }
    case "backup_code": {
      // A code that matched none of the opened codes is a wrong attempt, counted as a wrong authenticator code is (R2).
      const used = given.matchedSealedCode === null ? null : await consumeBackupCode(tx, user._id, given.matchedSealedCode, given.notify, given.reseal);
      if (used?.outcome === "changed") return CHANGED;
      passed = used?.outcome === "used";
      break;
    }
    case "passkey":
      passed = given.assertion !== null && (await passkeyPasses(tx, user, given.assertion));
      break;
    case "set_up": {
      const confirmed = await confirmSecondFactor(tx, user._id, given.matchedSealed, given.currentSealed, given.step, given.backupCodeHashes, given.notify);
      if (confirmed.outcome === "changed") return CHANGED;
      if (confirmed.outcome !== "enabled") return { outcome: "setup_refused" };
      passed = true;
      break;
    }
  }

  if (!passed) {
    let retryAfterSeconds: number | null = null;
    for (const bucket of buckets) {
      const hit = await hitRateLimit(tx, bucket.key, bucket.limit, bucket.windowSeconds);
      if (hit.outcome === "rate_limited" && retryAfterSeconds === null) retryAfterSeconds = hit.retryAfterSeconds;
    }
    const attempts = row.attempts + 1;
    if (attempts >= SIGN_IN_CHALLENGE_ATTEMPTS) {
      await tx.delete("signInChallenges", row._id);
      return { outcome: "too_many_attempts" };
    }
    await tx.patch("signInChallenges", row._id, { attempts });
    return { outcome: "wrong_code", retryAfterSeconds };
  }

  await tx.delete("signInChallenges", row._id);
  const signedIn = await startSignedInSession(tx, user, toReplace, newSessionId, userAgent, newNonceHash, caller);
  return { ...signedIn, redirect: row.redirect ?? null };
}

/** Deletes the challenge the cookie names when its binding matches: `cancelled`; anything else is `not_found`. */
export async function cancelSignInChallenge(tx: Transaction, challengeId: string, bindingHash: string): Promise<CancelSignInChallengeOutcome> {
  const caller = "cancelSignInChallenge";
  const id = requireChallengeId(challengeId, caller);
  const binding = requireBindingHash(bindingHash, caller);
  const [row] = await tx.query("signInChallenges", "by_challengeId", { eq: [id], limit: 1 });
  if (row === undefined || !sameHash(row.bindingHash, binding)) return NOT_FOUND;
  await tx.delete("signInChallenges", row._id);
  return { outcome: "cancelled" };
}

/**
 * Makes sure one sweep of expired challenges is pending (ARC-0036's pattern): when the guard names a job that has not run
 * nothing is written; otherwise a sweep is scheduled for when the row just written expires.
 */
async function ensureSignInChallengeSweep(tx: Transaction): Promise<void> {
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [SIGN_IN_CHALLENGE_SWEEP_GUARD_KEY], limit: 1 });
  if (guard !== undefined && (await tx.jobPending(guard.jobId))) return;
  const jobId = await tx.schedule(SIGN_IN_CHALLENGE_LIFETIME_MS, { operation: "sweepSignInChallenges" });
  if (guard === undefined) await tx.insert("cleanupJobs", { key: SIGN_IN_CHALLENGE_SWEEP_GUARD_KEY, jobId });
  else await tx.patch("cleanupJobs", guard._id, { jobId });
}

/**
 * One run of the sweep (ARC-0116): deletes at most SIGN_IN_CHALLENGE_SWEEP_BATCH_SIZE rows whose expiresAt is at or before
 * now, found through signInChallenges.by_expiresAt. After a full batch the next run is scheduled at once (`more`);
 * otherwise, while a row remains, for when the earliest expires; with none left the guard record is cleared.
 */
export async function sweepSignInChallenges(tx: Transaction): Promise<SweepOutcome> {
  const now = tx.now();
  const expired = await tx.query("signInChallenges", "by_expiresAt", { lte: now, limit: SIGN_IN_CHALLENGE_SWEEP_BATCH_SIZE });
  for (const row of expired) await tx.delete("signInChallenges", row._id);
  const full = expired.length === SIGN_IN_CHALLENGE_SWEEP_BATCH_SIZE;
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [SIGN_IN_CHALLENGE_SWEEP_GUARD_KEY], limit: 1 });

  let delayMs: number | null = null;
  if (full) delayMs = 0;
  else {
    const [earliest] = await tx.query("signInChallenges", "by_expiresAt", { limit: 1 });
    if (earliest !== undefined) delayMs = Math.max(0, earliest.expiresAt - now);
  }

  if (delayMs === null) {
    if (guard !== undefined) await tx.delete("cleanupJobs", guard._id);
  } else {
    const jobId = await tx.schedule(delayMs, { operation: "sweepSignInChallenges" });
    if (guard === undefined) await tx.insert("cleanupJobs", { key: SIGN_IN_CHALLENGE_SWEEP_GUARD_KEY, jobId });
    else await tx.patch("cleanupJobs", guard._id, { jobId });
  }
  return { outcome: "swept", deleted: expired.length, more: full };
}
