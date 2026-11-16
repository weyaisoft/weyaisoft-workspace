// SPDX-License-Identifier: MIT
// The server API's view of a user (ARC-0013), apart from the rest of the server API so the storage entry can give it to
// an adapter that sends users to another system as signed webhooks (ARC-0064) without loading the configuration code.

import type { Metadata, UserDoc } from "../storage/records.js";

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
  /**
   * The user's username (review 18 section 6, ARC-0140): a second name for their email account's password, in its stored
   * lower-case form, or null when they hold none. Carried whether or not usernames.enabled is on.
   */
  readonly username: string | null;
}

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
    username: row.username ?? null,
  };
}
