// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0116 ARC-0061 IMP-0075
// Schema versions and migrations (ARC-0061). The file's version is PRAGMA user_version; SCHEMA_VERSION is the version
// this package writes and reads, and MIGRATIONS is the ordered list of steps that bring an older file to it.
//
// Opening a file decides, from reads alone:
//   - version 0 with no tables: a new file, which the caller creates at SCHEMA_VERSION;
//   - SCHEMA_VERSION: opened as it is;
//   - older, with a step for every version after it: migrated;
//   - anything else (newer, version 0 with tables, older than the list reaches): refused, naming both versions, and
//     nothing in the file is changed.
// A migration from version N first copies the file, outside any transaction, to <file>.pre-vN-<timestamp>.bak beside
// it, then takes BEGIN EXCLUSIVE and reads user_version again, since another process may have migrated the file after
// the decision. If it is no longer N, the copy is removed and the decision is made again. Otherwise every step from N
// to SCHEMA_VERSION runs in order in that one transaction, user_version is set and the transaction commits. A step
// that throws rolls all of them back: the file stays at N, and the copy is kept.
//
// Rows are JSON, so an optional field or a widened union needs no step; a newly indexed field needs a column filled
// from the JSON and its index, which indexedFieldStep gives, and a new core table needs its table and indexes, which
// newTableStep gives.

import { basename } from "node:path";
import type { TableName } from "@evo-auth/core/storage";
import { copyInto, removeCopy, reserveCopy } from "./backup.js";
import { SQLITE_BUSY, SqliteFailure, type Connection } from "./driver.js";
import { SCHEMA_VERSION, TABLES, WEBHOOK_DELIVERIES_TABLE, quoted, schemaStatements, webhookStatements } from "./schema.js";

/** What a step is given: the connection, inside the migration's transaction. */
export type MigrationConnection = Pick<Connection, "exec" | "run" | "get" | "all">;

/** One step: synchronous SQL built from constants, run inside the migration's transaction. */
export type MigrationStep = (connection: MigrationConnection) => void;

/** The step that brings a file from version - 1 to version. */
export interface Migration {
  readonly version: number;
  readonly step: MigrationStep;
}

/**
 * The steps from each earlier version to SCHEMA_VERSION, in order. Version 2 adds the passkeys table and its indexes
 * (ARC-0076); version 3 adds the organizations, memberships and invitations tables and their indexes (ARC-0081). The two
 * fields version 3 adds to existing tables, sessions.activeOrganizationId and users.lastActiveOrganizationId, are
 * optional, unindexed and in the JSON, so they need no step. Version 3 also rebuilds webhook_deliveries without its
 * check on the event type, which listed the three user events, so the organisation events (ARC-0089) can be written.
 * Version 4 adds the emailChallenges table and its indexes (ARC-0096); version 5 the passwords table and its indexes
 * (ARC-0100), and the emailChallenges column and index by userId, which a file migrated from before version 4 already
 * has, since version 4's step creates the table as a new file holds it. Version 6 adds the secondFactors table and its
 * indexes (ARC-0115); the field it adds to emailChallenges, codesLeft, is optional, unindexed and in the JSON, so it needs
 * no step. Version 7 adds the signInChallenges table and its indexes (ARC-0116).
 * Version 8 is passkey sign-up (ARC-0126): the fields it adds, emailChallenges.verifiedAt, userHandle and noticedAt and
 * users.passkeyUserHandle, are optional, unindexed and in the JSON, so its step changes no table; the version still moves,
 * so a release from before it, which would compare a sign-up passkey's handle with the user's id and refuse every sign-in
 * with it, refuses the file instead of running against it. Version 9 is usernames (review 18 section 4, ARC-0135): the
 * users column username, filled from each row's JSON, with its index and its unique index, so two users can never hold
 * one name and a release from before it, which knows nothing of usernames, refuses the file. Every other table belongs
 * to version 1.
 */
export const MIGRATIONS: readonly Migration[] = Object.freeze([
  Object.freeze({ version: 2, step: newTableStep("passkeys") }),
  Object.freeze({
    version: 3,
    step: steps(newTableStep("organizations"), newTableStep("memberships"), newTableStep("invitations"), rebuildWebhookDeliveriesStep()),
  }),
  Object.freeze({ version: 4, step: newTableStep("emailChallenges") }),
  Object.freeze({ version: 5, step: steps(newTableStep("passwords"), missingFieldStep("emailChallenges", "userId")) }),
  Object.freeze({ version: 6, step: newTableStep("secondFactors") }),
  Object.freeze({ version: 7, step: newTableStep("signInChallenges") }),
  Object.freeze({ version: 8, step: steps() }),
  Object.freeze({ version: 9, step: missingFieldStep("users", "username") }),
]);

/** One step that runs the given steps in order, in the migration's one transaction. */
function steps(...each: readonly MigrationStep[]): MigrationStep {
  return (connection) => {
    for (const step of each) step(connection);
  };
}

/** indexedFieldStep for `table`.`field`, run only when the table has no such column yet. */
function missingFieldStep(table: TableName, field: string): MigrationStep {
  return (connection) => {
    if (connection.get(`SELECT 1 AS "found" FROM pragma_table_info(?) WHERE "name" = ?`, [table, field]) === undefined) indexedFieldStep(table, field)(connection);
  };
}

/** The version a file is brought to and the steps that bring it there. */
export interface SchemaPlan {
  readonly version: number;
  readonly migrations: readonly Migration[];
}

export const SCHEMA_PLAN: SchemaPlan = Object.freeze({ version: SCHEMA_VERSION, migrations: MIGRATIONS });

/** The refusal of a file whose version this package neither opens nor migrates. It names both versions. */
export class SchemaVersionRefusal extends Error {
  readonly found: number;
  readonly reads: number;
  constructor(found: number, reads: number, detail = "") {
    super(`the database file is at schema version ${found}; this version of @evo-auth/server reads version ${reads}${detail}`);
    this.name = "SchemaVersionRefusal";
    this.found = found;
    this.reads = reads;
  }
}

/** What opening did to the file's schema. backup is the path of the copy written before the migration. */
export type Settled =
  | { readonly kind: "fresh" }
  | { readonly kind: "current"; readonly version: number }
  | { readonly kind: "migrated"; readonly from: number; readonly to: number; readonly backup: string };

/** A point inside a migration where a test acts: after the copy is written and before BEGIN EXCLUSIVE. */
export interface MigrationSeams {
  readonly afterBackup?: () => void;
}

/** The file's user_version. */
export function readVersion(connection: MigrationConnection): number {
  return Number(connection.get("PRAGMA user_version", [])?.["user_version"]);
}

/** The number of tables, indexes, views and triggers in the file. */
export function countObjects(connection: MigrationConnection): number {
  return Number(connection.get(`SELECT count(*) AS "count" FROM "sqlite_schema"`, [])?.["count"]);
}

function checkPlan(plan: SchemaPlan): void {
  const { version, migrations } = plan;
  const consecutive = migrations.every(
    (migration, i) => Number.isInteger(migration.version) && migration.version >= 2 && (i === 0 || migration.version === (migrations[i - 1] as Migration).version + 1),
  );
  const last = migrations[migrations.length - 1];
  if (!Number.isInteger(version) || version < 1 || !consecutive || (last !== undefined && last.version !== version)) {
    throw new Error("the migration list must hold consecutive versions from 2 or later, ending at the schema version");
  }
}

/** The oldest version the plan's steps can bring to its version. */
function oldestMigratable(plan: SchemaPlan): number {
  const first = plan.migrations[0];
  return first === undefined ? plan.version : first.version - 1;
}

/** UTC to the second, sortable, with no character a Windows or POSIX file name refuses: 20261113T104512Z. */
export function timestamp(at: number): string {
  return `${new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
}

/**
 * Writes the copy before a migration from `from` to <file>.pre-v<from>-<timestamp>.bak, or, when that name is taken,
 * to the first free one of <file>.pre-v<from>-<timestamp>-2.bak, -3 and on. No existing file is ever replaced.
 */
function writeMigrationCopy(connection: Connection, path: string, from: number, at: number): string {
  const stamp = timestamp(at);
  for (let n = 1; ; n += 1) {
    const target = `${path}.pre-v${from}-${stamp}${n === 1 ? "" : `-${n}`}.bak`;
    if (!reserveCopy(target)) continue;
    copyInto(connection, target);
    return target;
  }
}

function inUse(from: number): Error {
  return new Error(`the database file is in use by another connection, so it was not migrated from schema version ${from}; it is unchanged`);
}

function isBusy(error: unknown): boolean {
  return error instanceof SqliteFailure && error.errcode === SQLITE_BUSY;
}

/** Migrates the file from `from` to the plan's version; null when the recheck found another version. */
function migrateFrom(connection: Connection, path: string, plan: SchemaPlan, from: number, at: number, seams: MigrationSeams): Settled | null {
  let backup: string;
  try {
    backup = writeMigrationCopy(connection, path, from, at);
  } catch (error) {
    throw isBusy(error) ? inUse(from) : error;
  }
  seams.afterBackup?.();
  try {
    connection.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    // The file is unchanged, so the copy is removed: the next start writes a new one, and copies of a file that was
    // never migrated do not pile up beside it.
    removeCopy(backup);
    throw isBusy(error) ? inUse(from) : error;
  }
  try {
    if (readVersion(connection) !== from) {
      // Another process changed the version after the decision. The copy may already hold that change under a name
      // that says version N, and a process of this package that migrated the file wrote its own copy first.
      connection.exec("ROLLBACK");
      removeCopy(backup);
      return null;
    }
    for (const migration of plan.migrations) {
      if (migration.version <= from) continue;
      try {
        migration.step(connection);
      } catch (error) {
        const code = error instanceof SqliteFailure && error.errcode !== undefined ? ` (SQLite error code ${error.errcode})` : "";
        throw new Error(`the migration to schema version ${migration.version} failed${code}; the database file is unchanged at version ${from}, and the copy ${basename(backup)} is kept`);
      }
    }
    connection.exec(`PRAGMA user_version = ${plan.version}`);
    connection.exec("COMMIT");
  } catch (error) {
    if (connection.inTransaction) connection.exec("ROLLBACK");
    throw error;
  }
  // Statements prepared before the migration were prepared against the old schema.
  connection.forgetStatements();
  return { kind: "migrated", from, to: plan.version, backup };
}

/**
 * Decides what the file is and migrates an older one. It writes nothing, not even a pragma, to a file it finds fresh,
 * current or refused; the caller creates a fresh file's tables. `at` gives the time in the copy's name.
 */
export function settleVersion(connection: Connection, path: string, plan: SchemaPlan, at: () => number, seams: MigrationSeams = {}): Settled {
  checkPlan(plan);
  for (;;) {
    const version = readVersion(connection);
    if (version === 0 && countObjects(connection) === 0) return { kind: "fresh" };
    if (version === plan.version) return { kind: "current", version };
    if (version < 1 || version > plan.version) throw new SchemaVersionRefusal(version, plan.version);
    if (version < oldestMigratable(plan)) throw new SchemaVersionRefusal(version, plan.version, ", and has no migration from it");
    const migrated = migrateFrom(connection, path, plan, version, at(), seams);
    if (migrated !== null) return migrated;
  }
}

/**
 * The step for a core table added after version 1: it creates the table and every index over it, with exactly the
 * statements schema.ts gives a new file, so a migrated file and a new one hold the same table.
 */
export function newTableStep(table: TableName): MigrationStep {
  const name = quoted(table);
  const statements = schemaStatements().filter(
    (statement) => statement.startsWith(`CREATE TABLE ${name} (`) || (/^CREATE (UNIQUE )?INDEX /.test(statement) && statement.includes(` ON ${name} (`)),
  );
  if (!statements[0]?.startsWith("CREATE TABLE ")) throw new Error(`${String(table)} is not a table of the schema`);
  return (connection) => {
    for (const statement of statements) connection.exec(statement);
  };
}

/**
 * The step that replaces webhook_deliveries with the table schema.ts gives a new file, every row kept with its seq, so
 * a migrated file and a new one hold the same table. The old table is renamed aside, its index dropped, the new table
 * and index created from schema.ts's own statements, the rows copied, and the old table dropped.
 */
export function rebuildWebhookDeliveriesStep(): MigrationStep {
  const name = quoted(WEBHOOK_DELIVERIES_TABLE);
  const old = quoted(`${WEBHOOK_DELIVERIES_TABLE}_before_events`);
  const statements = webhookStatements();
  const columns = ["seq", "id", "endpointId", "type", "body", "firstAttemptAt", "nextAttemptAt", "attempts", "state"].map(quoted).join(", ");
  return (connection) => {
    connection.exec(`ALTER TABLE ${name} RENAME TO ${old}`);
    connection.exec(`DROP INDEX ${quoted(`${WEBHOOK_DELIVERIES_TABLE}_by_state_nextAttemptAt`)}`);
    for (const statement of statements) connection.exec(statement);
    connection.exec(`INSERT INTO ${name} (${columns}) SELECT ${columns} FROM ${old}`);
    connection.exec(`DROP TABLE ${old}`);
  };
}

/** The parenthesised column list at the end of a CREATE INDEX statement. */
const INDEX_COLUMNS = /\(([^()]*)\)$/;

/**
 * The step for a newly indexed field: it adds the field's column, fills it from each row's JSON and creates every index
 * over it, with the column type, index names and index columns schema.ts gives a new file. A row whose value is not of
 * the column's type fails the step, naming the table and field. ALTER TABLE adds the column at the end of the table,
 * so a migrated table reads as a new one when the field is the last of its table in INDEXED_COLUMN_TYPES.
 */
export function indexedFieldStep(table: TableName, field: string): MigrationStep {
  const shape = TABLES.get(table);
  const column = shape?.columns.find((candidate) => candidate.field === field);
  if (shape === undefined || column === undefined) throw new Error(`${String(table)}.${field} is not an indexed field`);
  const name = quoted(shape.name);
  const indexes = schemaStatements().filter(
    (statement) =>
      /^CREATE (UNIQUE )?INDEX /.test(statement) && statement.includes(` ON ${name} (`) && (INDEX_COLUMNS.exec(statement)?.[1] ?? "").split(", ").includes(quoted(field)),
  );
  const allowed = column.type === "TEXT" ? "'text', 'null'" : "'integer', 'true', 'false', 'null'";
  const jsonPath = `$.${field}`;
  return (connection) => {
    connection.exec(`ALTER TABLE ${name} ADD COLUMN ${quoted(field)} ${column.type}`);
    const mistyped = connection.get(`SELECT 1 AS "found" FROM ${name} WHERE json_type("doc", ?) NOT IN (${allowed}) LIMIT 1`, [jsonPath]);
    if (mistyped !== undefined) throw new Error(`${shape.name}.${field}: a row holds a value that is not of the column's type ${column.type}`);
    connection.run(`UPDATE ${name} SET ${quoted(field)} = json_extract("doc", ?)`, [jsonPath]);
    for (const statement of indexes) connection.exec(statement);
  };
}
