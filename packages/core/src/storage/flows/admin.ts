// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0022 REQ-0023 REQ-0024 REQ-0025 REQ-0058 REQ-0068 ARC-0005 ARC-0008 ARC-0013 ARC-0014 ARC-0022 ARC-0036 IMP-0008 IMP-0014
// The flow family 'admin' (ARC-0013): the app's own server-side levers over users, and the self read behind GET /me.
// banUser ends every session of the user with one user-row write, setting bannedAt and revokedAllAt, which
// sessionIsLive (flows/match.ts) reads; unbanUser clears bannedAt only, so sessions from before the ban stay ended.
// The metadata writes replace the whole object with a checked copy of a plain JSON object and call onUserUpdated in
// the same operation. getUser and listUsers return whole user rows, privateMetadata included, because only server code
// calls them; getSelf builds its answer field by field and never carries privateMetadata (REQ-0068). A hook's error is
// not caught, so it discards the operation's writes. Events carry ids and the reason only, and, when an admin route
// made the change, the admin's id as actorUserId; nothing here logs, and no error quotes a value.
//
// The admin reads behind the admin routes (ARC-0045, REQ-0100): adminListUsers, adminGetUser, adminListSessions and
// adminListEvents. Each builds its answer field by field from an allow-list, so nothing the browser must never see
// (privateMetadata, nonce hashes, generations, purgeAt, eventsUntil, provider user ids) is ever copied into it
// (REQ-0102). A user marked deleted is answered as missing, and left out of lists and of the users map. They write
// nothing.

import type {
  AdminEventEntry,
  AdminEventUser,
  AdminListEventsInput,
  AdminListEventsOutcome,
  AdminListUsersInput,
  AdminListUsersOutcome,
  AdminSessionEntry,
  AdminSessionList,
  AdminUserEntry,
  AdminUserView,
  BanUserOutcome,
  GetSelfOutcome,
  SetMetadataOutcome,
  UnbanUserOutcome,
  UserPage,
} from "../operations.js";
import { type AuthEventDoc, emailVerifiedOf, type JsonValue, type Metadata, type PasswordDoc, prefixRange, type UserDoc } from "../records.js";
import type { IndexRange, Transaction } from "../transaction.js";
import { recordEvent } from "./audit.js";
import { EMAIL_PROVIDER } from "./email.js";
import { sessionIsLive } from "./match.js";
import { cancelPendingSignIns, requireActor } from "./revoke.js";
import { secondFactorView } from "./second-factor.js";
import { LIST_SESSIONS_READ_LIMIT, LIST_SESSIONS_RESULT_LIMIT } from "./session.js";
import { userUpdatedSlot } from "./webhook-slot.js";

/** The most users one listUsers page holds (ARC-0013). */
export const LIST_USERS_PAGE_LIMIT = 100;

/**
 * The most linked accounts getSelf reads for one user. Sign-in finds or creates an account by (provider,
 * providerUserId) and creates a new user for a new account; only an explicit link adds an account to a user, one per
 * provider (ARC-0048), so this bound cannot cut a real user's list short.
 */
export const SELF_ACCOUNTS_LIMIT = 100;

/** listUsers cursors start with this text; the rest is the last row's id in base64url. */
const CURSOR_PREFIX = "users.";
const BASE64URL = /^[A-Za-z0-9_-]+$/;

// A wrong argument is a fault in the calling code, never request input, so it throws before anything is read and the
// operation is discarded. The message names the argument and never quotes a value.
function requireNonEmptyString(value: unknown, caller: string, name: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`${caller}: ${name} must be a non-empty string`);
}

function metadataError(caller: string): TypeError {
  return new TypeError(
    `${caller}: metadata must be a plain JSON object: own enumerable data properties holding only null, booleans, finite numbers, strings, arrays and plain objects, with no cycle`,
  );
}

/**
 * A fresh copy of a JSON value, or a TypeError naming the argument. Each property is read once, through its
 * descriptor, so what is checked is what is stored and a getter is refused rather than called. `ancestors` holds the
 * objects on the path from the root, so a cycle is refused and an object shared by two branches is copied twice.
 */
function jsonCopy(value: unknown, caller: string, ancestors: Set<object>): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw metadataError(caller);
    return value;
  }
  if (typeof value !== "object" || ancestors.has(value)) throw metadataError(caller);
  ancestors.add(value);
  let copy: JsonValue;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) throw metadataError(caller);
    const keys = Reflect.ownKeys(value);
    // An array holds its indices and length, nothing else; a hole would read as null in JSON, so it is refused.
    if (keys.length !== value.length + 1) throw metadataError(caller);
    const items: JsonValue[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, i);
      if (descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true) throw metadataError(caller);
      items.push(jsonCopy(descriptor.value, caller, ancestors));
    }
    copy = items;
  } else {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw metadataError(caller);
    const object: Record<string, JsonValue> = {};
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") throw metadataError(caller);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true) throw metadataError(caller);
      // defineProperty, so a key named __proto__ stays an ordinary property of the copy.
      Object.defineProperty(object, key, {
        value: jsonCopy(descriptor.value, caller, ancestors),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    copy = object;
  }
  ancestors.delete(value);
  return copy;
}

/** A checked copy of a metadata argument: a plain JSON object, never an array or a primitive. */
export function metadataCopy(value: unknown, caller: string): Metadata {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw metadataError(caller);
  return jsonCopy(value, caller, new Set()) as Metadata;
}

/** Reads the user row back after a write and gives it to onUserUpdated, when the hook is set. */
async function userUpdated(tx: Transaction, caller: string, userId: string): Promise<void> {
  const onUserUpdated = tx.hooks.onUserUpdated;
  if (onUserUpdated === undefined) return;
  const user = await tx.get("users", userId);
  if (user === null) throw new Error(`${caller}: the user row cannot be read back`);
  await onUserUpdated({ user });
}

/**
 * Bans a user (ARC-0013, ARC-0036). No user row, or a user marked deleted, is `not_found`. A user already banned is
 * `banned` with nothing written and nothing recorded: the first ban time stands. Otherwise one user-row write sets
 * bannedAt, revokedAllAt and updatedAt to now, which ends every session of the user at once through sessionIsLive, and
 * the operation cancels every pending sign-in of the user (cancelPendingSignIns) and records user_banned and
 * session_revoked (the user id, no session id, reason ban). It reads and writes no session row, so the cost is the same
 * whatever the number of sessions. `userId` must be a non-empty string;
 * anything else is a TypeError naming it, before any read. `actorUserId`, which only an admin route passes, is written
 * on both events as the admin who acted.
 */
export async function banUser(tx: Transaction, userId: string, actorUserId?: string): Promise<BanUserOutcome> {
  requireNonEmptyString(userId, "banUser", "userId");
  requireActor(actorUserId, "banUser");

  const user = await tx.get("users", userId);
  if (user === null || user.deletedAt !== undefined) return { outcome: "not_found" };
  if (user.bannedAt !== undefined) return { outcome: "banned" };
  const now = tx.now();
  await tx.patch("users", user._id, { bannedAt: now, revokedAllAt: now, updatedAt: now });
  await cancelPendingSignIns(tx, user._id);
  await recordEvent(tx, { type: "user_banned", userId: user._id }, actorUserId);
  await recordEvent(tx, { type: "session_revoked", userId: user._id, reason: "ban" }, actorUserId);
  await userUpdatedSlot(tx, "banUser", user._id);
  return { outcome: "banned" };
}

/**
 * Lifts a ban (ARC-0013). No user row, or a user marked deleted, is `not_found`. A user who is not banned is `unbanned`
 * with nothing written and nothing recorded. Otherwise it clears bannedAt, sets updatedAt to now and records
 * user_unbanned with the user id. revokedAllAt stays, so every session created up to the ban stays ended and the user
 * signs in again; a session created after this call is live. `userId` must be a non-empty string; anything else is a
 * TypeError naming it, before any read. `actorUserId`, which only an admin route passes, is written on the event as
 * the admin who acted.
 */
export async function unbanUser(tx: Transaction, userId: string, actorUserId?: string): Promise<UnbanUserOutcome> {
  requireNonEmptyString(userId, "unbanUser", "userId");
  requireActor(actorUserId, "unbanUser");

  const user = await tx.get("users", userId);
  if (user === null || user.deletedAt !== undefined) return { outcome: "not_found" };
  if (user.bannedAt === undefined) return { outcome: "unbanned" };
  await tx.patch("users", user._id, { bannedAt: undefined, updatedAt: tx.now() });
  await recordEvent(tx, { type: "user_unbanned", userId: user._id }, actorUserId);
  await userUpdatedSlot(tx, "unbanUser", user._id);
  return { outcome: "unbanned" };
}

async function setMetadata(
  tx: Transaction,
  caller: string,
  field: "publicMetadata" | "privateMetadata",
  userId: string,
  metadata: Metadata,
): Promise<SetMetadataOutcome> {
  requireNonEmptyString(userId, caller, "userId");
  const value = metadataCopy(metadata, caller);

  const user = await tx.get("users", userId);
  if (user === null || user.deletedAt !== undefined) return { outcome: "not_found" };
  await tx.patch("users", user._id, { [field]: value, updatedAt: tx.now() });
  await userUpdated(tx, caller, user._id);
  await userUpdatedSlot(tx, caller, user._id);
  return { outcome: "updated" };
}

/**
 * Replaces the user's publicMetadata with a copy of `metadata`; nothing of the old object is kept (ARC-0013). The value
 * must be a plain JSON object: no undefined, function, symbol, NaN or infinity, class instance, getter, array hole or
 * cycle, at any depth; anything else is a TypeError naming the argument, before any read. No user row, or a user
 * marked deleted, is `not_found` with nothing written: clean-up empties a deleted user's row and nothing may be written
 * back onto it. Otherwise one user-row write sets the object and updatedAt, then onUserUpdated, when set, receives the
 * row as it now is. Records no event: there is no metadata event type (ARC-0014). No size bound is applied here; the
 * host's document limit applies.
 */
export function setPublicMetadata(tx: Transaction, userId: string, metadata: Metadata): Promise<SetMetadataOutcome> {
  return setMetadata(tx, "setPublicMetadata", "publicMetadata", userId, metadata);
}

/** Replaces the user's privateMetadata, under the same rules as setPublicMetadata. */
export function setPrivateMetadata(tx: Transaction, userId: string, metadata: Metadata): Promise<SetMetadataOutcome> {
  return setMetadata(tx, "setPrivateMetadata", "privateMetadata", userId, metadata);
}

/**
 * The user row, privateMetadata included, or null when there is none. A user marked deleted is returned as stored,
 * deletedAt set. One read. `userId` must be a non-empty string; anything else is a TypeError naming it.
 */
export async function getUser(tx: Transaction, userId: string): Promise<UserDoc | null> {
  requireNonEmptyString(userId, "getUser", "userId");
  return tx.get("users", userId);
}

export function toBase64url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function makeCursor(userId: string): string {
  return `${CURSOR_PREFIX}${toBase64url(userId)}`;
}

/** The user id a cursor names, or a TypeError when the text is not in the form makeCursor writes. */
function cursorUserId(cursor: string): string {
  const refusal = new TypeError("listUsers: cursor must be the nextCursor of an earlier page, passed back unchanged");
  if (!cursor.startsWith(CURSOR_PREFIX)) throw refusal;
  const body = cursor.slice(CURSOR_PREFIX.length);
  if (!BASE64URL.test(body)) throw refusal;
  let userId: string;
  try {
    const binary = atob(body.replace(/-/g, "+").replace(/_/g, "/"));
    userId = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    throw refusal;
  }
  // Only the exact text makeCursor writes is accepted, so no second spelling of a cursor exists.
  if (userId.length === 0 || makeCursor(userId) !== cursor) throw refusal;
  return userId;
}

/**
 * One page of users in creation order, privateMetadata included (ARC-0013). `cursor` is null for the first page and
 * otherwise the `nextCursor` of the page before, passed back unchanged; `limit` is a whole number from 1 to
 * LIST_USERS_PAGE_LIMIT. Users marked deleted are listed as stored. The page reads one row more than it returns, so
 * `nextCursor` is null exactly when no user follows: a last page that is exactly full has a null cursor. A cursor this
 * code did not write is a TypeError, as is one naming no user row (rows are never deleted, so that cursor was made up);
 * a cursor written in the same form for an existing user starts the page after that user, which reveals nothing the
 * caller could not read. Reads: the cursor's user row when there is a cursor, then at most limit + 1 user rows.
 */
export async function listUsers(tx: Transaction, cursor: string | null, limit: number): Promise<UserPage> {
  if (cursor !== null && typeof cursor !== "string") throw new TypeError("listUsers: cursor must be null or a string");
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > LIST_USERS_PAGE_LIMIT) {
    throw new TypeError(`listUsers: limit must be a whole number from 1 to ${LIST_USERS_PAGE_LIMIT}`);
  }
  let after: string | undefined;
  if (cursor !== null) {
    const userId = cursorUserId(cursor);
    const row = await tx.get("users", userId);
    if (row === null) throw new TypeError("listUsers: cursor must be the nextCursor of an earlier page, passed back unchanged");
    after = row._id;
  }

  const rows = await tx.query("users", "by_creationTime", after === undefined ? { limit: limit + 1 } : { limit: limit + 1, after });
  const users = rows.slice(0, limit);
  const last = users[users.length - 1];
  const nextCursor = rows.length > limit && last !== undefined ? makeCursor(last._id) : null;
  return { users, nextCursor };
}

/**
 * The caller's own view of themselves, as GET /me needs it (ARC-0022, ARC-0005). Reads the session through
 * by_sessionId and its user and applies sessionIsLive; a missing session, a missing user or a session that is not live
 * is `not_live`, which carries nothing about the user. A live session also reads the user's accounts through
 * accounts.by_userId, at most SELF_ACCOUNTS_LIMIT rows. The answer is built field by field: the user's id, display
 * name, avatar URL, creation time and publicMetadata, never privateMetadata; each account's provider, providerUserId
 * (which names the account to unlink, ARC-0048), login and linkedAt, never an email or a lowercase search form, and on
 * an email account alone passwordSet, passwordChangedAt (the password row's updatedAt, or null) and passwordDisabled,
 * never the hash or the failure count (review 15 section 5, the five points, point 2); the session's id and times and
 * user agent, never a nonce hash. Nothing of an event is read. Writes nothing.
 * `sessionId` must be a non-empty string; anything else is a TypeError naming it, before any read.
 */
export async function getSelf(tx: Transaction, sessionId: string): Promise<GetSelfOutcome> {
  requireNonEmptyString(sessionId, "getSelf", "sessionId");

  const [session] = await tx.query("sessions", "by_sessionId", { eq: [sessionId], limit: 1 });
  if (session === undefined) return { outcome: "not_live" };
  const user = await tx.get("users", session.userId);
  if (user === null || !sessionIsLive(user, session, tx.now())) return { outcome: "not_live" };

  const accounts = await tx.query("accounts", "by_userId", { eq: [user._id], limit: SELF_ACCOUNTS_LIMIT });
  const passwords: (PasswordDoc | undefined)[] = [];
  for (const account of accounts) {
    passwords.push(account.provider === EMAIL_PROVIDER ? (await tx.query("passwords", "by_accountId", { eq: [account._id], limit: 1 }))[0] : undefined);
  }
  return {
    outcome: "found",
    user: {
      id: user._id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt,
      publicMetadata: user.publicMetadata,
      ...(user.passkeyUserHandle === undefined ? {} : { passkeyUserHandle: user.passkeyUserHandle }),
      ...(user.username === undefined ? {} : { username: user.username }),
    },
    accounts: accounts.map((account, index) => {
      const password = passwords[index];
      return {
        provider: account.provider,
        providerUserId: account.providerUserId,
        login: account.login,
        linkedAt: account.linkedAt,
        ...(account.provider === EMAIL_PROVIDER
          ? {
              passwordSet: password !== undefined,
              passwordChangedAt: password === undefined ? null : password.updatedAt,
              passwordDisabled: password !== undefined && password.disabledAt !== undefined,
            }
          : {}),
      };
    }),
    session: {
      sessionId: session.sessionId,
      createdAt: session.createdAt,
      lastActiveAt: session.lastActiveAt,
      expiresAt: session.expiresAt,
      userAgent: session.userAgent,
    },
    secondFactor: await secondFactorView(tx, user._id),
  };
}

// ---- The admin reads (ARC-0045, REQ-0100) ----

/** The most events one page of adminListEvents holds. */
export const ADMIN_EVENTS_PAGE_LIMIT = 100;
/** The longest user agent adminListSessions returns, in UTF-16 code units, as GET /sessions cuts it. */
export const ADMIN_USER_AGENT_LENGTH = 256;
/** The most linked accounts adminGetUser reads for one user, the bound getSelf uses. */
export const ADMIN_ACCOUNTS_LIMIT = SELF_ACCOUNTS_LIMIT;

/** Banned-list cursors: the prefix, the ban time and the last row's id in base64url, joined by dots. */
const BANNED_CURSOR_PREFIX = "banned.";
/** Event cursors: the prefix and the last event row's id in base64url. */
const EVENTS_CURSOR_PREFIX = "events.";
const BAN_TIME = /^(0|[1-9][0-9]{0,15})$/;

export function fromBase64url(body: string): string | null {
  if (!BASE64URL.test(body)) return null;
  try {
    const binary = atob(body.replace(/-/g, "+").replace(/_/g, "/"));
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    // Only the one spelling toBase64url writes is accepted, so no second spelling of a cursor exists.
    return text.length > 0 && toBase64url(text) === body ? text : null;
  } catch {
    return null;
  }
}

/** The row id a `<prefix><base64url id>` cursor names, or null when the text is not in that form. */
function cursorId(cursor: string, prefix: string): string | null {
  return cursor.startsWith(prefix) ? fromBase64url(cursor.slice(prefix.length)) : null;
}

/**
 * A user as the admin's user list shows them, from allow-listed fields, never metadata: the five user fields, the
 * user's email (left out when there is none), the primary account's login (the earliest linked, the rule namesOf uses;
 * left out when there is no account or its login is empty), the distinct provider ids of the accounts in linking
 * order, never a provider user id or a lowercase search form, and the user's username or null (ARC-0139). One read of
 * the user's accounts through accounts.by_userId, at most ADMIN_ACCOUNTS_LIMIT rows.
 */
async function userEntry(tx: Transaction, user: UserDoc): Promise<AdminUserEntry> {
  const accounts = await tx.query("accounts", "by_userId", { eq: [user._id], limit: ADMIN_ACCOUNTS_LIMIT });
  const login = accounts[0]?.login;
  const providers: string[] = [];
  for (const account of accounts) if (!providers.includes(account.provider)) providers.push(account.provider);
  return {
    id: user._id,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    ...(user.email === undefined ? {} : { email: user.email }),
    createdAt: user.createdAt,
    bannedAt: user.bannedAt ?? null,
    ...(login === undefined || login.length === 0 ? {} : { login }),
    providers,
    username: user.username ?? null,
  };
}

/** The entries of a list of users, one accounts read each, in the order given. */
async function userEntries(tx: Transaction, users: readonly UserDoc[]): Promise<AdminUserEntry[]> {
  const entries: AdminUserEntry[] = [];
  for (const user of users) entries.push(await userEntry(tx, user));
  return entries;
}

function isListed(user: UserDoc | null): user is UserDoc {
  return user !== null && user.deletedAt === undefined;
}

type SearchField = NonNullable<AdminListUsersInput["search"]>["by"];

/** The values of `search.by`. */
const SEARCH_FIELDS: readonly SearchField[] = ["id", "login", "email", "username"];

/** Search cursors: the prefix and the last account row's id in base64url. */
const SEARCH_CURSOR_PREFIX = "accounts.";
/** Username search cursors: the prefix and the last user row's id in base64url. */
const USERNAME_CURSOR_PREFIX = "usernames.";

/**
 * One page of a search by login or by email (review 14 section 15.2): the users of the accounts whose lowercase form
 * in `index` starts with the text put through searchForm, read as the index range prefixRange computes, in index
 * order (the lowercase form, then the accounts' creation order). Reads at most LIST_USERS_PAGE_LIMIT + 1 account rows,
 * one more than a page holds; the cursor holds the page's last account row, so the next page starts after it. Then
 * one user row per distinct user id on the page, in the order its first account came; a user with two matching
 * accounts on two pages is listed on both. A cursor that names no account, or one whose form is outside the range
 * (another search's, or a login since renamed), is `invalid_cursor`. An account row written before the lowercase
 * forms has no value in the index and is not found.
 */
async function searchPage(
  tx: Transaction,
  index: "by_loginLower" | "by_emailLower",
  text: string,
  banned: boolean,
  cursor: string | null,
): Promise<AdminListUsersOutcome> {
  const range = prefixRange(text);
  const field = index === "by_loginLower" ? "loginLower" : "emailLower";
  const take = LIST_USERS_PAGE_LIMIT + 1;
  let after: string | undefined;
  if (cursor !== null) {
    const id = cursorId(cursor, SEARCH_CURSOR_PREFIX);
    const row = id === null ? null : await tx.get("accounts", id);
    const form = row?.[field];
    if (row === null || row._id !== id || typeof form !== "string" || !form.startsWith(range.gte)) return { outcome: "invalid_cursor" };
    after = row._id;
  }
  const rows = await tx.query("accounts", index, { ...range, limit: take, ...(after === undefined ? {} : { after }) });
  const page = rows.slice(0, LIST_USERS_PAGE_LIMIT);
  const last = page[page.length - 1];
  const nextCursor = rows.length > LIST_USERS_PAGE_LIMIT && last !== undefined ? `${SEARCH_CURSOR_PREFIX}${toBase64url(last._id)}` : null;
  const users: UserDoc[] = [];
  const read = new Set<string>();
  for (const account of page) {
    if (read.has(account.userId)) continue;
    read.add(account.userId);
    const user = await tx.get("users", account.userId);
    if (isListed(user) && (!banned || user.bannedAt !== undefined)) users.push(user);
  }
  return { outcome: "search", users: await userEntries(tx, users), nextCursor };
}

/**
 * One page of a search by username (ARC-0139, review 18 section 13 point 9): the users whose stored username starts
 * with the text put through searchForm, so a term with capitals finds the lower-cased name, read as the index range
 * prefixRange computes on users.by_username, in name order, with the rules of searchPage: at most LIST_USERS_PAGE_LIMIT
 * + 1 user rows read, the cursor holding the page's last user row, and a cursor that names no user or one whose name is
 * outside the range (another search's, or a name since changed) `invalid_cursor`. A user without a username holds no
 * value in the index and is never found; a user marked deleted holds none either (deleteUserStart clears it).
 */
async function searchByUsername(tx: Transaction, text: string, banned: boolean, cursor: string | null): Promise<AdminListUsersOutcome> {
  const range = prefixRange(text);
  const take = LIST_USERS_PAGE_LIMIT + 1;
  let after: string | undefined;
  if (cursor !== null) {
    const id = cursorId(cursor, USERNAME_CURSOR_PREFIX);
    const row = id === null ? null : await tx.get("users", id);
    const name = row?.username;
    if (row === null || row._id !== id || typeof name !== "string" || !name.startsWith(range.gte)) return { outcome: "invalid_cursor" };
    after = row._id;
  }
  const rows = await tx.query("users", "by_username", { ...range, limit: take, ...(after === undefined ? {} : { after }) });
  const page = rows.slice(0, LIST_USERS_PAGE_LIMIT);
  const last = page[page.length - 1];
  const nextCursor = rows.length > LIST_USERS_PAGE_LIMIT && last !== undefined ? `${USERNAME_CURSOR_PREFIX}${toBase64url(last._id)}` : null;
  const users = page.filter((user) => isListed(user) && (!banned || user.bannedAt !== undefined));
  return { outcome: "search", users: await userEntries(tx, users), nextCursor };
}

/**
 * A search by id (ARC-0045): the user whose stored id is the text exactly, since a prefix of a random id means
 * nothing. get answers null for text that is not an id, and a row an adapter resolves from another spelling of the id
 * is no match, since its stored id is not the text. At most one user, so never a next page, and no cursor taken.
 */
async function searchById(tx: Transaction, text: string, banned: boolean, cursor: string | null): Promise<AdminListUsersOutcome> {
  if (cursor !== null) return { outcome: "invalid_cursor" };
  const row = await tx.get("users", text);
  const found = row !== null && row._id === text && isListed(row) && (!banned || row.bannedAt !== undefined);
  return { outcome: "search", users: found ? await userEntries(tx, [row]) : [], nextCursor: null };
}

/** The input of adminListUsers, checked like any other argument: a fault in the calling code is a TypeError. */
function requireListUsersInput(input: unknown): asserts input is AdminListUsersInput {
  if (input === null || typeof input !== "object") throw new TypeError("adminListUsers: input must be { search, banned, cursor }");
  const { search, banned, cursor } = input as Record<string, unknown>;
  if (search !== null) {
    const { by, text } = (typeof search === "object" ? search : {}) as Record<string, unknown>;
    if (typeof by !== "string" || !(SEARCH_FIELDS as readonly string[]).includes(by) || typeof text !== "string" || text.length === 0) {
      throw new TypeError(`adminListUsers: search must be null or { by, text }, by one of ${SEARCH_FIELDS.join(", ")} and text a non-empty string`);
    }
  }
  if (typeof banned !== "boolean") throw new TypeError("adminListUsers: banned must be true or false");
  if (cursor !== null && typeof cursor !== "string") throw new TypeError("adminListUsers: cursor must be null or a string");
}

/**
 * One page of the plain or banned list. The plain list runs in creation order with the cursor of listUsers; the
 * banned list runs through users.by_bannedAt above 0, which leaves out rows without the field, oldest ban first, with
 * a cursor holding the last row's ban time and id. A cursor row that is no longer banned at that time (an admin
 * unbanned it in between) continues after that time instead of failing. Reads one row more than it returns; a user
 * marked deleted is left out of the page but still moves the cursor.
 */
async function listPage(tx: Transaction, banned: boolean, cursor: string | null): Promise<AdminListUsersOutcome> {
  const take = LIST_USERS_PAGE_LIMIT + 1;
  let rows: UserDoc[];
  if (!banned) {
    let range: IndexRange = { limit: take };
    if (cursor !== null) {
      const id = cursorId(cursor, CURSOR_PREFIX);
      const row = id === null ? null : await tx.get("users", id);
      if (row === null || makeCursor(row._id) !== cursor) return { outcome: "invalid_cursor" };
      range = { limit: take, after: row._id };
    }
    rows = await tx.query("users", "by_creationTime", range);
  } else {
    let range: IndexRange = { gt: 0, limit: take };
    if (cursor !== null) {
      const parsed = bannedCursor(cursor);
      if (parsed === null) return { outcome: "invalid_cursor" };
      const row = await tx.get("users", parsed.id);
      // The row must be the one the cursor named by its own id, as the plain cursor checks through makeCursor.
      if (row === null || row._id !== parsed.id) return { outcome: "invalid_cursor" };
      range = row.bannedAt === parsed.at ? { gt: 0, limit: take, after: row._id } : { gt: parsed.at, limit: take };
    }
    rows = await tx.query("users", "by_bannedAt", range);
  }
  const page = rows.slice(0, LIST_USERS_PAGE_LIMIT);
  const last = page[page.length - 1];
  let nextCursor: string | null = null;
  if (rows.length > LIST_USERS_PAGE_LIMIT && last !== undefined) {
    nextCursor = banned ? `${BANNED_CURSOR_PREFIX}${last.bannedAt ?? 0}.${toBase64url(last._id)}` : makeCursor(last._id);
  }
  return { outcome: "page", users: await userEntries(tx, page.filter(isListed)), nextCursor };
}

function bannedCursor(cursor: string): { readonly at: number; readonly id: string } | null {
  if (!cursor.startsWith(BANNED_CURSOR_PREFIX)) return null;
  const rest = cursor.slice(BANNED_CURSOR_PREFIX.length);
  const dot = rest.indexOf(".");
  if (dot === -1) return null;
  const time = rest.slice(0, dot);
  if (!BAN_TIME.test(time)) return null;
  const at = Number(time);
  const id = fromBase64url(rest.slice(dot + 1));
  return id === null || !Number.isSafeInteger(at) ? null : { at, id };
}

/**
 * The admin's user list (ARC-0045, REQ-0100). With no search: a page of at most LIST_USERS_PAGE_LIMIT users in
 * creation order, or of banned users when `banned` is true, with `nextCursor` (null when no user follows). With a
 * search by login or by email: a page of the users whose accounts' login or email starts with `search.text` in any
 * letter case (searchPage), with `nextCursor` the same way; by username: a page of the users whose username starts
 * with it in any letter case (searchByUsername); by id: the one user whose stored id is the text (searchById). A search leaves a user marked deleted out and, when `banned` is true, keeps only the banned ones
 * (search and filter combine by AND). A cursor this code did not write, or one naming no row of the list, is
 * `invalid_cursor`. Each entry is {id, displayName, avatarUrl, email?, createdAt, bannedAt, login?, providers,
 * username} (userEntry), bannedAt and username null when there is none. Writes nothing.
 */
export async function adminListUsers(tx: Transaction, input: AdminListUsersInput): Promise<AdminListUsersOutcome> {
  requireListUsersInput(input);
  const { search, banned, cursor } = input;
  if (search === null) return listPage(tx, banned, cursor);
  if (search.by === "id") return searchById(tx, search.text, banned, cursor);
  if (search.by === "username") return searchByUsername(tx, search.text, banned, cursor);
  return searchPage(tx, search.by === "login" ? "by_loginLower" : "by_emailLower", search.text, banned, cursor);
}

/**
 * One user as the admin's user detail shows them (ARC-0045): the server API's view without privateMetadata (id,
 * displayName, avatarUrl, email?, createdAt, bannedAt, publicMetadata, and username or null, ARC-0139) and the linked
 * accounts {provider, login,
 * email?, emailVerified, linkedAt, passwordSet, passwordDisabled}, at most ADMIN_ACCOUNTS_LIMIT, never a provider user
 * id, a lowercase search form or a password hash; an email is left out when there is none, and emailVerified is true
 * only for a stored true. passwordSet and passwordDisabled say whether the account has a password and whether it is off
 * (ARC-0102), on an email account only (review 15 section 5, the twelve readings, point 11). null for a missing user or
 * one marked deleted. The route adds isAdmin. Writes nothing.
 */
export async function adminGetUser(tx: Transaction, userId: string): Promise<AdminUserView | null> {
  requireNonEmptyString(userId, "adminGetUser", "userId");
  const user = await tx.get("users", userId);
  if (!isListed(user)) return null;
  const accounts = await tx.query("accounts", "by_userId", { eq: [user._id], limit: ADMIN_ACCOUNTS_LIMIT });
  const passwords: ({ readonly disabledAt?: number | undefined } | undefined)[] = [];
  for (const account of accounts) {
    passwords.push(account.provider === EMAIL_PROVIDER ? (await tx.query("passwords", "by_accountId", { eq: [account._id], limit: 1 }))[0] : undefined);
  }
  return {
    user: {
      id: user._id,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      ...(user.email === undefined ? {} : { email: user.email }),
      createdAt: user.createdAt,
      bannedAt: user.bannedAt ?? null,
      publicMetadata: user.publicMetadata,
      username: user.username ?? null,
    },
    accounts: accounts.map((account, index) => ({
      provider: account.provider,
      login: account.login,
      ...(account.email === undefined ? {} : { email: account.email }),
      emailVerified: emailVerifiedOf(account),
      linkedAt: account.linkedAt,
      ...(account.provider === EMAIL_PROVIDER
        ? { passwordSet: passwords[index] !== undefined, passwordDisabled: passwords[index] !== undefined && passwords[index]?.disabledAt !== undefined }
        : {}),
    })),
    secondFactor: await secondFactorView(tx, user._id),
  };
}

/** The user agent cut to ADMIN_USER_AGENT_LENGTH code units, never ending in half a surrogate pair. */
function cutUserAgent(userAgent: string): string {
  if (userAgent.length <= ADMIN_USER_AGENT_LENGTH) return userAgent;
  const cut = userAgent.slice(0, ADMIN_USER_AGENT_LENGTH);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * A user's live sessions for the admin (ARC-0045), with listSessions' bounds: at most LIST_SESSIONS_READ_LIMIT rows read
 * through sessions.by_userId, newest first, the LIST_SESSIONS_RESULT_LIMIT newest live ones returned, and `truncated`
 * true when the read was full or more live sessions were found. Each entry is {sessionId, createdAt, expiresAt,
 * userAgent}, the user agent cut to 256 characters. A banned user has no live session. null for a missing user or one
 * marked deleted. Writes nothing.
 */
export async function adminListSessions(tx: Transaction, userId: string): Promise<AdminSessionList | null> {
  requireNonEmptyString(userId, "adminListSessions", "userId");
  const user = await tx.get("users", userId);
  if (!isListed(user)) return null;
  const now = tx.now();
  const rows = await tx.query("sessions", "by_userId", { eq: [user._id], order: "desc", limit: LIST_SESSIONS_READ_LIMIT });
  const live = rows.filter((row) => sessionIsLive(user, row, now));
  const sessions: AdminSessionEntry[] = live.slice(0, LIST_SESSIONS_RESULT_LIMIT).map((row) => ({
    sessionId: row.sessionId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    userAgent: cutUserAgent(row.userAgent),
  }));
  return { sessions, truncated: rows.length === LIST_SESSIONS_READ_LIMIT || live.length > LIST_SESSIONS_RESULT_LIMIT };
}

/** An event as the admin's event list shows it: the allow-listed fields, each optional one only when the row has it. */
function eventEntry(event: AuthEventDoc): AdminEventEntry {
  return {
    type: event.type,
    at: event.at,
    ...(event.userId === undefined ? {} : { userId: event.userId }),
    ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
    ...(event.reason === undefined ? {} : { reason: event.reason }),
    ...(event.actorUserId === undefined ? {} : { actorUserId: event.actorUserId }),
    ...(event.provider === undefined ? {} : { provider: event.provider }),
    ...(event.providerUserId === undefined ? {} : { providerUserId: event.providerUserId }),
  };
}

function requireListEventsInput(input: unknown): asserts input is AdminListEventsInput {
  if (input === null || typeof input !== "object") throw new TypeError("adminListEvents: input must be { userId, cursor }");
  const { userId, cursor } = input as Record<string, unknown>;
  if (userId !== null && (typeof userId !== "string" || userId.length === 0)) throw new TypeError("adminListEvents: userId must be null or a non-empty string");
  if (cursor !== null && typeof cursor !== "string") throw new TypeError("adminListEvents: cursor must be null or a string");
}

/**
 * The names on one events page (addendum B8): for each distinct userId and actorUserId on the page, in the order they
 * first appear, the user's displayName and the login of their primary account, the earliest linked, when there is
 * one. A missing user or one marked deleted is left out. At most two point reads per id: the user row and one account
 * row through accounts.by_userId.
 */
async function namesOf(tx: Transaction, events: readonly AuthEventDoc[]): Promise<AdminEventUser[]> {
  const ids: string[] = [];
  for (const event of events) {
    for (const id of [event.userId, event.actorUserId]) if (id !== undefined && !ids.includes(id)) ids.push(id);
  }
  const users: AdminEventUser[] = [];
  for (const id of ids) {
    const user = await tx.get("users", id);
    if (!isListed(user)) continue;
    const [primary] = await tx.query("accounts", "by_userId", { eq: [user._id], limit: 1 });
    users.push({ userId: user._id, displayName: user.displayName, ...(primary === undefined ? {} : { login: primary.login }) });
  }
  return users;
}

/**
 * The admin's event list (ARC-0045, REQ-0100): the events whose userId is `userId`, through authEvents.by_userId, or
 * with `userId` null every event of the site, through authEvents.by_at; newest first, ADMIN_EVENTS_PAGE_LIMIT per page,
 * with `nextCursor` (null when no event follows). Each event is {type, at, userId?, sessionId?, reason?, actorUserId?, provider?, providerUserId?},
 * and `users` names every user and actor on the page (namesOf). A missing user, or one marked deleted, is `not_found`;
 * a cursor this code did not write, one naming no event (the sweep may have removed it) or one from another user's list
 * is `invalid_cursor`. Writes nothing.
 */
export async function adminListEvents(tx: Transaction, input: AdminListEventsInput): Promise<AdminListEventsOutcome> {
  requireListEventsInput(input);
  const { userId, cursor } = input;
  // From here on the user is named by the id its row has, never by the text given.
  let ownerId: string | null = null;
  if (userId !== null) {
    const user = await tx.get("users", userId);
    if (!isListed(user)) return { outcome: "not_found" };
    ownerId = user._id;
  }
  let after: string | undefined;
  if (cursor !== null) {
    const id = cursorId(cursor, EVENTS_CURSOR_PREFIX);
    const row = id === null ? null : await tx.get("authEvents", id);
    if (row === null || row._id !== id || (ownerId !== null && row.userId !== ownerId)) return { outcome: "invalid_cursor" };
    after = row._id;
  }
  const take = ADMIN_EVENTS_PAGE_LIMIT + 1;
  const base: IndexRange = after === undefined ? { order: "desc", limit: take } : { order: "desc", limit: take, after };
  const rows =
    ownerId === null ? await tx.query("authEvents", "by_at", base) : await tx.query("authEvents", "by_userId", { ...base, eq: [ownerId] });
  const page = rows.slice(0, ADMIN_EVENTS_PAGE_LIMIT);
  const last = page[page.length - 1];
  const nextCursor = rows.length > ADMIN_EVENTS_PAGE_LIMIT && last !== undefined ? `${EVENTS_CURSOR_PREFIX}${toBase64url(last._id)}` : null;
  return { outcome: "page", events: page.map(eventEntry), users: await namesOf(tx, page), nextCursor };
}
