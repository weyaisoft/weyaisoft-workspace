// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0006 REQ-0058 REQ-0072 REQ-0115 ARC-0058 ARC-0059 ARC-0060 ARC-0063 IMP-0073
// The node:sqlite driver module (ARC-0059). Every node:sqlite call of the package is in this file, so a change to the
// driver before it is Stable touches one file. The facts it relies on were measured on Node 26.3.0:
// - the class is DatabaseSync; a later Node renames it Database, so it is taken as Database ?? DatabaseSync;
// - undefined and booleans throw when bound, so only strings, numbers and null are bound: undefined becomes null and a
//   boolean 0 or 1;
// - an integer above 2^53 throws on read; setReadBigInts stays off, because no stored field goes above 2^53 and a read
//   that throws means the file is damaged;
// - an error is recognised by its errcode, never by its message text.
// Nothing the driver throws carries SQLite's message text, a file path or a bound value: every failure becomes a
// SqliteFailure that holds only the errcode.

import { closeSync, openSync } from "node:fs";
import * as sqlite from "node:sqlite";

type DatabaseClass = typeof sqlite.DatabaseSync;
type DatabaseInstance = InstanceType<DatabaseClass>;
type Statement = ReturnType<DatabaseInstance["prepare"]>;

const Database: DatabaseClass = (sqlite as unknown as { readonly Database?: DatabaseClass }).Database ?? sqlite.DatabaseSync;

/** A value the adapter hands to the driver. */
export type Bindable = string | number | boolean | null | undefined;

/** A value a row holds, as the driver reads it. */
export type SqlValue = string | number | null;

export type Row = Readonly<Record<string, SqlValue>>;

/** SQLite's extended result code for a UNIQUE constraint. */
export const SQLITE_CONSTRAINT_UNIQUE = 2067;
/** SQLite's result code for a database another connection holds locked past busy_timeout. */
export const SQLITE_BUSY = 5;

/** A failure of the database or the driver. It holds the SQLite errcode, when there is one, and nothing else. */
export class SqliteFailure extends Error {
  readonly errcode: number | undefined;
  constructor(errcode: number | undefined) {
    super(errcode === undefined ? "the SQLite driver refused the call" : `the SQLite database failed with error code ${errcode}`);
    this.name = "SqliteFailure";
    this.errcode = errcode;
  }
}

function failure(error: unknown): SqliteFailure {
  if (error instanceof SqliteFailure) return error;
  const errcode = (error as { readonly errcode?: unknown } | null)?.errcode;
  return new SqliteFailure(typeof errcode === "number" ? errcode : undefined);
}

function bound(value: Bindable): string | number | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    // NaN would be stored as NULL and an infinity as REAL: neither is a value a field holds.
    if (!Number.isFinite(value)) throw new TypeError("a stored number must be finite");
    return value;
  }
  throw new TypeError("only strings, numbers, booleans, null and undefined are stored");
}

function read(row: Record<string, unknown>): Row {
  return row as Row;
}

/** One connection to one database file, with a cache of its prepared statements. */
export interface Connection {
  /** Runs SQL text with no bound values: schema statements, pragmas, BEGIN, COMMIT and ROLLBACK. */
  exec(sql: string): void;
  /** Runs one statement and returns the number of rows it changed. */
  run(sql: string, values: readonly Bindable[]): number;
  get(sql: string, values: readonly Bindable[]): Row | undefined;
  all(sql: string, values: readonly Bindable[]): Row[];
  /** True while a transaction is open on this connection. */
  readonly inTransaction: boolean;
  // trace: REQ-0116 ARC-0061 IMP-0075
  /** Drops the cached prepared statements, so each is prepared again against the current schema after a migration. */
  forgetStatements(): void;
  close(): void;
}

/**
 * Creates the file when it does not exist, with mode 0600 (owner read and write) on POSIX, then opens it. On Windows
 * the mode only clears the read-only flag: the file's access is whatever the folder it is created in grants.
 */
export function openConnection(path: string): Connection {
  try {
    closeSync(openSync(path, "wx", 0o600));
  } catch (error) {
    const code = (error as { readonly code?: unknown } | null)?.code;
    if (code !== "EEXIST") throw new Error(`the database file could not be created (${typeof code === "string" ? code : "unknown error"})`);
  }
  let database: DatabaseInstance;
  try {
    database = new Database(path);
  } catch (error) {
    throw failure(error);
  }
  const statements = new Map<string, Statement>();
  const prepared = (sql: string): Statement => {
    let statement = statements.get(sql);
    if (statement === undefined) {
      statement = database.prepare(sql);
      statements.set(sql, statement);
    }
    return statement;
  };
  const guard = <R>(work: () => R): R => {
    try {
      return work();
    } catch (error) {
      throw failure(error);
    }
  };
  return {
    exec: (sql) => guard(() => database.exec(sql)),
    run(sql, values) {
      const args = values.map(bound);
      return guard(() => Number(prepared(sql).run(...args).changes));
    },
    get(sql, values) {
      const args = values.map(bound);
      return guard(() => {
        const row = prepared(sql).get(...args);
        return row === undefined ? undefined : read(row);
      });
    },
    all(sql, values) {
      const args = values.map(bound);
      return guard(() => prepared(sql).all(...args).map(read));
    },
    get inTransaction() {
      return database.isOpen && database.isTransaction;
    },
    forgetStatements: () => statements.clear(),
    close: () =>
      guard(() => {
        statements.clear();
        database.close();
      }),
  };
}
