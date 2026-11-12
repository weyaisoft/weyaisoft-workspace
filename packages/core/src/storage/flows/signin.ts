// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0013 REQ-0014 REQ-0019 REQ-0020 REQ-0052 REQ-0058 REQ-0068 REQ-0081 ARC-0005 ARC-0008 ARC-0009 ARC-0011 ARC-0013 ARC-0014 IMP-0008 IMP-0035
// The flow family 'signin' (ARC-0009, ARC-0008): completeSignIn, the one operation that turns a provider account into
// a session. The account is found by (provider, providerUserId) only, never by email or login (REQ-0014). Everything
// runs in the caller's transaction, hooks included, so a hook that throws discards every write of the sign-in. The
// session named in uat is revoked only through matchRefresh on candidates whose MAC the route verified (REQ-0081):
// replaced on a live match, refresh_reuse on reuse, nothing otherwise. The sign_in_account key's subject is hashed by
// the caller, because a flow never hashes (ARC-0011). Every time is tx.now(). Nothing logs, and no error or event
// carries a profile field, a nonce hash or a candidate.

import type { CompleteSignInOutcome, ReplacedSession, SignInProfile } from "../operations.js";
import type { SessionDoc, UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import type { VerifiedCandidate } from "../verified-candidate.js";
import { recordEvent } from "./audit.js";
import { matchRefresh } from "./match.js";
import { writeRevocation } from "./purge.js";
import { hitRateLimit } from "./ratelimit.js";
import { createSession, revokeLiveSession } from "./session.js";

/** The rate-limit bucket counted for each admitted sign-in of one provider account (ARC-0011). */
export const SIGN_IN_ACCOUNT_BUCKET = "sign_in_account";

/**
 * The limiter key of a provider account's sign-in bucket, in the `<bucket>:<subject>` form of the rate-limit module's
 * bucketKey, which this storage file may not import. `subject` is the caller's hash of `provider:providerUserId`.
 */
export function signInAccountKey(subject: string): string {
  return `${SIGN_IN_ACCOUNT_BUCKET}:${subject}`;
}

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function fault(name: string, rule: string): TypeError {
  return new TypeError(`completeSignIn: ${name} must be ${rule}`);
}

function requireNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw fault(name, "a non-empty string");
  return value;
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string") throw fault(name, "a string");
  return value;
}

/** Reads each profile field once, so the value checked is the value stored. */
function readProfile(profile: unknown): SignInProfile {
  if (profile === null || typeof profile !== "object") throw fault("profile", "an object");
  const source = profile as Record<string, unknown>;
  const provider = source.provider;
  const providerUserId = source.providerUserId;
  const login = source.login;
  const displayName = source.displayName;
  const avatarUrl = source.avatarUrl;
  if (avatarUrl !== null && typeof avatarUrl !== "string") throw fault("profile.avatarUrl", "a string or null");
  return {
    provider: requireNonEmptyString(provider, "profile.provider"),
    providerUserId: requireNonEmptyString(providerUserId, "profile.providerUserId"),
    login: requireString(login, "profile.login"),
    displayName: requireString(displayName, "profile.displayName"),
    avatarUrl,
  };
}

function readCandidates(candidates: unknown): readonly VerifiedCandidate[] {
  if (!Array.isArray(candidates)) throw fault("replaced.candidates", "a list of verified candidates");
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
      throw fault("replaced.candidates", "a list of verified candidates");
    }
  }
  return candidates as readonly VerifiedCandidate[];
}

function readReplaced(replaced: unknown): ReplacedSession | null {
  if (replaced === null) return null;
  if (typeof replaced !== "object") throw fault("replaced", "null or the session named in uat with its verified candidates");
  const source = replaced as Record<string, unknown>;
  const sessionId = source.sessionId;
  const candidates = source.candidates;
  return { sessionId: requireNonEmptyString(sessionId, "replaced.sessionId"), candidates: readCandidates(candidates) };
}

/** Revokes the live session a new sign-in replaces through writeRevocation, and records session_revoked as replaced. */
async function revokeReplaced(tx: Transaction, session: SessionDoc): Promise<void> {
  await writeRevocation(tx, session, "replaced");
  await recordEvent(tx, { type: "session_revoked", reason: "replaced", userId: session.userId, sessionId: session.sessionId });
}

async function readUser(tx: Transaction, userId: string): Promise<UserDoc> {
  const user = await tx.get("users", userId);
  if (user === null) throw new Error("completeSignIn: the user row cannot be read back");
  return user;
}

/**
 * Completes a sign-in (ARC-0009, ARC-0008), as one operation, in this order:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. A session with `newSessionId` already exists: `session_exists`, nothing written.
 * 3. The account is read by (provider, providerUserId) only. An existing account whose user row is missing, banned or
 *    deleted: `user_refused`, nothing written.
 * 4. One hit on `sign_in_account:<accountSubject>` with the transaction's sign_in_account limit; a refusal is
 *    `rate_limited` with the seconds to wait, nothing else written.
 * 5. A new account: insert the user (displayName, avatarUrl, empty metadata) and the account, then onUserCreated. An
 *    existing one: update the user's displayName and avatarUrl and the account's login where they differ, then
 *    onUserUpdated when any of them changed.
 * 6. `replaced` given: matchRefresh once on its session; reuse revokes it as refresh_reuse, a current or grace match
 *    revokes it as replaced, anything else revokes nothing.
 * 7. createSession with `newSessionId`, `userAgent` and `newNonceHash`; lastVerifiedAt stays unset.
 * 8. onSignIn with the user and the new session id, which can read the new session row.
 * 9. The sign_in event, with ids only.
 * Returns the session id, generation 0 and the claim inputs from the stored user and session rows.
 */
export async function completeSignIn(
  tx: Transaction,
  profile: SignInProfile,
  accountSubject: string,
  userAgent: string,
  replaced: ReplacedSession | null,
  newSessionId: string,
  newNonceHash: string,
): Promise<CompleteSignInOutcome> {
  const given = readProfile(profile);
  const subject = requireNonEmptyString(accountSubject, "accountSubject");
  const agent = requireString(userAgent, "userAgent");
  const toReplace = readReplaced(replaced);
  const sessionId = requireNonEmptyString(newSessionId, "newSessionId");
  const nonceHash = requireNonEmptyString(newNonceHash, "newNonceHash");

  // Checked first, so a refusal leaves no account, user, bucket count or revocation behind.
  const [existingSession] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (existingSession !== undefined) return { outcome: "session_exists" };

  const [account] = await tx.query("accounts", "by_provider_providerUserId", { eq: [given.provider, given.providerUserId], limit: 1 });
  let known: UserDoc | null = null;
  if (account !== undefined) {
    known = await tx.get("users", account.userId);
    if (known === null || known.bannedAt !== undefined || known.deletedAt !== undefined) return { outcome: "user_refused" };
  }

  const { limit, windowSeconds } = tx.settings.signInAccountLimit;
  const bucket = await hitRateLimit(tx, signInAccountKey(subject), limit, windowSeconds);
  if (bucket.outcome === "rate_limited") return { outcome: "rate_limited", retryAfterSeconds: bucket.retryAfterSeconds };

  const now = tx.now();
  let user: UserDoc;
  if (account === undefined || known === null) {
    const userId = await tx.insert("users", {
      displayName: given.displayName,
      avatarUrl: given.avatarUrl,
      createdAt: now,
      updatedAt: now,
      publicMetadata: {},
      privateMetadata: {},
    });
    await tx.insert("accounts", {
      userId,
      provider: given.provider,
      providerUserId: given.providerUserId,
      login: given.login,
      linkedAt: now,
    });
    user = await readUser(tx, userId);
    await tx.hooks.onUserCreated?.({ user });
  } else {
    const userChanged = known.displayName !== given.displayName || known.avatarUrl !== given.avatarUrl;
    const loginChanged = account.login !== given.login;
    if (userChanged) {
      await tx.patch("users", known._id, { displayName: given.displayName, avatarUrl: given.avatarUrl, updatedAt: now });
    }
    if (loginChanged) await tx.patch("accounts", account._id, { login: given.login });
    user = userChanged ? await readUser(tx, known._id) : known;
    if (userChanged || loginChanged) await tx.hooks.onUserUpdated?.({ user });
  }

  if (toReplace !== null) {
    const match = await matchRefresh(tx, toReplace.sessionId, toReplace.candidates);
    if (match.outcome === "reuse") await revokeLiveSession(tx, match.session, "refresh_reuse");
    else if (match.outcome === "match") await revokeReplaced(tx, match.session);
  }

  const created = await createSession(tx, { sessionId, userId: user._id, userAgent: agent, nonceHash });
  // The id was free at the start of this operation, which runs alone, so this means the adapter is broken. Throwing
  // discards every write above rather than committing a sign-in without its session.
  if (created.outcome !== "created") throw new Error("completeSignIn: the new session id was taken during the operation");
  const session = created.session;

  await tx.hooks.onSignIn?.({ user, sessionId: session.sessionId });
  await recordEvent(tx, { type: "sign_in", userId: user._id, sessionId: session.sessionId });

  return {
    outcome: "signed_in",
    sessionId: session.sessionId,
    generation: 0,
    userId: user._id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    expiresAt: session.expiresAt,
    createdAt: session.createdAt,
  };
}
