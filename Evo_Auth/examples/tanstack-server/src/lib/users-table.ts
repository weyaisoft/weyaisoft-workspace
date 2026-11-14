// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The app's own users table: its copy of the users the Evo Auth server tells it about by webhook, in one node:sqlite
// file. One row per user, holding only what a webhook's user carries and the page shows. A user.created or user.updated
// delivery writes the row unless the table already holds a newer one (an older delivery arriving late changes
// nothing), and user.deleted removes it. Every delivery's id is kept with its type and the time it arrived, so a
// delivery seen before is recognised and changes nothing, and the page can say when the last one came.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { UserChangeEvent } from "@evo-auth/core";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id           TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  email        TEXT,
  avatar_url   TEXT,
  banned_at    INTEGER,
  updated_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS users_by_updated_at ON users (updated_at DESC);
CREATE TABLE IF NOT EXISTS deliveries (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  changed     INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS deliveries_by_received_at ON deliveries (received_at DESC);
`;

/** One user as the table keeps it. Times are milliseconds since the epoch. */
export interface UserRow {
  readonly id: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly avatarUrl: string | null;
  readonly bannedAt: number | null;
  /** The user's updatedAt from the delivery that last wrote the row: when the change was made on the server. */
  readonly updatedAt: number;
}

/** The last delivery the app received. */
export interface LastDelivery {
  readonly type: UserChangeEvent["type"];
  readonly userId: string;
  readonly receivedAt: number;
  /** Whether it wrote or removed a row; false for an older delivery that arrived after a newer one. */
  readonly changed: boolean;
}

/** What applying a delivery did: written or removed a row, found nothing to change, or recognised its id. */
export type ApplyResult = "changed" | "unchanged" | "duplicate";

export interface UsersTable {
  /** Applies a verified delivery once, in one transaction; `receivedAt` is when it arrived. */
  apply(deliveryId: string, event: UserChangeEvent, receivedAt: number): ApplyResult;
  /** Every user, most recently updated first. */
  list(): UserRow[];
  /** The last delivery received, or null when none has arrived. */
  lastDelivery(): LastDelivery | null;
  close(): void;
}

interface StoredUser {
  id: string;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
  banned_at: number | null;
  updated_at: number;
}

interface StoredDelivery {
  type: UserChangeEvent["type"];
  user_id: string;
  received_at: number;
  changed: number;
}

/** Opens (and creates, with its folder) the table's file at `path`. */
export function openUsersTable(path: string): UsersTable {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);

  const seen = db.prepare("SELECT 1 FROM deliveries WHERE id = ?");
  const record = db.prepare("INSERT INTO deliveries (id, type, user_id, received_at, changed) VALUES (?, ?, ?, ?, ?)");
  // The row is replaced only by a delivery at least as new as the one that wrote it.
  const upsert = db.prepare(`
    INSERT INTO users (id, display_name, email, avatar_url, banned_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET
      display_name = excluded.display_name, email = excluded.email, avatar_url = excluded.avatar_url,
      banned_at = excluded.banned_at, updated_at = excluded.updated_at
    WHERE excluded.updated_at >= users.updated_at`);
  const remove = db.prepare("DELETE FROM users WHERE id = ?");
  const all = db.prepare("SELECT id, display_name, email, avatar_url, banned_at, updated_at FROM users ORDER BY updated_at DESC, id");
  const last = db.prepare("SELECT type, user_id, received_at, changed FROM deliveries ORDER BY received_at DESC, rowid DESC LIMIT 1");

  function write(event: UserChangeEvent): { userId: string; changed: boolean } {
    if (event.type === "user.deleted") {
      return { userId: event.data.id, changed: Number(remove.run(event.data.id).changes) > 0 };
    }
    const { user } = event.data;
    const result = upsert.run(user.id, user.displayName, user.email, user.avatarUrl, user.bannedAt ?? null, user.updatedAt);
    return { userId: user.id, changed: Number(result.changes) > 0 };
  }

  return {
    apply(deliveryId, event, receivedAt) {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (seen.get(deliveryId) !== undefined) {
          db.exec("COMMIT");
          return "duplicate";
        }
        const { userId, changed } = write(event);
        record.run(deliveryId, event.type, userId, receivedAt, changed ? 1 : 0);
        db.exec("COMMIT");
        return changed ? "changed" : "unchanged";
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    list() {
      return (all.all() as unknown as StoredUser[]).map((row) => ({
        id: row.id,
        displayName: row.display_name,
        email: row.email,
        avatarUrl: row.avatar_url,
        bannedAt: row.banned_at,
        updatedAt: row.updated_at,
      }));
    },
    lastDelivery() {
      const row = last.get() as unknown as StoredDelivery | undefined;
      if (row === undefined) return null;
      return { type: row.type, userId: row.user_id, receivedAt: row.received_at, changed: row.changed === 1 };
    },
    close() {
      db.close();
    },
  };
}
