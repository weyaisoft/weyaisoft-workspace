// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0013 REQ-0014 REQ-0019 REQ-0020 REQ-0052 REQ-0058 REQ-0068 REQ-0081 ARC-0005 ARC-0008 ARC-0009 ARC-0011 ARC-0013 ARC-0014 IMP-0008 IMP-0035
// The flow family 'signin' (ARC-0009, ARC-0008): completeSignIn, the one operation that turns a provider account into
// a session. The account is found by (provider, providerUserId) only, never by email or login (REQ-0014, REQ-0095):
// email is stored for display and read by no decision here. Everything
// runs in the caller's transaction, hooks included, so a hook that throws discards every write of the sign-in. The
// session named in uat is revoked only through matchRefresh on candidates whose MAC the route verified (REQ-0081):
// replaced on a live match, refresh_reuse on reuse, nothing otherwise. The sign_in_account key's subject is hashed by
// the caller, because a flow never hashes (ARC-0011). Every time is tx.now(). Nothing logs, and no error or event
// carries a profile field, a nonce hash or a candidate.

import type { CompleteSignInOutcome, IssuedSession, PendingSlot, ReplacedSession, SignInProfile } from "../operations.js";
import { emailVerifiedOf, searchForm, type FirstFactor, type SessionDoc, type UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import type { VerifiedCandidate } from "../verified-candidate.js";
import { matchRefresh } from "./match.js";
import { writeRevocation, writeSessionEvents } from "./purge.js";
import { hitRateLimit } from "./ratelimit.js";
import { createSession, revokeLiveSession } from "./session.js";
import { openSignInChallenge, readPendingSlot } from "./signin-challenge.js";
import { userUpdatedSlot } from "./webhook-slot.js";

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
  const email = source.email;
  const emailVerified = source.emailVerified;
  if (avatarUrl !== null && typeof avatarUrl !== "string") throw fault("profile.avatarUrl", "a string or null");
  if (email !== undefined && typeof email !== "string") throw fault("profile.email", "a string or absent");
  if (emailVerified !== undefined && typeof emailVerified !== "boolean") throw fault("profile.emailVerified", "true, false or absent");
  return {
    provider: requireNonEmptyString(provider, "profile.provider"),
    providerUserId: requireNonEmptyString(providerUserId, "profile.providerUserId"),
    login: requireString(login, "profile.login"),
    displayName: requireString(displayName, "profile.displayName"),
    avatarUrl,
    ...(email === undefined ? {} : { email }),
    ...(emailVerified === undefined ? {} : { emailVerified }),
  };
}

/** The account's display fields as a sign-in or a link writes them. */
export interface AccountDisplay {
  readonly login: string;
  readonly loginLower: string;
  readonly email: string | undefined;
  readonly emailLower: string | undefined;
  readonly emailVerified: boolean;
}

/**
 * The account fields a sign-in or a link writes, from the profile alone. The lowercase forms are made here, beside the
 * values they come from, and nowhere else. emailVerified is true only for the boolean true and only with an email to vouch
 * for. Nothing here is read to decide who the user is: that is (provider, providerUserId) alone (REQ-0014, REQ-0095).
 */
export function accountDisplay(given: SignInProfile): AccountDisplay {
  return {
    login: given.login,
    loginLower: searchForm(given.login),
    email: given.email,
    emailLower: given.email === undefined ? undefined : searchForm(given.email),
    emailVerified: given.email !== undefined && given.emailVerified === true,
  };
}

function readCandidates(candidates: unknown, caller: string): readonly VerifiedCandidate[] {
  const refuse = (): TypeError => new TypeError(`${caller}: replaced.candidates must be a list of verified candidates`);
  if (!Array.isArray(candidates)) throw refuse();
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
      throw refuse();
    }
  }
  return candidates as readonly VerifiedCandidate[];
}

/**
 * A sign-in's `replaced` argument, each member read once: null, or the session named in uat with the candidates the
 * route verified. Anything else is a TypeError naming the argument for `caller`. Shared by the two operations that
 * start a session, completeSignIn and passkeySignIn.
 */
export function readReplaced(replaced: unknown, caller: string): ReplacedSession | null {
  if (replaced === null) return null;
  if (typeof replaced !== "object") {
    throw new TypeError(`${caller}: replaced must be null or the session named in uat with its verified candidates`);
  }
  const source = replaced as Record<string, unknown>;
  const sessionId = source.sessionId;
  const candidates = source.candidates;
  if (typeof sessionId !== "string" || sessionId.length === 0) throw new TypeError(`${caller}: replaced.sessionId must be a non-empty string`);
  return { sessionId, candidates: readCandidates(candidates, caller) };
}

/** Revokes the live session a new sign-in replaces through writeRevocation, and records session_revoked as replaced. */
async function revokeReplaced(tx: Transaction, session: SessionDoc): Promise<void> {
  await writeRevocation(tx, session, "replaced", [{ type: "session_revoked", reason: "replaced" }]);
}

/**
 * The session named in uat, ended by a new sign-in (REQ-0081): matchRefresh once on its verified candidates; reuse
 * revokes it as refresh_reuse, a current or grace match revokes it as replaced, anything else revokes nothing.
 */
export async function endReplacedSession(tx: Transaction, toReplace: ReplacedSession | null): Promise<void> {
  if (toReplace === null) return;
  const match = await matchRefresh(tx, toReplace.sessionId, toReplace.candidates);
  if (match.outcome === "reuse") await revokeLiveSession(tx, match.session, "refresh_reuse");
  else if (match.outcome === "match") await revokeReplaced(tx, match.session);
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
 * 5. A new account: insert the user (displayName, or the login when displayName is empty, avatarUrl, empty
 *    metadata, the account's email) and the account (login, email and emailVerified with loginLower and emailLower
 *    beside them), then onUserCreated. An existing one: update the user's displayName (kept as stored when the
 *    profile's is empty) and avatarUrl, the account's login, email, emailVerified and their lowercase
 *    forms, and, when this account is the user's primary account, the user's email, where they differ; then
 *    onUserUpdated when any of them changed other than a lowercase form or an absent emailVerified filled in.
 * 6. The second step's decision (openSignInChallenge, ARC-0117): when one applies, the pending challenge is made from
 *    `pending` and the answer is `second_factor`, with no session, no revocation, no onSignIn and no sign_in event.
 * 7. `replaced` given: matchRefresh once on its session; reuse revokes it as refresh_reuse, a current or grace match
 *    revokes it as replaced, anything else revokes nothing.
 * 8. createSession with `newSessionId`, `userAgent` and `newNonceHash`; lastVerifiedAt stays unset.
 * 9. onSignIn with the user and the new session id, which can read the new session row.
 * 10. The sign_in event, with ids only.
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
  pending?: PendingSlot | null,
): Promise<CompleteSignInOutcome> {
  return signInWithProfile(tx, profile, accountSubject, userAgent, replaced, newSessionId, newNonceHash, pending, "provider");
}

/**
 * completeSignIn for a first factor of any kind: the email and password flows sign in through it with their own
 * `firstFactor`, so every first factor meets the one decision of step 6. `newUser`, used only when this sign-in makes
 * the user, adds fields to the new user row before onUserCreated runs: a password sign-up's username, which the caller
 * has found free in this same operation (review 18 section 5, ARC-0137).
 */
export async function signInWithProfile(
  tx: Transaction,
  profile: SignInProfile,
  accountSubject: string,
  userAgent: string,
  replaced: ReplacedSession | null,
  newSessionId: string,
  newNonceHash: string,
  pending: PendingSlot | null | undefined,
  firstFactor: FirstFactor,
  newUser: { readonly username?: string } = {},
): Promise<CompleteSignInOutcome> {
  const given = readProfile(profile);
  const subject = requireNonEmptyString(accountSubject, "accountSubject");
  const agent = requireString(userAgent, "userAgent");
  const toReplace = readReplaced(replaced, "completeSignIn");
  const sessionId = requireNonEmptyString(newSessionId, "newSessionId");
  const nonceHash = requireNonEmptyString(newNonceHash, "newNonceHash");
  const slot = readPendingSlot(pending, "completeSignIn");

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
  const display = accountDisplay(given);
  let user: UserDoc;
  if (account === undefined || known === null) {
    // A new user's only account is its primary account, so the user's email is this account's.
    const userId = await tx.insert("users", {
      displayName: given.displayName === "" ? given.login : given.displayName,
      avatarUrl: given.avatarUrl,
      createdAt: now,
      updatedAt: now,
      publicMetadata: {},
      privateMetadata: {},
      ...(display.email === undefined ? {} : { email: display.email }),
      ...(newUser.username === undefined ? {} : { username: newUser.username }),
    });
    await tx.insert("accounts", {
      userId,
      provider: given.provider,
      providerUserId: given.providerUserId,
      linkedAt: now,
      login: display.login,
      loginLower: display.loginLower,
      ...(display.email === undefined ? {} : { email: display.email, emailLower: display.emailLower }),
      emailVerified: display.emailVerified,
    });
    user = await readUser(tx, userId);
    await tx.hooks.onUserCreated?.({ user });
  } else {
    // The account's display fields: each one that differs is written, the lowercase forms included, so an account
    // written before they existed gets them now. A change that only fills in a lowercase form or an absent
    // emailVerified is not a change the app sees, so it calls no hook.
    const accountPatch: Partial<AccountDisplay> = {};
    for (const field of ["login", "loginLower", "email", "emailLower", "emailVerified"] as const) {
      if (account[field] !== display[field]) (accountPatch as Record<string, unknown>)[field] = display[field];
    }
    const accountChanged = account.login !== display.login || account.email !== display.email || emailVerifiedOf(account) !== display.emailVerified;
    if (Object.keys(accountPatch).length > 0) await tx.patch("accounts", account._id, accountPatch);
    // users.email follows the primary account, the earliest linked: a sign-in through another account leaves it alone.
    // The user's own accounts are read by its id only when the email would change.
    let emailFollows = false;
    if (known.email !== display.email) {
      const [primary] = await tx.query("accounts", "by_userId", { eq: [known._id], limit: 1 });
      emailFollows = primary?._id === account._id;
    }
    // A profile with no name of its own leaves the stored name as it is.
    const displayName = given.displayName === "" ? known.displayName : given.displayName;
    const userChanged = known.displayName !== displayName || known.avatarUrl !== given.avatarUrl || emailFollows;
    if (userChanged) {
      await tx.patch("users", known._id, {
        displayName,
        avatarUrl: given.avatarUrl,
        updatedAt: now,
        ...(emailFollows ? { email: display.email } : {}),
      });
    }
    user = userChanged ? await readUser(tx, known._id) : known;
    if (userChanged || accountChanged) {
      await tx.hooks.onUserUpdated?.({ user });
      await userUpdatedSlot(tx, "completeSignIn", user._id);
    }
  }

  // The one decision every first factor's sign-in goes through (ARC-0117): a second step that applies makes the pending
  // challenge instead of the session, and nothing below runs until the step is passed.
  const challenge = await openSignInChallenge(tx, user, firstFactor, given, slot, "completeSignIn");
  if (challenge !== null) return { outcome: "second_factor", pending: challenge };

  return startSignedInSession(tx, user, toReplace, sessionId, agent, nonceHash, "completeSignIn");
}

/**
 * The end of every sign-in, from completeSignIn's step 6 on (ARC-0009): the session named in uat, when given, is ended by
 * matchRefresh; the session is created with lastVerifiedAt unset; onSignIn runs with the user and the new session id;
 * the sign_in event is written with ids only. Shared by completeSignIn and the completed second step, so the session a
 * second step makes is made exactly as the first factor would have made it.
 */
export async function startSignedInSession(
  tx: Transaction,
  user: UserDoc,
  toReplace: ReplacedSession | null,
  sessionId: string,
  agent: string,
  nonceHash: string,
  caller: string,
): Promise<{ readonly outcome: "signed_in" } & IssuedSession<0>> {
  await endReplacedSession(tx, toReplace);

  const created = await createSession(tx, { sessionId, userId: user._id, userAgent: agent, nonceHash });
  // The id was free at the start of this operation, which runs alone, so this means the adapter is broken. Throwing
  // discards every write above rather than committing a sign-in without its session.
  if (created.outcome !== "created") throw new Error(`${caller}: the new session id was taken during the operation`);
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
