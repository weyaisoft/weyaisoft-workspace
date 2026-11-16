// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0006 REQ-0058 REQ-0072 REQ-0115 REQ-0117 ARC-0058 ARC-0060 ARC-0062 IMP-0073 IMP-0074
// The SQLite schema, generated from core's TABLE_NAMES, INDEXES and UNIQUE_INDEXES (ARC-0060): there is no hand-kept
// list of tables, columns or indexes. A new file is created at SCHEMA_VERSION; an older one is brought to it by the
// steps in migrations.ts. Version 2 added the passkeys table (ARC-0076); version 3 the organizations, memberships and
// invitations tables (ARC-0081); version 4 the emailChallenges table (ARC-0096); version 5 the passwords table
// (ARC-0100) and the emailChallenges index by userId; version 6 the secondFactors table (ARC-0115); version 7 the
// signInChallenges table (ARC-0116); version 8 passkey sign-up's fields (ARC-0126), which live in the JSON and change no
// table; version 9 the users column and unique index by username (review 18 section 4, ARC-0135). Each core table is
// STRICT with
//   seq INTEGER PRIMARY KEY AUTOINCREMENT   the insertion order, the last tie-break; it never leaves the adapter
//   _id TEXT UNIQUE, _creationTime INTEGER  the document id and the insertion time in milliseconds
//   doc TEXT                                the row's fields as JSON
// and one column per indexed field, written beside the JSON. Each INDEXES entry is an SQL index over (field...,
// _creationTime, seq), by_creationTime over (_creationTime, seq), and each UNIQUE_INDEXES entry is also a unique SQL
// index over its fields. AUTOINCREMENT keeps seq from reusing the number of a deleted highest row.
//
// The jobs table (ARC-0062) is the server's own: id, runAt and the ScheduledJob as JSON, with seq ordering jobs due
// at the same time, and attempts, the failed runs so far. runner_lease, also the server's own, names the one server
// that runs the jobs. webhook_deliveries (ARC-0064), the server's too, is the outbox of signed webhooks: one row per
// endpoint for each user change, written in the change's own transaction.
//
// Core declares a field's type only in TypeScript, so the column type of each indexed field is written in
// INDEXED_COLUMN_TYPES below, checked against core's declarations by the compiler (the field exists, its type gives that
// column type) and against INDEXES when the module loads (every indexed field has an entry).

import { INDEXES, TABLE_NAMES, UNIQUE_INDEXES, type TableFields, type TableName } from "@evo-auth/core/storage";

/** The schema version this package writes and reads, kept in PRAGMA user_version. */
export const SCHEMA_VERSION = 9;

export const JOBS_TABLE = "jobs";
export const LEASE_TABLE = "runner_lease";
// trace: REQ-0024 REQ-0118 ARC-0064 IMP-0077
export const WEBHOOK_DELIVERIES_TABLE = "webhook_deliveries";

type ColumnType = "INTEGER" | "TEXT";

/** The column type a declared field type gets: TEXT for strings, INTEGER for times, counts and booleans (0 or 1). */
type ColumnTypeOf<V> = [NonNullable<V>] extends [string] ? "TEXT" : [NonNullable<V>] extends [number | boolean] ? "INTEGER" : never;

// Core's declarations type INDEXES as string[] per index, so the compiler can check that each entry names a field of
// the table with the column type its declared type gets, but not that every indexed field has an entry. That part is
// checked when this module loads (shapeOf below refuses an indexed field with no entry) and by the package's tests.
type IndexedColumnTypes = {
  readonly [T in TableName]: { readonly [F in keyof TableFields[T]]?: ColumnTypeOf<TableFields[T][F]> };
};

/** The column type of every indexed field. */
export const INDEXED_COLUMN_TYPES = Object.freeze({
  users: { bannedAt: "INTEGER", username: "TEXT" },
  accounts: { provider: "TEXT", providerUserId: "TEXT", userId: "TEXT", loginLower: "TEXT", emailLower: "TEXT" },
  sessions: { sessionId: "TEXT", userId: "TEXT", purgeAt: "INTEGER" },
  rateLimits: { key: "TEXT", expiresAt: "INTEGER" },
  cleanupJobs: { key: "TEXT" },
  authEvents: { at: "INTEGER", userId: "TEXT", actorUserId: "TEXT", expiresAt: "INTEGER" },
  authCodes: { codeHash: "TEXT", expiresAt: "INTEGER" },
  passkeys: { userId: "TEXT", credentialIdHash: "TEXT" },
  organizations: { slug: "TEXT" },
  memberships: { organizationId: "TEXT", userId: "TEXT" },
  invitations: { tokenHash: "TEXT", organizationId: "TEXT", expiresAt: "INTEGER" },
  emailChallenges: { linkHash: "TEXT", emailLower: "TEXT", expiresAt: "INTEGER", userId: "TEXT" },
  passwords: { accountId: "TEXT" },
  secondFactors: { userId: "TEXT", kind: "TEXT", confirmedAt: "INTEGER", createdAt: "INTEGER" },
  signInChallenges: { challengeId: "TEXT", expiresAt: "INTEGER", userId: "TEXT" },
} as const satisfies IndexedColumnTypes);

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * An identifier as SQL text, quoted. Every identifier comes from core's constants or this module, never from a
 * request; one that is not a plain name is refused all the same, so no text can leave its quotes.
 */
export function quoted(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error("an SQL identifier must be a plain name");
  return `"${name}"`;
}

/** An indexed column of a table: its field name and type. */
export interface IndexedColumn {
  readonly field: string;
  readonly type: ColumnType;
}

/** What the adapter needs to know about one core table. */
export interface TableShape {
  readonly name: TableName;
  readonly columns: readonly IndexedColumn[];
  /** Each index by name: its fields, and the columns it orders by, the fields followed by _creationTime and seq. */
  readonly indexes: ReadonlyMap<string, { readonly fields: readonly string[]; readonly order: readonly string[] }>;
  readonly unique: readonly string[];
}

function shapeOf(table: TableName): TableShape {
  const types = INDEXED_COLUMN_TYPES[table] as Readonly<Record<string, ColumnType>>;
  const indexes = new Map<string, { fields: readonly string[]; order: readonly string[] }>();
  for (const [index, fields] of Object.entries(INDEXES[table] as Readonly<Record<string, readonly string[]>>)) {
    const named = fields.filter((field) => field !== "_creationTime");
    for (const field of named) if (types[field] === undefined) throw new Error(`${table}.${field} is indexed and has no column type`);
    indexes.set(index, { fields, order: [...new Set([...fields, "_creationTime", "seq"])] });
  }
  const columns = Object.keys(types).map((field) => ({ field, type: types[field] as ColumnType }));
  const unique = (UNIQUE_INDEXES as Partial<Record<TableName, readonly string[]>>)[table] ?? [];
  return { name: table, columns, indexes, unique };
}

export const TABLES: ReadonlyMap<TableName, TableShape> = new Map(TABLE_NAMES.map((table) => [table, shapeOf(table)]));

/**
 * The runner's own table (ARC-0062): runner_lease holds at most one row, the server that runs the jobs and when its
 * lease expires. The jobs table's attempts column counts a job's failed runs; after a failure its runAt is the next
 * attempt, so both survive a restart.
 */
function runnerStatements(): string[] {
  return [
    `CREATE TABLE ${quoted(LEASE_TABLE)} (${quoted("id")} INTEGER PRIMARY KEY CHECK (${quoted("id")} = 1), ${quoted("holder")} TEXT NOT NULL, ${quoted("expiresAt")} INTEGER NOT NULL) STRICT`,
  ];
}

// trace: REQ-0024 REQ-0118 ARC-0064 IMP-0077
/**
 * The outbox of signed webhooks (ARC-0064): one row per delivery, an endpoint and an event. id is the delivery's
 * webhook-id, the same on every attempt; body is the JSON sent, exactly as signed. firstAttemptAt is empty until the
 * first attempt, and the give-up is counted from it; nextAttemptAt is when the delivery is next due; attempts counts
 * the attempts made. state is pending until a 2xx answer makes it delivered, or the give-up makes it failed; a failed
 * row is kept. seq orders deliveries due at the same time. type is the event's name, which the writer takes from a
 * fixed list (the organisation events joined the user events in version 3), so no column rule repeats the list.
 */
export function webhookStatements(): string[] {
  const table = quoted(WEBHOOK_DELIVERIES_TABLE);
  return [
    `CREATE TABLE ${table} (${[
      `${quoted("seq")} INTEGER PRIMARY KEY AUTOINCREMENT`,
      `${quoted("id")} TEXT NOT NULL UNIQUE`,
      `${quoted("endpointId")} TEXT NOT NULL`,
      `${quoted("type")} TEXT NOT NULL`,
      `${quoted("body")} TEXT NOT NULL`,
      `${quoted("firstAttemptAt")} INTEGER`,
      `${quoted("nextAttemptAt")} INTEGER NOT NULL`,
      `${quoted("attempts")} INTEGER NOT NULL DEFAULT 0`,
      `${quoted("state")} TEXT NOT NULL CHECK (${quoted("state")} IN ('pending', 'delivered', 'failed'))`,
    ].join(", ")}) STRICT`,
    `CREATE INDEX ${quoted(`${WEBHOOK_DELIVERIES_TABLE}_by_state_nextAttemptAt`)} ON ${table} (${quoted("state")}, ${quoted("nextAttemptAt")}, ${quoted("seq")})`,
  ];
}

/** The statements that create the current version's tables and indexes, in order. */
export function schemaStatements(): string[] {
  const statements: string[] = [];
  for (const shape of TABLES.values()) {
    const table = quoted(shape.name);
    const columns = [
      `${quoted("seq")} INTEGER PRIMARY KEY AUTOINCREMENT`,
      `${quoted("_id")} TEXT NOT NULL UNIQUE`,
      `${quoted("_creationTime")} INTEGER NOT NULL`,
      `${quoted("doc")} TEXT NOT NULL`,
      ...shape.columns.map((column) => `${quoted(column.field)} ${column.type}`),
    ];
    statements.push(`CREATE TABLE ${table} (${columns.join(", ")}) STRICT`);
    for (const [index, { order }] of shape.indexes) {
      statements.push(`CREATE INDEX ${quoted(`${shape.name}_${index}`)} ON ${table} (${order.map(quoted).join(", ")})`);
    }
    for (const index of shape.unique) {
      const fields = shape.indexes.get(index)?.fields ?? [];
      statements.push(`CREATE UNIQUE INDEX ${quoted(`${shape.name}_${index}_unique`)} ON ${table} (${fields.map(quoted).join(", ")})`);
    }
  }
  const jobs = quoted(JOBS_TABLE);
  statements.push(
    `CREATE TABLE ${jobs} (${quoted("seq")} INTEGER PRIMARY KEY AUTOINCREMENT, ${quoted("id")} TEXT NOT NULL UNIQUE, ${quoted("runAt")} INTEGER NOT NULL, ${quoted("job")} TEXT NOT NULL, ${quoted("attempts")} INTEGER NOT NULL DEFAULT 0) STRICT`,
    `CREATE INDEX ${quoted(`${JOBS_TABLE}_by_runAt`)} ON ${jobs} (${quoted("runAt")}, ${quoted("seq")})`,
    ...runnerStatements(),
    ...webhookStatements(),
  );
  return statements;
}
