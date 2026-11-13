// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 REQ-0068 ARC-0005 IMP-0008
// The record types and index names of ARC-0005 and REQ-0020. Times are milliseconds since the epoch. There is
// no OAuth state record and no refresh token table: a sign-in attempt lives only in the sealed cookie, and a
// session row holds the nonce hashes its grace window needs.

/** A JSON value: what a metadata object may hold. */
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** publicMetadata and privateMetadata: a JSON object. The generics of REQ-0068 are layered on by the API task. */
export type Metadata = { readonly [key: string]: JsonValue };

/** The reasons a session is revoked (ARC-0014). */
export const REVOKE_REASONS = Object.freeze([
  "sign_out",
  "self",
  "admin",
  "revoke_all",
  "ban",
  "refresh_reuse",
  "replaced",
  "delete",
  "sign_failed",
] as const);
export type RevokeReason = (typeof REVOKE_REASONS)[number];

/** The auth event types (ARC-0014). */
export const AUTH_EVENT_TYPES = Object.freeze([
  "sign_in",
  "sign_out",
  "refresh_reuse",
  "refresh_grace_reuse",
  "session_revoked",
  "user_banned",
  "user_unbanned",
  "user_deleted",
  "reverified",
  "redirect_fallback",
  "account_linked",
  "account_unlinked",
] as const);
export type AuthEventType = (typeof AUTH_EVENT_TYPES)[number];

/** users. The document id (`_id`) is the user's id. */
export interface UserFields {
  displayName: string;
  avatarUrl: string | null;
  createdAt: number;
  updatedAt: number;
  bannedAt?: number | undefined;
  deletedAt?: number | undefined;
  revokedAllAt?: number | undefined;
  publicMetadata: Metadata;
  privateMetadata: Metadata;
  /** The email of the user's primary account, the earliest linked; display data only (ARC-0044). */
  email?: string | undefined;
}

/**
 * accounts: one provider account linked to a user, found by (provider, providerUserId) only. `email` and
 * `emailVerified` are display data the provider gave (ARC-0044); an absent emailVerified reads as false
 * (emailVerifiedOf). `loginLower` and `emailLower` are searchForm of login and email, written by completeSignIn beside
 * them and never taken from outside; a row written before they existed gets them at its next sign-in.
 */
export interface AccountFields {
  userId: string;
  provider: string;
  providerUserId: string;
  login: string;
  linkedAt: number;
  email?: string | undefined;
  emailVerified?: boolean | undefined;
  loginLower?: string | undefined;
  emailLower?: string | undefined;
}

/**
 * The form a login or email is stored in for an exact search, and the form a search term is put in before it is
 * compared: String.prototype.toLowerCase, which uses no locale, so the same text gives the same form on every
 * server (review 11 section D). The displayed values keep their case.
 */
export function searchForm(text: string): string {
  return text.toLowerCase();
}

/** An account's emailVerified as a reader sees it: true only when the stored value is true, so an old row reads false. */
export function emailVerifiedOf(account: Pick<AccountFields, "emailVerified">): boolean {
  return account.emailVerified === true;
}

/**
 * sessions. `sessionId` is 16 random bytes as 22 base64url characters, made by the caller before the row exists;
 * `currentNonceHashes` holds the usable tokens of `currentGeneration`, `previousNonceHash` the token that started
 * the last normal rotation and `previousUsedAt` when it was first used (ARC-0008). `purgeAt` is when the row may be
 * deleted: expiresAt plus authEvents.retentionSeconds at creation, brought forward to revokedAt plus that retention on
 * revocation (ARC-0036), and never earlier than `eventsUntil`, the latest expiresAt of any auth event that names the
 * session, raised in the same write as each such event, so no event outlives the row it names.
 */
export interface SessionFields {
  sessionId: string;
  userId: string;
  createdAt: number;
  lastActiveAt: number;
  lastVerifiedAt?: number | undefined;
  expiresAt: number;
  purgeAt: number;
  eventsUntil: number;
  revokedAt?: number | undefined;
  revokeReason?: RevokeReason | undefined;
  userAgent: string;
  currentGeneration: number;
  currentNonceHashes: readonly string[];
  previousNonceHash?: string | undefined;
  previousUsedAt?: number | undefined;
}

/** rateLimits: one fixed window per key. */
export interface RateLimitFields {
  key: string;
  windowStart: number;
  count: number;
  expiresAt: number;
}

/** cleanupJobs: the singleton guard of a batched sweep, holding the id of its scheduled job (ARC-0036). */
export interface CleanupJobFields {
  key: string;
  jobId: string;
}

/**
 * authEvents: an audit row; `expiresAt` is `at` plus the retention setting when the row is written. `actorUserId` is
 * set only on an event an admin route wrote: the admin who acted, beside `userId`, the user the event is about. Such a
 * row belongs to the actor, so deleting the user it names keeps it until it expires (ARC-0045). `provider` and
 * `providerUserId` are set only on account_linked and account_unlinked: the provider account that was linked or
 * unlinked, with the bounds of the account fields (ARC-0048).
 */
export interface AuthEventFields {
  type: AuthEventType;
  userId?: string | undefined;
  sessionId?: string | undefined;
  reason?: RevokeReason | undefined;
  actorUserId?: string | undefined;
  provider?: string | undefined;
  providerUserId?: string | undefined;
  at: number;
  expiresAt: number;
}

/**
 * authCodes: one authorization code of the hub (ARC-0052). The code itself is 32 random bytes in base64url, given only
 * to the browser in the redirect; the row holds its SHA-256 in base64url as `codeHash`, never the code. The code is
 * bound to the client id, the exact redirect_uri, the PKCE challenge and the nonce of the authorize request that made
 * it; `authTime` is when the user last signed in at the hub, the later of the session's createdAt and lastVerifiedAt.
 * `expiresAt` is the issue time plus 60 seconds. A row is used once: redemption deletes it.
 */
export interface AuthCodeFields {
  codeHash: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  nonce: string;
  userId: string;
  authTime: number;
  expiresAt: number;
}

/** The tables and the fields of a row in each. */
export interface TableFields {
  users: UserFields;
  accounts: AccountFields;
  sessions: SessionFields;
  rateLimits: RateLimitFields;
  cleanupJobs: CleanupJobFields;
  authEvents: AuthEventFields;
  authCodes: AuthCodeFields;
}
export type TableName = keyof TableFields;

export const TABLE_NAMES = Object.freeze(["users", "accounts", "sessions", "rateLimits", "cleanupJobs", "authEvents", "authCodes"] as const);

/** A stored row: its fields, its document id and the time it was inserted. */
export type Doc<T extends TableName> = Readonly<TableFields[T]> & {
  readonly _id: string;
  readonly _creationTime: number;
};

export type UserDoc = Doc<"users">;
export type AccountDoc = Doc<"accounts">;
export type SessionDoc = Doc<"sessions">;
export type RateLimitDoc = Doc<"rateLimits">;
export type CleanupJobDoc = Doc<"cleanupJobs">;
export type AuthEventDoc = Doc<"authEvents">;
export type AuthCodeDoc = Doc<"authCodes">;

/**
 * Index names and their fields, in order. `by_creationTime` is not a schema index: every table has it, ordered by
 * insertion, which is how a flow pages through a table (listUsers).
 */
export const INDEXES = Object.freeze({
  users: Object.freeze({ by_bannedAt: ["bannedAt"], by_creationTime: ["_creationTime"] }),
  accounts: Object.freeze({
    by_provider_providerUserId: ["provider", "providerUserId"],
    by_userId: ["userId"],
    // The admin's exact search by login and by email (ARC-0045). A row without the lowercase form is in neither
    // range an equality reads, so it is found from its next sign-in on.
    by_loginLower: ["loginLower"],
    by_emailLower: ["emailLower"],
    by_creationTime: ["_creationTime"],
  }),
  sessions: Object.freeze({
    by_sessionId: ["sessionId"],
    by_userId: ["userId"],
    by_purgeAt: ["purgeAt"],
    by_creationTime: ["_creationTime"],
  }),
  rateLimits: Object.freeze({ by_key: ["key"], by_expiresAt: ["expiresAt"], by_creationTime: ["_creationTime"] }),
  cleanupJobs: Object.freeze({ by_key: ["key"], by_creationTime: ["_creationTime"] }),
  authEvents: Object.freeze({
    by_at: ["at"],
    by_userId: ["userId"],
    by_userId_actorUserId: ["userId", "actorUserId"],
    by_expiresAt: ["expiresAt"],
    by_creationTime: ["_creationTime"],
  }),
  authCodes: Object.freeze({ by_codeHash: ["codeHash"], by_expiresAt: ["expiresAt"], by_creationTime: ["_creationTime"] }),
} as const);

export type IndexName<T extends TableName> = keyof (typeof INDEXES)[T] & string;

/** The indexes an adapter keeps unique: an insert that repeats the values of one is refused. */
export const UNIQUE_INDEXES = Object.freeze({
  accounts: Object.freeze(["by_provider_providerUserId"] as const),
  sessions: Object.freeze(["by_sessionId"] as const),
  authCodes: Object.freeze(["by_codeHash"] as const),
} as const);
