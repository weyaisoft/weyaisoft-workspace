// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0022 REQ-0023 REQ-0024 REQ-0025 REQ-0068 ARC-0005 ARC-0013 ARC-0036 IMP-0014
// The server API (ARC-0013): the object server code calls as auth.api to read, list, ban, unban, revoke, edit metadata
// and delete users. Each method is one storage operation through the adapter, so its effect is atomic and the hooks
// run inside it; an error a hook throws is not caught and reaches the caller with nothing written. Refusals the
// operation commits or answers (not_found, already_ended and the like) are returned as outcomes, never thrown;
// a wrong argument is a TypeError from the operation. revokeSession revokes a live session as `admin` and answers
// already_ended, writing nothing, for one that had already ended (revoked, expired, or its user banned, deleted or
// revoked-all); revokeSession,
// revokeAllSessions, banUser and deleteUser are flag-first (ARC-0036), and deleteUser asks for no reverification,
// because server code is trusted. No HTTP route calls these methods (REQ-0022).
//
// The metadata types: AuthApiUser, which the server API returns, carries publicMetadata and privateMetadata; PublicUser,
// the user type for the React package, carries publicMetadata only, so privateMetadata is not reachable from it
// (REQ-0068). An app passes its two metadata shapes once, as the type arguments of createAuthApi.

import { LIST_USERS_PAGE_LIMIT } from "../storage/flows/admin.js";
import type {
  BanUserOutcome,
  DeleteUserStartOutcome,
  Metadata,
  RevokeAllSessionsOutcome,
  RevokeSessionOutcome,
  SetMetadataOutcome,
  Storage,
  UnbanUserOutcome,
  UserDoc,
} from "../storage/index.js";

export { LIST_USERS_PAGE_LIMIT };

/** A user as the server API returns them: both metadata objects, typed by the app. Times are milliseconds since the epoch. */
export interface AuthApiUser<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata> {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly bannedAt?: number;
  readonly deletedAt?: number;
  readonly revokedAllAt?: number;
  readonly publicMetadata: PublicMeta;
  readonly privateMetadata: PrivateMeta;
  /**
   * The email of the user's primary account, the earliest linked, or null when it has none. Display data only: no
   * decision about identity or access reads it, and two users may show the same address (REQ-0095).
   */
  readonly email: string | null;
}

/**
 * A user as the React package sees them: the fields GET /me returns (ARC-0022), with publicMetadata typed by the app
 * and no privateMetadata.
 */
export interface PublicUser<PublicMeta extends Metadata = Metadata> {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly createdAt: number;
  readonly publicMetadata: PublicMeta;
}

/** One page of listUsers. `nextCursor` is null when no user follows. */
export interface AuthUserPage<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata> {
  readonly users: readonly AuthApiUser<PublicMeta, PrivateMeta>[];
  readonly nextCursor: string | null;
}

/** listUsers' options: `cursor` is the `nextCursor` of the page before (none or null for the first page). */
export interface ListUsersOptions {
  readonly cursor?: string | null;
  /** 1 to LIST_USERS_PAGE_LIMIT; LIST_USERS_PAGE_LIMIT when left out. */
  readonly limit?: number;
}

export interface AuthApi<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata> {
  /** The user, or null when no user has that id. */
  getUser(userId: string): Promise<AuthApiUser<PublicMeta, PrivateMeta> | null>;
  /** One page of users in creation order. */
  listUsers(options?: ListUsersOptions): Promise<AuthUserPage<PublicMeta, PrivateMeta>>;
  /** Ends every session of the user at once and refuses their sessions until unbanUser. */
  banUser(userId: string): Promise<BanUserOutcome>;
  /** Lifts a ban; sessions from before the ban stay ended. */
  unbanUser(userId: string): Promise<UnbanUserOutcome>;
  /**
   * Revokes one live session, reason admin: `revoked`. A session that had already ended is `already_ended`, with
   * nothing written; no such session is `not_found`.
   */
  revokeSession(sessionId: string): Promise<RevokeSessionOutcome>;
  /** Ends every session of the user that exists now. */
  revokeAllSessions(userId: string): Promise<RevokeAllSessionsOutcome>;
  /** Replaces publicMetadata with `metadata`. */
  setPublicMetadata(userId: string, metadata: PublicMeta): Promise<SetMetadataOutcome>;
  /** Replaces privateMetadata with `metadata`. */
  setPrivateMetadata(userId: string, metadata: PrivateMeta): Promise<SetMetadataOutcome>;
  /** Starts deleting the user: access ends at once and the rows are removed in batches. No reverification. */
  deleteUser(userId: string): Promise<DeleteUserStartOutcome>;
}

/** The storage operations the server API calls; any adapter's Storage has them. */
export type AuthApiStorage = Pick<
  Storage,
  | "getUser"
  | "listUsers"
  | "banUser"
  | "unbanUser"
  | "revokeSession"
  | "revokeAllSessions"
  | "setPublicMetadata"
  | "setPrivateMetadata"
  | "deleteUserStart"
>;

const STORAGE_OPERATIONS = Object.freeze([
  "getUser",
  "listUsers",
  "banUser",
  "unbanUser",
  "revokeSession",
  "revokeAllSessions",
  "setPublicMetadata",
  "setPrivateMetadata",
  "deleteUserStart",
] as const satisfies readonly (keyof AuthApiStorage)[]);

const LIST_OPTION_KEYS: ReadonlySet<string | symbol> = new Set(["cursor", "limit"]);

/**
 * The user row as the server API returns it: every field by name, the row's own document id as `id`. Also reached
 * through @evo-auth/core/storage, so an adapter that sends a user to another system sends this same view (ARC-0064).
 */
export function toAuthApiUser<PublicMeta extends Metadata, PrivateMeta extends Metadata>(row: UserDoc): AuthApiUser<PublicMeta, PrivateMeta> {
  return {
    id: row._id,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.bannedAt === undefined ? {} : { bannedAt: row.bannedAt }),
    ...(row.deletedAt === undefined ? {} : { deletedAt: row.deletedAt }),
    ...(row.revokedAllAt === undefined ? {} : { revokedAllAt: row.revokedAllAt }),
    // The stored objects were written through the typed setters below, so they have the app's shapes.
    publicMetadata: row.publicMetadata as PublicMeta,
    privateMetadata: row.privateMetadata as PrivateMeta,
    email: row.email ?? null,
  };
}

/** Reads listUsers' options once into locals: an object holding only cursor and limit, or nothing. */
function listOptions(options: unknown): { cursor: string | null; limit: number } {
  if (options === undefined) return { cursor: null, limit: LIST_USERS_PAGE_LIMIT };
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("listUsers: options must be an object holding cursor and limit, or left out");
  }
  for (const key of Reflect.ownKeys(options)) {
    if (!LIST_OPTION_KEYS.has(key)) throw new TypeError("listUsers: options may hold only cursor and limit");
  }
  const { cursor, limit } = options as ListUsersOptions;
  return { cursor: cursor ?? null, limit: limit ?? LIST_USERS_PAGE_LIMIT };
}

/**
 * Makes the server API over a storage adapter. `storage` must have every operation of AuthApiStorage as a function;
 * anything else is a TypeError naming the missing operation, thrown here at start-up.
 */
export function createAuthApi<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata>(
  storage: AuthApiStorage,
): AuthApi<PublicMeta, PrivateMeta> {
  if (storage === null || typeof storage !== "object") throw new TypeError("createAuthApi: storage must be a storage adapter");
  for (const name of STORAGE_OPERATIONS) {
    if (typeof storage[name] !== "function") throw new TypeError(`createAuthApi: storage has no ${name} operation`);
  }

  return Object.freeze({
    async getUser(userId: string) {
      const row = await storage.getUser(userId);
      return row === null ? null : toAuthApiUser<PublicMeta, PrivateMeta>(row);
    },
    async listUsers(options?: ListUsersOptions) {
      const { cursor, limit } = listOptions(options);
      const page = await storage.listUsers(cursor, limit);
      return { users: page.users.map((row) => toAuthApiUser<PublicMeta, PrivateMeta>(row)), nextCursor: page.nextCursor };
    },
    banUser: (userId: string) => storage.banUser(userId),
    unbanUser: (userId: string) => storage.unbanUser(userId),
    revokeSession: (sessionId: string) => storage.revokeSession(sessionId, "admin"),
    revokeAllSessions: (userId: string) => storage.revokeAllSessions(userId),
    setPublicMetadata: (userId: string, metadata: PublicMeta) => storage.setPublicMetadata(userId, metadata),
    setPrivateMetadata: (userId: string, metadata: PrivateMeta) => storage.setPrivateMetadata(userId, metadata),
    deleteUser: (userId: string) => storage.deleteUserStart(userId),
  });
}
