// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0006 REQ-0058 REQ-0072 REQ-0115 REQ-0117 REQ-0119 ARC-0058 ARC-0060 ARC-0062 ARC-0063 ARC-0065 IMP-0073 IMP-0074 IMP-0076
// The SQLite storage adapter (ARC-0060). One connection per adapter, in WAL mode with busy_timeout 5000 ms and
// synchronous=FULL, fixed: a lost last commit could bring a revoked session back, undo a ban or drop a revoke-all.
// Every operation runs core's flow function inside BEGIN IMMEDIATE ... COMMIT, one operation at a time through an
// in-process queue, because the flows await between reads and the driver is synchronous. A throw, a hook's included,
// rolls back and reaches the caller unchanged; an operation resolves only after COMMIT has returned, so a token is
// never signed for a change that is not on disk (ARC-0063).
//
// The adapter takes no settings or hooks: operations(context) gives the storage operations, each run with that
// context's settings and hooks (ARC-0058).

import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import {
  OPERATION_NAMES,
  flows,
  type Doc,
  type IndexName,
  type IndexRange,
  type IndexValue,
  type OperationContext,
  type OperationName,
  type Patch,
  type ScheduledJob,
  type Storage,
  type TableFields,
  type TableName,
  type Transaction,
} from "@evo-auth/core/storage";
import { SQLITE_CONSTRAINT_UNIQUE, SqliteFailure, openConnection, type Bindable, type Connection, type Row, type SqlValue } from "./driver.js";
import { JOBS_TABLE, TABLES, quoted, schemaStatements, type IndexedColumn, type TableShape } from "./schema.js";
// trace: REQ-0116 ARC-0061 IMP-0075
import { backupTo } from "./backup.js";
import { SCHEMA_PLAN, SchemaVersionRefusal, settleVersion, type MigrationSeams, type SchemaPlan, type Settled } from "./migrations.js";

/** The adapter's time source: the time of each operation is read from it once, when the operation starts. */
export interface SqliteClock {
  now(): number;
}

export interface SqliteStorageOptions {
  /** The database file. It is created, with mode 0600 on POSIX, when it does not exist. */
  readonly path: string;
  /** Defaults to the system clock. */
  readonly clock?: SqliteClock;
}

/** The SQLite storage: one database file, one connection. */
export interface SqliteStorage {
  /** The storage operations, each run with this context's settings and hooks. */
  operations(context: OperationContext): Storage;
  /** Waits for the operations already started, refuses new ones and closes the connection. */
  close(): Promise<void>;
}

/** A job of the jobs table as the adapter reads it. */
export interface PendingJob {
  readonly id: string;
  readonly runAt: number;
  readonly job: ScheduledJob;
}

/** The adapter with what the package's own modules and tests use beside the storage operations. */
export interface SqliteAdapter extends SqliteStorage {
  /** The clock each operation reads its time from. */
  readonly clock: SqliteClock;
  /** Runs `fn` as one operation with this context: in turn with the others, all at once or not at all. */
  transact<R>(context: OperationContext, fn: (tx: Transaction) => Promise<R>): Promise<R>;
  /** The pending jobs, earliest due first. It reads the file directly, so it may be called only between operations. */
  pendingJobs(): PendingJob[];
  /** Runs the earliest pending job as its operation, deleting its row in the same transaction; null when there is none. */
  runNextJob(context: OperationContext): Promise<PendingJob | null>;
  /** As transact, with the connection for the server's own tables (jobs, runner_lease) inside the same transaction. */
  transactWithTables<R>(context: OperationContext, fn: (tx: Transaction, tables: Connection) => Promise<R>): Promise<R>;
  /** Calls `listener` after each commit of an operation that scheduled a job; returns the function that removes it. */
  onJobCommitted(listener: () => void): () => void;
  // trace: REQ-0024 REQ-0118 ARC-0064 IMP-0077
  /**
   * Runs `fn` with the connection and the operation's time inside the operation that is running now, in its
   * transaction, so what `fn` writes commits or rolls back with the operation's own writes. It is what a hook or the
   * webhook slot calls; called from anywhere else, it throws and writes nothing.
   */
  writeInOperation<R>(fn: (tables: Connection, now: number) => R): R;
  /** Calls `listener` after each commit of an operation that wrote through writeInOperation; returns its remover. */
  onTablesCommitted(listener: () => void): () => void;
  /** Runs `fn` as an operation of its own that runs no flow: the server's own tables only, in turn with the others. */
  transactTables<R>(fn: (tables: Connection, now: number) => R | Promise<R>): Promise<R>;
  /** The connection's journal mode, synchronous level and busy timeout, as SQLite reports them. */
  pragmas(): { readonly journalMode: SqlValue; readonly synchronous: SqlValue; readonly busyTimeout: SqlValue };
  // trace: REQ-0116 ARC-0061 IMP-0075
  /** What opening did to the file's schema: created it, found it current, or migrated it. */
  readonly opened: Settled;
  /**
   * Writes a consistent copy of the committed rows to `dest`, which must not exist, in a folder that does (ARC-0061). It
   * runs in turn with the operations, so never inside one's transaction; operations before and after it are unaffected.
   */
  backup(dest: string): Promise<void>;
}

/** What only the package's own tests give when opening: another migration plan, and a point inside a migration. */
export interface OpenInternals extends MigrationSeams {
  readonly plan?: SchemaPlan;
}

const OPTION_KEYS: ReadonlySet<PropertyKey> = new Set(["path", "clock"]);
/** The context of a transaction that runs no flow: nothing in it reads settings or calls a hook. */
const NO_FLOW_CONTEXT: OperationContext = Object.freeze({ settings: Object.freeze({}) as OperationContext["settings"], hooks: Object.freeze({}) });
const BUSY_TIMEOUT_MS = 5000;

const systemClock: SqliteClock = Object.freeze({ now: () => Date.now() });

function readOptions(options: unknown): { readonly path: string; readonly clock: SqliteClock } {
  if (options === null || typeof options !== "object") throw new TypeError("createSqliteStorage: options must be { path, clock? }");
  for (const key of Reflect.ownKeys(options)) {
    if (!OPTION_KEYS.has(key)) throw new TypeError(`createSqliteStorage: options may hold only path and clock; ${String(key)} is not one of them`);
  }
  const { path, clock } = options as { readonly path?: unknown; readonly clock?: unknown };
  if (typeof path !== "string" || path === "" || path.includes("\0") || path === ":memory:" || path.startsWith("file:")) {
    throw new TypeError("createSqliteStorage: options.path must be the path of the database file");
  }
  if (clock !== undefined && (clock === null || typeof clock !== "object" || typeof (clock as { now?: unknown }).now !== "function")) {
    throw new TypeError("createSqliteStorage: options.clock must be an object with a now() method");
  }
  return { path, clock: (clock as SqliteClock | undefined) ?? systemClock };
}

/** A document id: 16 random bytes as 22 base64url characters. */
function newId(): string {
  return randomBytes(16).toString("base64url");
}

function shapeOf(table: TableName): TableShape {
  const shape = typeof table === "string" ? TABLES.get(table) : undefined;
  if (shape === undefined) throw new Error("unknown table");
  return shape;
}

function columnOf(shape: TableShape, field: string): IndexedColumn {
  if (field === "_creationTime") return { field, type: "INTEGER" };
  const column = shape.columns.find((candidate) => candidate.field === field);
  if (column === undefined) throw new Error(`${shape.name}.${field} is not an indexed field`);
  return column;
}

/** Checks a value against its column's type: TEXT holds strings, INTEGER numbers and booleans; missing is NULL. */
function columnValue(shape: TableShape, column: IndexedColumn, value: unknown): Bindable {
  if (value === undefined) return null;
  const fits = column.type === "TEXT" ? typeof value === "string" : (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean";
  if (!fits) throw new TypeError(`${shape.name}.${column.field}: an indexed field holds ${column.type === "TEXT" ? "a string" : "a number or a boolean"}`);
  return value as Bindable;
}

/** The fields as stored: no undefined member and no _id or _creationTime of their own. */
function storedFields(fields: object): Record<string, unknown> {
  const stored: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && key !== "_id" && key !== "_creationTime") stored[key] = value;
  }
  return stored;
}

function toDoc<T extends TableName>(row: Row): Doc<T> {
  return { ...(JSON.parse(row["doc"] as string) as object), _id: row["_id"], _creationTime: row["_creationTime"] } as unknown as Doc<T>;
}

/**
 * Every member of OperationContext. The type requires each of core's members and allows no other, so a member core adds
 * fails to compile here until the adapter carries it; readContext and the transaction copy exactly these.
 */
const CONTEXT_MEMBERS = Object.freeze({ settings: true, hooks: true, webhookSlot: true } as const satisfies { readonly [K in keyof Required<OperationContext>]: true });
const CONTEXT_KEYS = Object.keys(CONTEXT_MEMBERS) as (keyof OperationContext)[];

class SqliteTransaction implements Transaction {
  declare readonly settings: OperationContext["settings"];
  declare readonly hooks: OperationContext["hooks"];
  declare readonly webhookSlot: OperationContext["webhookSlot"];
  private open = true;
  /** True once the transaction has scheduled a job. */
  scheduled = false;
  /** True once something has written through writeInOperation in this transaction. */
  wroteTables = false;

  constructor(
    private readonly connection: Connection,
    private readonly startedAt: number,
    context: OperationContext,
  ) {
    for (const key of CONTEXT_KEYS) Object.defineProperty(this, key, { value: context[key], enumerable: true });
  }

  /** Ends the transaction: nothing may use it afterwards. */
  end(): void {
    this.open = false;
  }

  /** False once the transaction has ended. */
  get isOpen(): boolean {
    return this.open;
  }

  private assertOpen(): void {
    if (!this.open) throw new Error("this transaction has ended: an operation may not use it after it returns");
  }

  now(): number {
    this.assertOpen();
    return this.startedAt;
  }

  async get<T extends TableName>(table: T, id: string): Promise<Doc<T> | null> {
    this.assertOpen();
    const shape = shapeOf(table);
    if (typeof id !== "string") return null;
    const row = this.connection.get(`SELECT "_id", "_creationTime", "doc" FROM ${quoted(shape.name)} WHERE "_id" = ?`, [id]);
    return row === undefined ? null : toDoc<T>(row);
  }

  async query<T extends TableName>(table: T, index: IndexName<T>, range: IndexRange = {}): Promise<Doc<T>[]> {
    this.assertOpen();
    const shape = shapeOf(table);
    const definition = shape.indexes.get(index);
    if (definition === undefined) throw new Error(`${shape.name} has no index ${String(index)}`);
    const { fields, order } = definition;
    const eq = range.eq ?? [];
    const bounds = (["lt", "lte", "gt", "gte"] as const).filter((bound) => range[bound] !== undefined);
    if (eq.length > fields.length) throw new Error(`${shape.name}.${index} has ${fields.length} fields, and the query gives ${eq.length} values`);
    if (bounds.length > 0 && eq.length === fields.length) throw new Error(`${shape.name}.${index} has no field left for a range bound`);
    if (range.limit !== undefined && (!Number.isInteger(range.limit) || range.limit < 1)) throw new Error("a query limit is a whole number of at least 1");

    // Equality with IS, so equality with undefined finds exactly the rows without the field; a bound leaves a missing
    // field out, since NULL compares as neither less nor greater.
    const conditions: string[] = [];
    const values: Bindable[] = [];
    eq.forEach((value: IndexValue, i) => {
      const field = fields[i] as string;
      conditions.push(`${quoted(field)} IS ?`);
      values.push(columnValue(shape, columnOf(shape, field), value));
    });
    if (bounds.length > 0) {
      const field = fields[eq.length] as string;
      const column = columnOf(shape, field);
      const operators = { lt: "<", lte: "<=", gt: ">", gte: ">=" } as const;
      for (const bound of bounds) {
        conditions.push(`${quoted(field)} ${operators[bound]} ?`);
        values.push(columnValue(shape, column, range[bound]));
      }
    }
    const table_ = quoted(shape.name);
    const descending = range.order === "desc";

    if (range.after !== undefined) {
      const columns = order.map(quoted).join(", ");
      const where = [...conditions, `"_id" = ?`].join(" AND ");
      const cursor = typeof range.after === "string" ? this.connection.get(`SELECT ${columns} FROM ${table_} WHERE ${where}`, [...values, range.after]) : undefined;
      if (cursor === undefined) throw new Error("the cursor row is not in the range");
      // The rows after the cursor in index order, built NULL-aware: a missing field sorts first ascending and last
      // descending. seq is never NULL and unique, so the last term always decides.
      const keys = order.slice(eq.length);
      const terms: string[] = [];
      keys.forEach((key, i) => {
        const value = cursor[key] ?? null;
        // Descending, nothing comes after a missing field on this column, so the term would match no row.
        if (descending && value === null) return;
        const parts: string[] = [];
        for (const before of keys.slice(0, i)) {
          parts.push(`${quoted(before)} IS ?`);
          values.push(cursor[before] ?? null);
        }
        if (value === null) parts.push(`${quoted(key)} IS NOT NULL`);
        else if (descending) {
          parts.push(`(${quoted(key)} < ? OR ${quoted(key)} IS NULL)`);
          values.push(value);
        } else {
          parts.push(`${quoted(key)} > ?`);
          values.push(value);
        }
        terms.push(`(${parts.join(" AND ")})`);
      });
      conditions.push(terms.length === 0 ? "0" : `(${terms.join(" OR ")})`);
    }

    const where = conditions.length === 0 ? "" : ` WHERE ${conditions.join(" AND ")}`;
    const orderBy = order.map((column) => `${quoted(column)} ${descending ? "DESC" : "ASC"}`).join(", ");
    let sql = `SELECT "_id", "_creationTime", "doc" FROM ${table_}${where} ORDER BY ${orderBy}`;
    if (range.limit !== undefined) {
      sql += " LIMIT ?";
      values.push(range.limit);
    }
    return this.connection.all(sql, values).map((row) => toDoc<T>(row));
  }

  /** The refusal of a write that repeated the values of a unique index, as the in-memory adapter words it. */
  private uniqueRefusal(shape: TableShape, row: Record<string, unknown>, id: string, failure: SqliteFailure): Error {
    for (const index of shape.unique) {
      const fields = shape.indexes.get(index)?.fields ?? [];
      const where = fields.map((field) => `${quoted(field)} IS ?`).join(" AND ");
      const values = fields.map((field) => columnValue(shape, columnOf(shape, field), row[field]));
      const holder = this.connection.get(`SELECT 1 AS "found" FROM ${quoted(shape.name)} WHERE ${where} AND "_id" <> ? LIMIT 1`, [...values, id]);
      if (holder !== undefined) return new Error(`${shape.name}: the unique index ${index} already holds those values`);
    }
    return failure;
  }

  private write(shape: TableShape, row: Record<string, unknown>, id: string, sql: string, values: Bindable[]): number {
    try {
      return this.connection.run(sql, values);
    } catch (error) {
      if (error instanceof SqliteFailure && error.errcode === SQLITE_CONSTRAINT_UNIQUE) throw this.uniqueRefusal(shape, row, id, error);
      throw error;
    }
  }

  async insert<T extends TableName>(table: T, fields: TableFields[T]): Promise<string> {
    this.assertOpen();
    const shape = shapeOf(table);
    const row = storedFields(fields);
    const indexed = shape.columns.map((column) => columnValue(shape, column, row[column.field]));
    const id = newId();
    const names = ["_id", "_creationTime", "doc", ...shape.columns.map((column) => column.field)];
    const sql = `INSERT INTO ${quoted(shape.name)} (${names.map(quoted).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`;
    this.write(shape, row, id, sql, [id, this.startedAt, JSON.stringify(row), ...indexed]);
    return id;
  }

  async patch<T extends TableName>(table: T, id: string, fields: Patch<T>): Promise<void> {
    this.assertOpen();
    const shape = shapeOf(table);
    const existing = typeof id === "string" ? this.connection.get(`SELECT "doc" FROM ${quoted(shape.name)} WHERE "_id" = ?`, [id]) : undefined;
    if (existing === undefined) throw new Error(`patch: no ${shape.name} row has that id`);
    const merged = JSON.parse(existing["doc"] as string) as Record<string, unknown>;
    for (const [key, value] of Object.entries(fields)) {
      if (key === "_id" || key === "_creationTime") throw new Error(`patch: ${key} cannot be changed`);
      if (value === undefined) delete merged[key];
      else merged[key] = value;
    }
    const indexed = shape.columns.map((column) => columnValue(shape, column, merged[column.field]));
    const assignments = ["doc", ...shape.columns.map((column) => column.field)].map((name) => `${quoted(name)} = ?`).join(", ");
    this.write(shape, merged, id, `UPDATE ${quoted(shape.name)} SET ${assignments} WHERE "_id" = ?`, [JSON.stringify(merged), ...indexed, id]);
  }

  async delete(table: TableName, id: string): Promise<void> {
    this.assertOpen();
    const shape = shapeOf(table);
    const changed = typeof id === "string" ? this.connection.run(`DELETE FROM ${quoted(shape.name)} WHERE "_id" = ?`, [id]) : 0;
    if (changed === 0) throw new Error(`delete: no ${shape.name} row has that id`);
  }

  async schedule(delayMs: number, job: ScheduledJob): Promise<string> {
    this.assertOpen();
    if (typeof delayMs !== "number" || !Number.isFinite(delayMs) || delayMs < 0) throw new Error("schedule: the delay is a number of milliseconds, 0 or more");
    const id = newId();
    this.scheduled = true;
    this.connection.run(`INSERT INTO ${quoted(JOBS_TABLE)} ("id", "runAt", "job") VALUES (?, ?, ?)`, [id, Math.ceil(this.startedAt + delayMs), JSON.stringify(job)]);
    return id;
  }

  async jobPending(jobId: string): Promise<boolean> {
    this.assertOpen();
    if (typeof jobId !== "string") return false;
    return this.connection.get(`SELECT 1 AS "found" FROM ${quoted(JOBS_TABLE)} WHERE "id" = ?`, [jobId]) !== undefined;
  }
}

/** What the file holds: nothing yet, the tables of `version`, or anything else, which is refused. */
function fileState(connection: Connection, version: number): "fresh" | "current" {
  const found = Number(connection.get("PRAGMA user_version", [])?.["user_version"]);
  const objects = Number(connection.get(`SELECT count(*) AS "count" FROM "sqlite_schema"`, [])?.["count"]);
  if (found === 0 && objects === 0) return "fresh";
  if (found === version) return "current";
  throw new SchemaVersionRefusal(found, version);
}

/**
 * Opens the file for use: it decides from reads alone whether the file is new, ours, older or refused, so a file that
 * is not ours, or is newer, is refused before anything is written to it; an older one is copied and migrated
 * (ARC-0061). Only then does it set WAL and synchronous=FULL and, in a new file, create the tables.
 */
function prepare(connection: Connection, path: string, plan: SchemaPlan, at: () => number, seams: MigrationSeams): Settled {
  connection.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  const settled = settleVersion(connection, path, plan, at, seams);
  const mode = connection.get("PRAGMA journal_mode = WAL", [])?.["journal_mode"];
  if (mode !== "wal") throw new Error("the database could not be put in WAL mode");
  connection.exec("PRAGMA synchronous = FULL");
  if (settled.kind !== "fresh") return settled;
  connection.exec("BEGIN IMMEDIATE");
  try {
    // Another process may have created the tables since the first read; the write lock settles it.
    if (fileState(connection, plan.version) === "fresh") {
      for (const statement of schemaStatements()) connection.exec(statement);
      connection.exec(`PRAGMA user_version = ${plan.version}`);
    }
    connection.exec("COMMIT");
  } catch (error) {
    if (connection.inTransaction) connection.exec("ROLLBACK");
    throw error;
  }
  return settled;
}

type AnyFlow = (tx: Transaction, ...args: unknown[]) => Promise<unknown>;

export function runJob(tx: Transaction, job: ScheduledJob): Promise<unknown> {
  switch (job.operation) {
    case "cleanupBatch":
      return flows.cleanupBatch(tx, job.userId);
    case "sweepRateLimits":
      return flows.sweepRateLimits(tx);
    case "sweepAuthEvents":
      return flows.sweepAuthEvents(tx);
    case "sweepSessions":
      return flows.sweepSessions(tx);
    case "sweepAuthCodes":
      return flows.sweepAuthCodes(tx);
    case "organizationCleanupBatch":
      return flows.organizationCleanupBatch(tx, job.organizationId);
    case "sweepInvitations":
      return flows.sweepInvitations(tx);
    case "sweepEmailChallenges":
      return flows.sweepEmailChallenges(tx);
    case "sweepSecondFactors":
      return flows.sweepSecondFactors(tx);
    case "sweepSignInChallenges":
      return flows.sweepSignInChallenges(tx);
    case "sendEmailChallenge":
      throw new Error("the email job is not a storage operation: the job runner runs it with its emailJob option");
    default:
      throw new Error("the job names an operation that is not a job");
  }
}

/** Reads the context: every member of OperationContext is carried, and a member it does not know is refused. */
export function readContext(context: unknown): OperationContext {
  if (context === null || typeof context !== "object") throw new TypeError("SqliteStorage.operations: the context must be { settings, hooks, webhookSlot? }");
  for (const key of Reflect.ownKeys(context)) {
    if (!Object.hasOwn(CONTEXT_MEMBERS, key)) {
      throw new TypeError(`SqliteStorage.operations: the context may hold only settings, hooks and webhookSlot; ${String(key)} is not one of them`);
    }
  }
  const { settings, hooks, webhookSlot } = context as { readonly settings?: unknown; readonly hooks?: unknown; readonly webhookSlot?: unknown };
  if (settings === null || typeof settings !== "object" || hooks === null || typeof hooks !== "object") {
    throw new TypeError("SqliteStorage.operations: the context must be { settings, hooks, webhookSlot? }");
  }
  if (webhookSlot !== undefined && typeof webhookSlot !== "function") throw new TypeError("SqliteStorage.operations: the context's webhookSlot must be a function");
  const read: { readonly [K in keyof Required<OperationContext>]: OperationContext[K] } = {
    settings: Object.freeze({ ...(settings as OperationContext["settings"]) }),
    hooks: Object.freeze({ ...(hooks as OperationContext["hooks"]) }),
    webhookSlot: webhookSlot as OperationContext["webhookSlot"],
  };
  return Object.freeze(read);
}

/** Opens the adapter with what the package's own modules and tests use; createSqliteStorage gives the public part. */
export function openSqliteStorage(options: SqliteStorageOptions, internals: OpenInternals = {}): SqliteAdapter {
  const { path, clock } = readOptions(options);
  const connection = openConnection(path);
  let opened: Settled;
  try {
    opened = prepare(connection, path, internals.plan ?? SCHEMA_PLAN, () => clock.now(), internals);
  } catch (error) {
    connection.close();
    throw error;
  }

  // The queue: each operation starts after the one before it has committed or rolled back. One that never settles
  // holds the queue; nothing overtakes it.
  let tail: Promise<unknown> = Promise.resolve();
  let running = false;
  let closing: Promise<void> | null = null;
  // Marks the asynchronous flow of each operation with an object of its own, open until the operation has committed or
  // rolled back. An operation started from inside an open one is refused at once instead of waiting for the operation it
  // is part of, which would never finish. Timers and promise chains the operation started keep the mark after it ends;
  // by then the object is closed, so their calls run as ordinary operations.
  const inside = new AsyncLocalStorage<{ open: boolean; tx?: SqliteTransaction }>();
  const jobListeners = new Set<() => void>();
  const tableListeners = new Set<() => void>();

  // Tells the listeners that a committed operation scheduled a job, or wrote the server's own tables through
  // writeInOperation (a webhook delivery among them). They are called after COMMIT but before the
  // operation's mark is closed, so they run outside the operation's asynchronous context: a promise a listener chains
  // may run before the mark closes, and a storage call from it would otherwise be refused as a call from inside.
  function committed(listeners: ReadonlySet<() => void>): void {
    inside.exit(() => {
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          // A listener's failure does not change the outcome of an operation that has committed.
        }
      }
    });
  }

  async function execute<R>(context: OperationContext, fn: (tx: Transaction) => Promise<R>): Promise<R> {
    const tx = new SqliteTransaction(connection, clock.now(), context);
    // The operation's mark holds its transaction, for writeInOperation.
    const marker = inside.getStore();
    if (marker !== undefined) marker.tx = tx;
    running = true;
    try {
      connection.exec("BEGIN IMMEDIATE");
      try {
        const result = await fn(tx);
        tx.end();
        connection.exec("COMMIT");
        if (tx.scheduled) committed(jobListeners);
        if (tx.wroteTables) committed(tableListeners);
        return result;
      } catch (error) {
        tx.end();
        if (connection.inTransaction) connection.exec("ROLLBACK");
        throw error;
      }
    } finally {
      running = false;
    }
  }

  function enqueue<R>(work: () => Promise<R>): Promise<R> {
    if (closing !== null) return Promise.reject(new Error("the SQLite storage is closed"));
    if (inside.getStore()?.open === true) {
      return Promise.reject(new Error("a storage operation was started from inside another operation of the same storage, which it would wait for forever"));
    }
    const marker = { open: true };
    const run = tail.then(() =>
      inside.run(marker, async () => {
        try {
          return await work();
        } finally {
          // After COMMIT or ROLLBACK: the operation has ended.
          marker.open = false;
        }
      }),
    );
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  const transact = <R>(context: OperationContext, fn: (tx: Transaction) => Promise<R>): Promise<R> => enqueue(() => execute(context, fn));

  function writeInOperation<R>(fn: (tables: Connection, now: number) => R): R {
    const tx = inside.getStore()?.tx;
    // An operation already running when close() was called still finishes, so a pending close is no refusal here.
    if (tx === undefined || !tx.isOpen) throw new Error("this write is made only inside an operation of the SQLite storage, from a hook or the webhook slot");
    tx.wroteTables = true;
    return fn(connection, tx.now());
  }

  function operations(given: OperationContext): Storage {
    const context = readContext(given);
    const general = Object.fromEntries(
      OPERATION_NAMES.map((name: OperationName) => [name, (...args: unknown[]) => transact(context, (tx) => (flows[name] as unknown as AnyFlow)(tx, ...args))]),
    );
    // The storage operation recordEvent takes only { type: "redirect_fallback" } (ARC-0014); anything else is refused
    // before the operation starts, as the in-memory adapter refuses it.
    const recordEvent: Storage["recordEvent"] = async (event) => {
      if (event === null || typeof event !== "object" || Array.isArray(event)) {
        throw new TypeError('recordEvent: event must be the object { type: "redirect_fallback" }');
      }
      const keys = Reflect.ownKeys(event);
      if (keys.length !== 1 || keys[0] !== "type" || (event as { readonly type?: unknown }).type !== "redirect_fallback") {
        throw new TypeError('recordEvent: event must be exactly { type: "redirect_fallback" }; other event types are written by the flow that makes the change');
      }
      return transact(context, (tx) => flows.recordEvent(tx, { type: "redirect_fallback" }));
    };
    return Object.freeze({ ...general, recordEvent }) as unknown as Storage;
  }

  const readJob = (row: Row): PendingJob => ({ id: row["id"] as string, runAt: row["runAt"] as number, job: JSON.parse(row["job"] as string) as ScheduledJob });
  const NEXT_JOB = `SELECT "id", "runAt", "job" FROM ${quoted(JOBS_TABLE)} ORDER BY "runAt", "seq"`;

  return Object.freeze({
    clock,
    operations,
    transact,
    opened,
    backup: (dest: string) => enqueue(async () => backupTo(connection, path, dest)),
    pendingJobs(): PendingJob[] {
      if (closing !== null) throw new Error("the SQLite storage is closed");
      if (running) throw new Error("the job list is read between operations, and an operation is running");
      return connection.all(NEXT_JOB, []).map(readJob);
    },
    runNextJob: (context: OperationContext) =>
      transact(readContext(context), async (tx) => {
        const row = connection.get(`${NEXT_JOB} LIMIT 1`, []);
        if (row === undefined) return null;
        const next = readJob(row);
        connection.run(`DELETE FROM ${quoted(JOBS_TABLE)} WHERE "id" = ?`, [next.id]);
        await runJob(tx, next.job);
        return next;
      }),
    transactWithTables: <R>(context: OperationContext, fn: (tx: Transaction, tables: Connection) => Promise<R>): Promise<R> =>
      enqueue(() => execute(context, (tx) => fn(tx, connection))),
    onJobCommitted(listener: () => void): () => void {
      jobListeners.add(listener);
      return () => {
        jobListeners.delete(listener);
      };
    },
    writeInOperation,
    onTablesCommitted(listener: () => void): () => void {
      tableListeners.add(listener);
      return () => {
        tableListeners.delete(listener);
      };
    },
    transactTables: <R>(fn: (tables: Connection, now: number) => R | Promise<R>): Promise<R> =>
      enqueue(() => execute(NO_FLOW_CONTEXT, async (tx) => fn(connection, tx.now()))),
    pragmas: () => ({
      journalMode: connection.get("PRAGMA journal_mode", [])?.["journal_mode"] ?? null,
      synchronous: connection.get("PRAGMA synchronous", [])?.["synchronous"] ?? null,
      busyTimeout: connection.get("PRAGMA busy_timeout", [])?.["timeout"] ?? null,
    }),
    close(): Promise<void> {
      closing ??= tail.then(() => connection.close());
      return closing;
    },
  });
}

/** The adapter behind each storage createSqliteStorage returned, so the server can run the jobs and read the clock. */
const adapters = new WeakMap<object, SqliteAdapter>();

/** The adapter behind a storage createSqliteStorage returned, or undefined for anything else. */
export function adapterOf(storage: unknown): SqliteAdapter | undefined {
  return storage !== null && typeof storage === "object" ? adapters.get(storage) : undefined;
}

/** The SQLite storage over the database file at `path` (ARC-0058, ARC-0060). */
export function createSqliteStorage(options: SqliteStorageOptions): SqliteStorage {
  const adapter = openSqliteStorage(options);
  const storage: SqliteStorage = Object.freeze({ operations: adapter.operations, close: adapter.close });
  adapters.set(storage, adapter);
  return storage;
}
