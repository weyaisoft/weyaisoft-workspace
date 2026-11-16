// SPDX-License-Identifier: MIT
// The flow family 'username' (review 18 sections 4 and 5, section 12 points 1, 3 and 5; ARC-0135, ARC-0136, ARC-0138):
// a username is a second name for an email account's password, held on the user row (users.username) and unique across
// users through by_username.
//
// - readUsernameSignIn reads, for every name tried at POST /username/sign-in, the password of the email account of the
//   user who holds the name, for the route to verify outside storage, exactly as readPassword does for an address.
// - changeUsername sets, changes or removes a user's name in one operation: it checks the name is free and writes it, so
//   of two people asking for one name exactly one gets it, and the old name is free the moment it commits. The person's
//   own route names them by their session; the admin's clear and the server API's setUsername name the user, with the
//   admin as actor or none (review 18 section 12 point 9; ARC-0139, ARC-0140).
//
// A flow never hashes and never checks the reserved list, which is the route's (the config is not in storage). Every
// time is tx.now(). Nothing logs, and no error or event carries a name.

import type { ChangeUsernameOutcome, ReadUsernameSignInOutcome, UsernameChanger } from "../operations.js";
import type { AccountDoc, SessionDoc, UserDoc } from "../records.js";
import type { Transaction } from "../transaction.js";
import { isUsername } from "../username-rule.js";
import { recordEvent } from "./audit.js";
import { EMAIL_PROVIDER } from "./email.js";
import { sessionIsLive } from "./match.js";
import { recentlyVerified, requireMaxAge } from "./passkey.js";
import { userUpdatedSlot } from "./webhook-slot.js";

/** The most of a user's accounts a flow reads to find its email account: one per provider, far above any real config. */
const USER_ACCOUNTS_LIMIT = 100;

const NONE = Object.freeze({ outcome: "none" } as const);

function fault(caller: string, name: string, rule: string): TypeError {
  return new TypeError(`${caller}: ${name} must be ${rule}`);
}

function requireUsername(value: unknown, caller: string, name: string): string {
  if (!isUsername(value)) throw fault(caller, name, "a username in its stored form, by the username rule");
  return value;
}

async function emailAccountOf(tx: Transaction, userId: string): Promise<AccountDoc | undefined> {
  const held = await tx.query("accounts", "by_userId", { eq: [userId], limit: USER_ACCOUNTS_LIMIT });
  return held.find((account) => account.provider === EMAIL_PROVIDER);
}

/** The user holding a name, or undefined. A password sign-up's completion reads it too (email.ts, ARC-0137). */
export async function holderOf(tx: Transaction, username: string): Promise<UserDoc | undefined> {
  const [holder] = await tx.query("users", "by_username", { eq: [username], limit: 1 });
  return holder;
}

/**
 * The password a username signs in with (review 18 section 5 step 4, ARC-0136), read only: `found` with the email
 * account's id and address, the stored value and whether it is off, for a name held by a user who may sign in (neither
 * banned nor deleted) and has an email account with a password; `none` for every other name (unknown, held by a user
 * with no email account or no password, or by a banned or deleted user), which the route verifies against the dummy
 * hash. The same reads happen in the same order for a found name as readPassword makes for an address.
 */
export async function readUsernameSignIn(tx: Transaction, username: string): Promise<ReadUsernameSignInOutcome> {
  const name = requireUsername(username, "readUsernameSignIn", "username");
  const user = await holderOf(tx, name);
  if (user === undefined || user.bannedAt !== undefined || user.deletedAt !== undefined) return NONE;
  const account = await emailAccountOf(tx, user._id);
  if (account === undefined) return NONE;
  const [password] = await tx.query("passwords", "by_accountId", { eq: [account._id], limit: 1 });
  if (password === undefined) return NONE;
  return { outcome: "found", accountId: account._id, emailLower: account.providerUserId, hash: password.hash, disabled: password.disabledAt !== undefined };
}

function requireNonEmpty(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw fault(caller, name, "a non-empty string");
  return value;
}

/** The changer read once into locals: the person's session with the window, or a user with the admin or null. */
function readChanger(changer: unknown, caller: string): UsernameChanger {
  const rule = "{ sessionId, maxAgeSeconds } for the person's own change or { userId, actorUserId } for an admin's or the app's";
  if (changer === null || typeof changer !== "object") throw fault(caller, "changer", rule);
  const keys = Object.keys(changer).sort().join(",");
  const source = changer as Record<string, unknown>;
  if (keys === "maxAgeSeconds,sessionId") {
    return { sessionId: requireNonEmpty(source.sessionId, caller, "changer.sessionId"), maxAgeSeconds: requireMaxAge(source.maxAgeSeconds, caller) };
  }
  if (keys === "actorUserId,userId") {
    const actorUserId = source.actorUserId;
    return {
      userId: requireNonEmpty(source.userId, caller, "changer.userId"),
      actorUserId: actorUserId === null ? null : requireNonEmpty(actorUserId, caller, "changer.actorUserId"),
    };
  }
  throw fault(caller, "changer", rule);
}

/**
 * Sets, changes or removes a user's username (review 18 section 5, section 12 points 3, 5 and 9; ARC-0135, ARC-0138 to
 * ARC-0140), as one operation. `username` is the stored form, already checked by the caller against the rule (and, for
 * a person's own choice, the reserved list), or null to remove the name. `changer` says who acts:
 * - `{ sessionId, maxAgeSeconds }`: the person's own route (POST /account/username), maxAgeSeconds being
 *   reverification.maxAgeSeconds;
 * - `{ userId, actorUserId }`: the admin's clear (actorUserId the admin) or the server API's setUsername (null). Neither
 *   checks a reverification here: the admin route checks the admin's own and keeps it, and server code is trusted.
 * 1. Argument checks; a fault is a TypeError naming the argument.
 * 2. The person's session must be live (`not_live`); a user named by id must exist and not be deleted (`not_found`).
 * 3. A removal (null): a user holding no name is `unchanged`, nothing written. On the person's own route the session's
 *    lastVerifiedAt must be within maxAgeSeconds (`reverification_required`, nothing written). A user without an email
 *    account may lose a name they hold (point 5).
 * 4. A set: a user without an email account is `no_email_account`. The name they already hold is `unchanged`, nothing
 *    written and no reverification asked. On the person's own route, replacing a held name needs the recent
 *    reverification (`reverification_required`); the first name needs none (point 3). A name another user holds is
 *    `taken`, nothing written.
 * 5. The name is written (or cleared) with updatedAt, which frees the old one at once; username_changed is recorded with
 *    the user and, for an admin's clear, the admin as actorUserId, never a name; onUserUpdated runs and user.updated goes
 *    to the webhook slot. On the person's own route a replace or a removal, which passed the reverification check, uses
 *    it up in the same write (lastVerifiedAt cleared, as every other change that needs one does), so a second change
 *    asks again; setting the first name leaves it as it is. A change by user id writes no session.
 * The outcome carries the name now held (null after a removal, or for an unchanged user holding none).
 */
export async function changeUsername(tx: Transaction, changer: UsernameChanger, username: string | null): Promise<ChangeUsernameOutcome> {
  const caller = "changeUsername";
  const by = readChanger(changer, caller);
  const wanted = username === null ? null : requireUsername(username, caller, "username");

  const now = tx.now();
  let user: UserDoc | null;
  // The person's own session, when they change their own name; undefined for a change by user id.
  let session: SessionDoc | undefined;
  let verified = false;
  let actorUserId: string | undefined;
  if ("sessionId" in by) {
    [session] = await tx.query("sessions", "by_sessionId", { eq: [by.sessionId], limit: 1 });
    if (session === undefined) return { outcome: "not_live" };
    user = await tx.get("users", session.userId);
    if (user === null || !sessionIsLive(user, session, now)) return { outcome: "not_live" };
    verified = recentlyVerified(session.lastVerifiedAt, now, by.maxAgeSeconds);
  } else {
    user = await tx.get("users", by.userId);
    if (user === null || user.deletedAt !== undefined) return { outcome: "not_found" };
    actorUserId = by.actorUserId ?? undefined;
  }
  const held = user.username ?? null;
  // Only the person's own route asks for a reverification here.
  const asked = session !== undefined && !verified;

  if (wanted === null) {
    if (held === null) return { outcome: "unchanged", username: null };
    if (asked) return { outcome: "reverification_required" };
  } else {
    if ((await emailAccountOf(tx, user._id)) === undefined) return { outcome: "no_email_account" };
    if (held === wanted) return { outcome: "unchanged", username: held };
    if (held !== null && asked) return { outcome: "reverification_required" };
    const holder = await holderOf(tx, wanted);
    if (holder !== undefined && holder._id !== user._id) return { outcome: "taken" };
  }

  await tx.patch("users", user._id, { username: wanted ?? undefined, updatedAt: now });
  if (session !== undefined && held !== null) await tx.patch("sessions", session._id, { lastVerifiedAt: undefined });
  await recordEvent(tx, { type: "username_changed", userId: user._id }, actorUserId);
  const updated = await tx.get("users", user._id);
  if (updated === null) throw new Error(`${caller}: the user row cannot be read back`);
  await tx.hooks.onUserUpdated?.({ user: updated });
  await userUpdatedSlot(tx, caller, user._id);
  if (wanted === null) return { outcome: "removed", username: null };
  return { outcome: held === null ? "set" : "changed", username: wanted };
}
