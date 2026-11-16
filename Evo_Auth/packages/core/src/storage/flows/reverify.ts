// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0020 REQ-0058 REQ-0065 REQ-0068 REQ-0081 ARC-0005 ARC-0008 ARC-0014 ARC-0037 IMP-0008 IMP-0036
// The flow family 'reverify' (ARC-0037): the two storage operations of reverification before account deletion.
// reverifyStart is reverify start's revoking read: it classifies the verified candidates with matchRefresh, once,
// accepts a current or grace match with nothing written, and revokes the session on reuse through the session
// family's one revocation writer. reverifyWithPasskey, reverifyWithPassword and reverifyWithCode are the passkey's and
// the email routes' (review 15 section 5, the five points found while the screens of gap 1 were drawn, point 1), and end
// with the same stamp. reverify is the callback's change: it stamps lastVerifiedAt and lastActiveAt on the
// existing session only when the session is live and the provider account is already linked to the session's user,
// and records reverified in the same operation. Neither rotates, issues, creates or replaces anything, and neither
// consults a limiter. Every time is tx.now(). Nothing logs, and no error or event carries a nonce hash, a token, a
// candidate or a provider value.
//
// While secondFactor.enabled is on, a user with a second factor (a confirmed authenticator, ARC-0120) confirms identity
// only by a passkey, an authenticator code or a backup code (reverifyWithSecondFactor, which takes the last two):
// reverifyStart, reverify, reverifyWithPassword and reverifyWithCode refuse them with nothing written, each in its own
// operation, so a factor confirmed in between cannot be slipped past. With the setting off a leftover factor restricts
// nothing (review 16 section 17 point 13).

import type {
  EmailCodeProof,
  PasskeyAssertion,
  ProviderAccount,
  ReverifyByEmailOutcome,
  ReverifyOutcome,
  ReverifyStartOutcome,
  ReverifyWithPasskeyOutcome,
  ReverifyWithSecondFactorOutcome,
  SecondFactorProof,
  SecondFactorReseal,
} from "../operations.js";
import type { SessionDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import type { VerifiedCandidate } from "../verified-candidate.js";
import { EMAIL_PROVIDER, provenChallenge, readProof } from "./email.js";
import { matchRefresh, sessionIsLive } from "./match.js";
import { counterRegressed, expectedHandle, passkeyUse, readAssertion } from "./passkey.js";
import { writeSessionEvents } from "./purge.js";
import { acceptTotpStep, confirmsOnlyBySecondFactor, consumeBackupCode } from "./second-factor.js";
import { revokeLiveSession } from "./session.js";

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function requireNonEmptyString(value: unknown, caller: string, name: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`${caller}: ${name} must be a non-empty string`);
}

export function requireCandidates(candidates: unknown, caller: string): asserts candidates is readonly VerifiedCandidate[] {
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
 * When the session's user last signed in at a provider: the later of the session's createdAt and its lastVerifiedAt,
 * which only reverify sets. The hub's codes carry it as authTime (ARC-0052).
 */
export function lastSignInAt(session: SessionDoc): number {
  return Math.max(session.createdAt, session.lastVerifiedAt ?? session.createdAt);
}

/**
 * Reverify start's read (ARC-0037, ARC-0008): one serializable operation over the session named in uat and the
 * candidates the route handler verified. One matchRefresh call; a current or grace match is `accepted` and writes
 * nothing; reuse, even beside a live token, revokes the session as refresh_reuse, records refresh_reuse and
 * session_revoked and returns `reuse` without throwing so the revocation commits; no session, a session that is not
 * live, no candidate, or only newer generations is `refused` with nothing written. Rotates nothing, issues nothing and
 * counts no bucket.
 */
export async function reverifyStart(
  tx: Transaction,
  sessionId: string,
  candidates: readonly VerifiedCandidate[],
): Promise<ReverifyStartOutcome> {
  requireNonEmptyString(sessionId, "reverifyStart", "sessionId");
  requireCandidates(candidates, "reverifyStart");

  const match = await matchRefresh(tx, sessionId, candidates);
  if (match.outcome === "reuse") {
    await revokeLiveSession(tx, match.session, "refresh_reuse");
    return { outcome: "reuse" };
  }
  if (match.outcome === "match") {
    // A provider is weaker than signing in for a user with a second factor while the setting is on (ARC-0120): refused,
    // nothing written.
    return (await confirmsOnlyBySecondFactor(tx, match.session.userId, "reverifyStart")) ? { outcome: "refused" } : { outcome: "accepted" };
  }
  return { outcome: "refused" };
}

/**
 * The one write that stamps a reverification (ARC-0037): lastVerifiedAt and lastActiveAt become `now` and reverified is
 * recorded with the session's user and id, raising eventsUntil and, when needed, purgeAt. Every reverify operation ends
 * with it, so this file holds the only code that sets lastVerifiedAt.
 */
async function stampReverified(tx: Transaction, session: SessionDoc, now: number): Promise<void> {
  await writeSessionEvents(tx, session, [{ type: "reverified" }], { lastVerifiedAt: now, lastActiveAt: now });
}

/**
 * The reverification callback's change (ARC-0037, REQ-0065): reads the session by its id and its user and applies
 * sessionIsLive, then reads the provider account {provider, providerUserId} through by_provider_providerUserId, which
 * must exist and belong to the session's user. Only then lastVerifiedAt and lastActiveAt become tx.now() and
 * reverified is recorded with the user id and session id. Every other case is `refused` with nothing written, and the
 * outcome never says which check failed. No other field of the session changes, except that the event raises
 * eventsUntil and, when needed, purgeAt; no session is created, replaced or
 * revoked; nothing is issued. This is the only code that sets lastVerifiedAt.
 */
export async function reverify(tx: Transaction, sessionId: string, account: ProviderAccount): Promise<ReverifyOutcome> {
  requireNonEmptyString(sessionId, "reverify", "sessionId");
  if (account === null || typeof account !== "object") throw new TypeError("reverify: account must be an object");
  // Each field is read once, so the checked value is the one queried.
  const provider: unknown = account.provider;
  const providerUserId: unknown = account.providerUserId;
  requireNonEmptyString(provider, "reverify", "account.provider");
  requireNonEmptyString(providerUserId, "reverify", "account.providerUserId");

  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return { outcome: "refused" };
  const user = await tx.get("users", session.userId);
  const now = tx.now();
  if (!sessionIsLive(user, session, now)) return { outcome: "refused" };

  const [linked] = await tx.query("accounts", "by_provider_providerUserId", { eq: [provider, providerUserId], limit: 1 });
  if (linked === undefined || linked.userId !== session.userId) return { outcome: "refused" };
  if (await confirmsOnlyBySecondFactor(tx, session.userId, "reverify")) return { outcome: "refused" };

  await stampReverified(tx, session, now);
  return { outcome: "reverified" };
}

/**
 * The passkey reverify route's change (ARC-0077, REQ-0130), after the route verified the assertion against the key
 * getPasskeyByCredentialHash read:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The session by its id and its user; a missing session, or one sessionIsLive refuses (revoked, expired, its user
 *    banned, deleted or revoked-all), is `refused`.
 * 3. The passkey by credentialIdHash must exist and belong to the session's user, and a user handle, when the
 *    authenticator returned one, must be that user's id; otherwise `refused`.
 * 4. The counter rule: `counter_regressed` when the stored counter is non-zero and the returned one, 0 included, is not
 *    greater.
 * 5. The passkey's counter, backup flags and lastUsedAt are written, then the session is stamped through the same write
 *    reverify makes. Nothing else changes; no session is created, replaced or revoked; nothing is issued.
 * Every answer but `reverified` writes nothing, and none says which check failed beyond the counter.
 */
export async function reverifyWithPasskey(tx: Transaction, sessionId: string, assertion: PasskeyAssertion): Promise<ReverifyWithPasskeyOutcome> {
  requireNonEmptyString(sessionId, "reverifyWithPasskey", "sessionId");
  const given = readAssertion(assertion, "reverifyWithPasskey");

  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return { outcome: "refused" };
  const user = await tx.get("users", session.userId);
  const now = tx.now();
  if (!sessionIsLive(user, session, now)) return { outcome: "refused" };

  const [passkey] = await tx.query("passkeys", "by_credentialIdHash", { eq: [given.credentialIdHash], limit: 1 });
  if (passkey === undefined || passkey.userId !== session.userId) return { outcome: "refused" };
  // A handle, when the authenticator sent one, is the owner's expected handle (ARC-0127); none is still accepted.
  if (given.userHandle !== null && (user === null || given.userHandle !== expectedHandle(user))) return { outcome: "refused" };
  if (counterRegressed(passkey.signCount, given.signCount)) return { outcome: "counter_regressed" };

  await tx.patch("passkeys", passkey._id, passkeyUse(passkey, given, now));
  await stampReverified(tx, session, now);
  return { outcome: "reverified" };
}

const REFUSED = Object.freeze({ outcome: "refused" } as const);

/** The live session with that id and its user, or null. */
async function liveSessionOf(tx: Transaction, sessionId: string, now: number): Promise<SessionDoc | null> {
  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return null;
  const user = await tx.get("users", session.userId);
  return sessionIsLive(user, session, now) ? session : null;
}

/**
 * The password reverify route's change (review 15 section 5, the five points, point 1), after the route verified the
 * password outside storage against the hash readPassword gave:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The session by its id and its user; a missing session, or one sessionIsLive refuses, is `refused`.
 * 3. A user with a second factor, while secondFactor.enabled is on, is `refused` (ARC-0120). The account `accountId`
 *    must be the session user's email account, and its password still `verifiedHash` and not off; otherwise `refused`.
 *    A turned-off password never confirms anyone.
 * 4. The password's failure count goes back to 0, as after a right password at sign-in, and the session is stamped
 *    through the same write reverify makes.
 * Every answer but `reverified` writes nothing.
 */
export async function reverifyWithPassword(tx: Transaction, sessionId: string, accountId: string, verifiedHash: string): Promise<ReverifyByEmailOutcome> {
  const caller = "reverifyWithPassword";
  requireNonEmptyString(sessionId, caller, "sessionId");
  requireNonEmptyString(accountId, caller, "accountId");
  requireNonEmptyString(verifiedHash, caller, "verifiedHash");
  const now = tx.now();
  const session = await liveSessionOf(tx, sessionId, now);
  if (session === null || (await confirmsOnlyBySecondFactor(tx, session.userId, caller))) return REFUSED;
  const account = await tx.get("accounts", accountId);
  if (account === null || account.provider !== EMAIL_PROVIDER || account.userId !== session.userId) return REFUSED;
  const [password] = await tx.query("passwords", "by_accountId", { eq: [account._id], limit: 1 });
  if (password === undefined || password.hash !== verifiedHash || password.disabledAt !== undefined) return REFUSED;
  if (password.failedCount !== 0) await tx.patch("passwords", password._id, { failedCount: 0 });
  await stampReverified(tx, session, now);
  return { outcome: "reverified" };
}

/**
 * The email code reverify change (review 15 section 5, the five points, point 1), for POST /email/reverify/verify (the
 * third security review, point 2), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The session by its id and its user; a missing session, or one sessionIsLive refuses, is `refused`.
 * 3. A user with a second factor, while secondFactor.enabled is on, is `refused` (ARC-0120). The challenge the proof
 *    names must be a reverify challenge of this session's user, started by this very session; otherwise `refused`
 *    before the code is compared, so it counts no try.
 * 4. The code (provenChallenge): a wrong code counts and the fifth deletes the challenge.
 * 5. The challenge's address must still be the user's email account; otherwise `refused`.
 * 6. The challenge is deleted, so the code works once, and the session is stamped through the same write reverify makes.
 */
export async function reverifyWithCode(tx: Transaction, proof: EmailCodeProof, sessionId: string): Promise<ReverifyByEmailOutcome> {
  const caller = "reverifyWithCode";
  const given = readProof(proof, caller);
  if (given.kind !== "code") throw new TypeError(`${caller}: proof.kind must be code`);
  requireNonEmptyString(sessionId, caller, "sessionId");
  const now = tx.now();
  const session = await liveSessionOf(tx, sessionId, now);
  // A user with a second factor, while the setting is on, is refused before the code is compared, so the challenge counts
  // no try (ARC-0120).
  if (session === null || (await confirmsOnlyBySecondFactor(tx, session.userId, caller))) return REFUSED;
  const named = await tx.get("emailChallenges", given.challengeId);
  if (named === null || named.purpose !== "reverify" || named.userId !== session.userId || named.sessionId !== session.sessionId) return REFUSED;
  const proven = await provenChallenge(tx, { ...given, purposes: ["reverify"] }, now);
  if (!("_id" in proven)) return REFUSED;
  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [EMAIL_PROVIDER, proven.emailLower], limit: 1 });
  if (account === undefined || account.userId !== session.userId) return REFUSED;
  await tx.delete("emailChallenges", proven._id);
  await stampReverified(tx, session, now);
  return { outcome: "reverified" };
}

/** The proof of reverifyWithSecondFactor, each member read once; a fault is a TypeError naming the member, never a value. */
function readSecondFactorProof(proof: unknown, caller: string): SecondFactorProof {
  if (proof === null || typeof proof !== "object") throw new TypeError(`${caller}: proof must be an object`);
  const source = proof as Record<string, unknown>;
  const method: unknown = source.method;
  // The reseal is checked by acceptTotpStep or consumeBackupCode; here it is only taken as null or an object.
  const reseal: unknown = source.reseal ?? null;
  if (reseal !== null && typeof reseal !== "object") throw new TypeError(`${caller}: proof.reseal must be null or { expected, next }`);
  if (method === "authenticator") {
    const matchedSealed: unknown = source.matchedSealed;
    const step: unknown = source.step;
    requireNonEmptyString(matchedSealed, caller, "proof.matchedSealed");
    if (typeof step !== "number" || !Number.isSafeInteger(step) || step < 0) throw new TypeError(`${caller}: proof.step must be a whole number of 0 or more`);
    return { method, matchedSealed, step, reseal: reseal as SecondFactorReseal | null };
  }
  if (method === "backup_code") {
    const matchedSealedCode: unknown = source.matchedSealedCode;
    requireNonEmptyString(matchedSealedCode, caller, "proof.matchedSealedCode");
    return { method, matchedSealedCode, reseal: reseal as SecondFactorReseal | null };
  }
  throw new TypeError(`${caller}: proof.method must be authenticator or backup_code`);
}

/**
 * POST /second-factor/reverify's change (ARC-0120, REQ-0186), after the route matched the code outside storage, as one
 * operation:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The session by its id and its user; a missing session, or one sessionIsLive refuses, is `refused`.
 * 3. The proof for the session's user: the authenticator's step through acceptTotpStep, which takes a step of the
 *    confirmed secret once and never an earlier one, or the backup code through consumeBackupCode, which uses it up,
 *    records backup_code_used and, when `notify` is true, starts its notice; either writes the proof's reseal while the
 *    row is as the route read it (review 20 Q8). `changed` from either (the matched text is no longer stored, review 20
 *    Q2) is `changed`, nothing written, and the route reads again and retries once; a refusal of either is `refused`.
 * 4. The session is stamped through the same write reverify makes.
 * Every answer but `reverified` writes nothing, so a code that confirms identity is single use exactly as at sign-in.
 */
export async function reverifyWithSecondFactor(tx: Transaction, sessionId: string, proof: SecondFactorProof, notify: boolean): Promise<ReverifyWithSecondFactorOutcome> {
  const caller = "reverifyWithSecondFactor";
  requireNonEmptyString(sessionId, caller, "sessionId");
  const given = readSecondFactorProof(proof, caller);
  if (typeof notify !== "boolean") throw new TypeError(`${caller}: notify must be true or false`);
  const now = tx.now();
  const session = await liveSessionOf(tx, sessionId, now);
  if (session === null) return REFUSED;
  const used =
    given.method === "authenticator"
      ? (await acceptTotpStep(tx, session.userId, given.matchedSealed, given.step, given.reseal)).outcome
      : (await consumeBackupCode(tx, session.userId, given.matchedSealedCode, notify, given.reseal)).outcome;
  if (used === "changed") return { outcome: "changed" };
  if (used !== "accepted" && used !== "used") return REFUSED;
  await stampReverified(tx, session, now);
  return { outcome: "reverified" };
}
