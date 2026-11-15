// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0014 REQ-0020 REQ-0044 REQ-0065 REQ-0095 REQ-0096 ARC-0005 ARC-0008 ARC-0014 ARC-0037 ARC-0044 ARC-0048 IMP-0063
// The flow family 'link' (ARC-0048, REQ-0096): the two storage operations of explicit account linking. linkAccount is
// the link callback's change: it attaches a provider account to the user of the session sealed in the attempt, only
// while that session is live, its user neither banned nor deleted, and its last reverification still recent; it never
// creates, replaces, rotates or revokes a session, and it clears lastVerifiedAt, so one reverification covers one link.
// unlinkAccount removes one of a user's accounts while another account or a passkey remains (ARC-0077), ends the user's
// other sessions in the same operation, keeping the caller's (review 14 section 16.2), and recomputes
// users.email from the primary account, the earliest linked one that remains, removing it when none does (ARC-0044). An account is found by (provider, providerUserId) only:
// nothing here reads an email, a login or a lowercase form to decide anything (REQ-0095). Each change records its
// event, account_linked or account_unlinked, in the same operation, with the user, the provider and providerUserId and
// no session id; a link that changes nothing records nothing. Every time is tx.now(). Nothing logs, and no error
// quotes a value.

import type { LinkAccountOutcome, ProviderAccount, SignInProfile, UnlinkAccountOutcome } from "../operations.js";
import type { Transaction } from "../transaction.js";
import { recordEvent } from "./audit.js";
import { sessionIsLive } from "./match.js";
import { revokeForRemovedCredential } from "./revoke.js";
import { leavesAWayIn } from "./ways-in.js";
import { accountDisplay } from "./signin.js";
import { userUpdatedSlot } from "./webhook-slot.js";

/** The most of a user's accounts a link reads: one per provider, far above any real config. */
export const LINK_ACCOUNTS_LIMIT = 100;

const PROVIDER_ID = /^[a-z][a-z0-9]{1,31}$/;
const MAX_PROVIDER_USER_ID_LENGTH = 255;

const REFUSED: LinkAccountOutcome = Object.freeze({ outcome: "refused" });

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function fault(caller: string, name: string, rule: string): TypeError {
  return new TypeError(`${caller}: ${name} must be ${rule}`);
}

function requireNonEmptyString(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw fault(caller, name, "a non-empty string");
  return value;
}

/** The provider account's two fields, read once each and held to the bounds an event records (ARC-0048). */
function readAccount(account: unknown, caller: string, name: string): ProviderAccount {
  if (account === null || typeof account !== "object") throw fault(caller, name, "an object");
  const provider: unknown = (account as Record<string, unknown>).provider;
  const providerUserId: unknown = (account as Record<string, unknown>).providerUserId;
  if (typeof provider !== "string" || !PROVIDER_ID.test(provider)) throw fault(caller, `${name}.provider`, "a provider id");
  if (typeof providerUserId !== "string" || providerUserId.length === 0 || providerUserId.length > MAX_PROVIDER_USER_ID_LENGTH) {
    throw fault(caller, `${name}.providerUserId`, `text of 1 to ${MAX_PROVIDER_USER_ID_LENGTH} characters`);
  }
  return { provider, providerUserId };
}

/** The link's profile, each field read once, so the value checked is the value stored. */
function readLinkProfile(profile: unknown): SignInProfile {
  const { provider, providerUserId } = readAccount(profile, "linkAccount", "profile");
  const source = profile as Record<string, unknown>;
  const login = source.login;
  const displayName = source.displayName;
  const avatarUrl = source.avatarUrl;
  const email = source.email;
  const emailVerified = source.emailVerified;
  if (typeof login !== "string") throw fault("linkAccount", "profile.login", "a string");
  if (typeof displayName !== "string") throw fault("linkAccount", "profile.displayName", "a string");
  if (avatarUrl !== null && typeof avatarUrl !== "string") throw fault("linkAccount", "profile.avatarUrl", "a string or null");
  if (email !== undefined && typeof email !== "string") throw fault("linkAccount", "profile.email", "a string or absent");
  if (emailVerified !== undefined && typeof emailVerified !== "boolean") throw fault("linkAccount", "profile.emailVerified", "true, false or absent");
  return {
    provider,
    providerUserId,
    login,
    displayName,
    avatarUrl,
    ...(email === undefined ? {} : { email }),
    ...(emailVerified === undefined ? {} : { emailVerified }),
  };
}

/**
 * The link callback's change (ARC-0048, REQ-0096), as one operation:
 * 1. Argument checks; a fault is a TypeError naming the argument. `maxAgeSeconds` is reverification.maxAgeSeconds.
 * 2. The session by its id and its user; a missing session, or one sessionIsLive refuses (revoked, expired, its user
 *    banned, deleted or revoked-all), is `refused`.
 * 3. The session's lastVerifiedAt must be set and tx.now() minus it from 0 up to maxAgeSeconds; otherwise `refused`.
 * 4. The account by (provider, providerUserId): another user's is `refused`; the session's user's own is `unchanged`,
 *    with nothing written and no event.
 * 5. One account per provider per user: another account of theirs at this provider is `refused`.
 * 6. The account row is inserted for the user with login and the email fields (ARC-0044); when it is the user's only
 *    account it is the primary one, so users.email follows it. account_linked is recorded with the user, the provider
 *    and providerUserId, and the session's lastVerifiedAt is cleared, so another link needs another reverification.
 * No session is created, replaced, rotated or revoked; nothing is issued; no bucket is counted.
 */
export async function linkAccount(tx: Transaction, sessionId: string, profile: SignInProfile, maxAgeSeconds: number): Promise<LinkAccountOutcome> {
  requireNonEmptyString(sessionId, "linkAccount", "sessionId");
  const given = readLinkProfile(profile);
  if (typeof maxAgeSeconds !== "number" || !Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds <= 0) {
    throw fault("linkAccount", "maxAgeSeconds", "a positive whole number of seconds");
  }

  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return REFUSED;
  const user = await tx.get("users", session.userId);
  const now = tx.now();
  if (user === null || !sessionIsLive(user, session, now)) return REFUSED;
  const verifiedAt = session.lastVerifiedAt;
  if (typeof verifiedAt !== "number" || !(now - verifiedAt >= 0 && now - verifiedAt <= maxAgeSeconds * 1000)) return REFUSED;

  const [existing] = await tx.query("accounts", "by_provider_providerUserId", { eq: [given.provider, given.providerUserId], limit: 1 });
  if (existing !== undefined) return existing.userId === user._id ? { outcome: "unchanged" } : REFUSED;

  const held = await tx.query("accounts", "by_userId", { eq: [user._id], limit: LINK_ACCOUNTS_LIMIT });
  if (held.some((account) => account.provider === given.provider)) return REFUSED;

  const display = accountDisplay(given);
  await tx.insert("accounts", {
    userId: user._id,
    provider: given.provider,
    providerUserId: given.providerUserId,
    linkedAt: now,
    login: display.login,
    loginLower: display.loginLower,
    ...(display.email === undefined ? {} : { email: display.email, emailLower: display.emailLower }),
    emailVerified: display.emailVerified,
  });
  // users.email follows the primary account, the earliest linked: a new account is primary only when it is the only one.
  if (held.length === 0 && user.email !== display.email) await tx.patch("users", user._id, { email: display.email, updatedAt: now });
  await recordEvent(tx, { type: "account_linked", userId: user._id, provider: given.provider, providerUserId: given.providerUserId });
  await tx.patch("sessions", session._id, { lastVerifiedAt: undefined });
  await userUpdatedSlot(tx, "linkAccount", user._id);
  return { outcome: "linked" };
}

/**
 * POST /account/unlink's change (ARC-0048), as one operation, after the route has checked the caller's session and
 * reverification:
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The user by id: missing or marked deleted is `not_found`.
 * 3. The account by (provider, providerUserId): missing, or another user's, is `not_found`, the same answer.
 * 4. The user's last way to sign in, no other account and no passkey (ARC-0077), is `last_account`, with nothing
 *    written.
 * 5. The row is deleted; users.email becomes the email of the earliest-linked account that remains, or is removed when
 *    that account has none; account_unlinked is recorded with the user, the provider and providerUserId.
 * 6. Every other session of the user ends (revokeForRemovedCredential, reason credential_removed). `sessionId` is the
 *    caller's session, which stays live when it is still a live session of this user; otherwise none is kept.
 */
export async function unlinkAccount(tx: Transaction, userId: string, account: ProviderAccount, sessionId: string): Promise<UnlinkAccountOutcome> {
  requireNonEmptyString(userId, "unlinkAccount", "userId");
  const target = readAccount(account, "unlinkAccount", "account");
  requireNonEmptyString(sessionId, "unlinkAccount", "sessionId");

  const user = await tx.get("users", userId);
  if (user === null || user.deletedAt !== undefined) return { outcome: "not_found" };
  const [row] = await tx.query("accounts", "by_provider_providerUserId", { eq: [target.provider, target.providerUserId], limit: 1 });
  if (row === undefined || row.userId !== user._id) return { outcome: "not_found" };
  if (!(await leavesAWayIn(tx, user._id, { table: "accounts", id: row._id }))) return { outcome: "last_account" };
  const [current] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  const spared = current !== undefined && current.userId === user._id && sessionIsLive(user, current, tx.now()) ? current : null;

  await tx.delete("accounts", row._id);
  // An email account's password goes with it (ARC-0099, ARC-0102).
  const [password] = await tx.query("passwords", "by_accountId", { eq: [row._id], limit: 1 });
  if (password !== undefined) await tx.delete("passwords", password._id);
  // users.email follows the primary account: the earliest-linked account that remains (ARC-0044).
  const [primary] = await tx.query("accounts", "by_userId", { eq: [user._id], limit: 1 });
  const email = primary?.email;
  if (user.email !== email) await tx.patch("users", user._id, { email, updatedAt: tx.now() });
  await recordEvent(tx, { type: "account_unlinked", userId: user._id, provider: target.provider, providerUserId: target.providerUserId });
  await revokeForRemovedCredential(tx, user._id, spared);
  await userUpdatedSlot(tx, "unlinkAccount", user._id);
  return { outcome: "unlinked" };
}
