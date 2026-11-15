// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 REQ-0068 ARC-0005 IMP-0008
// The in-memory storage adapter (ARC-0005, REQ-0058). It runs every registry function over maps through a queue that
// runs one operation at a time, and applies an operation's writes all at once or not at all: a throw inside an
// operation, a hook included, discards its writes. Rows are immutable once stored, so a table is copied on its first
// write in an operation and swapped in when the operation commits. The time is an injectable clock; schedule and
// jobPending are backed by a job list that tests run on demand.

import { RATE_LIMIT_BUCKETS, SETTINGS } from "../config/index.js";
import {
  INDEXES,
  OPERATION_NAMES,
  TABLE_NAMES,
  UNIQUE_INDEXES,
  flows,
  type Doc,
  type Hooks,
  type IndexName,
  type IndexRange,
  type OperationName,
  type Operations,
  type Patch,
  type RateLimitSetting,
  type ScheduledJob,
  type Storage,
  type StorageSettings,
  type TableFields,
  type TableName,
  type Transaction,
} from "../storage/index.js";

/** The adapter's time source. Tests move it; the adapter reads it as the time of every operation. */
export interface MemoryClock {
  now(): number;
  set(ms: number): void;
  advance(ms: number): void;
}

/** 2026-01-01T00:00:00Z, so a test that never sets the clock still gets a fixed, plausible time. */
export const DEFAULT_CLOCK_START = Date.UTC(2026, 0, 1);

export function createMemoryClock(start: number = DEFAULT_CLOCK_START): MemoryClock {
  if (!Number.isFinite(start)) throw new TypeError("createMemoryClock: the start time must be a finite number of milliseconds");
  let current = start;
  return {
    now: () => current,
    set(ms) {
      if (!Number.isFinite(ms)) throw new TypeError("MemoryClock.set: the time must be a finite number of milliseconds");
      current = ms;
    },
    advance(ms) {
      if (!Number.isFinite(ms)) throw new TypeError("MemoryClock.advance: the step must be a finite number of milliseconds");
      current += ms;
    },
  };
}

function settingDefault(name: string): number {
  const setting = SETTINGS.find((candidate) => candidate.name === name);
  if (setting === undefined || typeof setting.default !== "number") throw new Error(`the setting ${name} has no numeric default`);
  return setting.default;
}

function bucketDefault(bucket: "sign_in_account" | "session_refresh"): RateLimitSetting {
  const found = RATE_LIMIT_BUCKETS.find((candidate) => candidate.bucket === bucket);
  if (found === undefined) throw new Error(`the rate-limit bucket ${bucket} is not defined`);
  return { limit: found.limit, windowSeconds: found.windowSeconds };
}

/** The settings the flows read, at the defaults of the configuration definition. */
export function defaultStorageSettings(): StorageSettings {
  return {
    sessionLifetimeSeconds: settingDefault("session.lifetimeSeconds"),
    refreshReuseGraceSeconds: settingDefault("refresh.reuseGraceSeconds"),
    authEventsRetentionSeconds: settingDefault("authEvents.retentionSeconds"),
    signInAccountLimit: bucketDefault("sign_in_account"),
    sessionRefreshLimit: bucketDefault("session_refresh"),
    // secondFactor.enabled, secondFactor.required and passkeys.enabled are off by default.
    secondFactor: { enabled: false, required: false, passkeys: false },
  };
}

export interface MemoryAdapterOptions {
  readonly clock?: MemoryClock;
  /** Overrides of the defaults of `defaultStorageSettings`. */
  readonly settings?: Partial<StorageSettings>;
  readonly hooks?: Hooks;
}

/** A job waiting in the adapter's job list. */
export interface PendingJob {
  readonly id: string;
  /** The time the job was due, from the clock at the time it was scheduled. */
  readonly runAt: number;
  readonly job: ScheduledJob;
}

/**
 * What runs the jobs that are not storage operations: the email job, which needs the auth's key and sender, so a test
 * gives (challengeId) => auth.sendEmailChallenge(challengeId, { storage }).
 */
export interface MemoryJobRunners {
  readonly sendEmailChallenge?: (challengeId: string) => Promise<void>;
}

/** The job list. Nothing runs by itself: a test runs the next job when it wants to. */
export interface MemoryJobs {
  /** The pending jobs, earliest due first. */
  list(): readonly PendingJob[];
  /**
   * Takes the earliest pending job off the list and runs it in a transaction of its own; null when there is none. An
   * email job is taken off the list and then run by `runners.sendEmailChallenge`, outside the queue, since it calls
   * storage operations of its own; without that runner it is refused and stays on the list.
   */
  runNext(runners?: MemoryJobRunners): Promise<PendingJob | null>;
}

export interface MemoryAdapter extends Storage {
  readonly clock: MemoryClock;
  readonly jobs: MemoryJobs;
  /** Runs `fn` as one operation: after the operations before it, all at once or not at all. */
  transact<R>(fn: (tx: Transaction) => Promise<R>): Promise<R>;
  /** The committed rows of a table in insertion order. */
  dump<T extends TableName>(table: T): Doc<T>[];
}

type AnyDoc = Record<string, unknown> & { readonly _id: string; readonly _creationTime: number };
type Table = Map<string, AnyDoc>;

interface State {
  tables: Map<TableName, Table>;
  jobs: PendingJob[];
  nextId: number;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/** A frozen copy with no undefined fields, so a stored row cannot be changed through a reference a flow kept. */
function stored(fields: object): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) copy[key] = structuredClone(value);
  }
  return copy;
}

function rank(value: unknown): number {
  switch (typeof value) {
    case "undefined":
      return 0;
    case "boolean":
      return 1;
    case "number":
      return 2;
    case "string":
      return 3;
    default:
      throw new TypeError("an index holds only strings, numbers, booleans and missing values");
  }
}

function compare(a: unknown, b: unknown): number {
  const byType = rank(a) - rank(b);
  if (byType !== 0) return byType;
  if (a === b || a === undefined) return 0;
  return (a as string | number | boolean) < (b as string | number | boolean) ? -1 : 1;
}

function indexFields(table: TableName, index: string): readonly string[] {
  const fields = (INDEXES[table] as Record<string, readonly string[]>)[index];
  if (fields === undefined) throw new Error(`${table} has no index ${index}`);
  return fields;
}

class MemoryTransaction implements Transaction {
  readonly settings: StorageSettings;
  readonly hooks: Hooks;
  private readonly written = new Map<TableName, Table>();
  private jobsWritten: PendingJob[] | null = null;
  private nextId: number;
  private open = true;
  /** The one reading of the clock for this operation: now(), _creationTime and a job's due time all use it. */
  private readonly startedAt: number;

  constructor(
    private readonly state: State,
    clock: MemoryClock,
    settings: StorageSettings,
    hooks: Hooks,
  ) {
    this.settings = settings;
    this.hooks = hooks;
    this.nextId = state.nextId;
    this.startedAt = clock.now();
  }

  now(): number {
    this.assertOpen();
    return this.startedAt;
  }

  /** Ends the transaction: nothing may use it afterwards. */
  close(): void {
    this.open = false;
  }

  commit(): void {
    for (const [name, table] of this.written) this.state.tables.set(name, table);
    if (this.jobsWritten !== null) this.state.jobs = this.jobsWritten;
    this.state.nextId = this.nextId;
  }

  private assertOpen(): void {
    if (!this.open) throw new Error("this transaction has ended: an operation may not use it after it returns");
  }

  private table(name: TableName, forWrite: boolean): Table {
    if (!TABLE_NAMES.includes(name)) throw new Error("unknown table");
    const own = this.written.get(name);
    if (own !== undefined) return own;
    const committed = this.state.tables.get(name) as Table;
    if (!forWrite) return committed;
    const copy: Table = new Map(committed);
    this.written.set(name, copy);
    return copy;
  }

  async get<T extends TableName>(table: T, id: string): Promise<Doc<T> | null> {
    this.assertOpen();
    return (this.table(table, false).get(id) as unknown as Doc<T> | undefined) ?? null;
  }

  async query<T extends TableName>(table: T, index: IndexName<T>, range: IndexRange = {}): Promise<Doc<T>[]> {
    this.assertOpen();
    const fields = indexFields(table, index);
    const eq = range.eq ?? [];
    const bounded = range.lt !== undefined || range.lte !== undefined || range.gt !== undefined || range.gte !== undefined;
    if (eq.length > fields.length) throw new Error(`${table}.${index} has ${fields.length} fields, and the query gives ${eq.length} values`);
    if (bounded && eq.length === fields.length) throw new Error(`${table}.${index} has no field left for a range bound`);
    if (range.limit !== undefined && (!Number.isInteger(range.limit) || range.limit < 1)) {
      throw new Error("a query limit is a whole number of at least 1");
    }
    const rangeField = fields[eq.length] as string;
    let rows = [...this.table(table, false).values()].filter((row) => {
      for (let i = 0; i < eq.length; i += 1) if (compare(row[fields[i] as string], eq[i]) !== 0) return false;
      const value = row[rangeField];
      if (range.lt !== undefined && !(compare(value, range.lt) < 0)) return false;
      if (range.lte !== undefined && !(compare(value, range.lte) <= 0)) return false;
      if (range.gt !== undefined && !(compare(value, range.gt) > 0)) return false;
      if (range.gte !== undefined && !(compare(value, range.gte) >= 0)) return false;
      return true;
    });
    // The sort is stable and the rows come in insertion order, so equal index values keep that order.
    rows.sort((a, b) => {
      for (const field of fields) {
        const order = compare(a[field], b[field]);
        if (order !== 0) return order;
      }
      return 0;
    });
    if (range.order === "desc") rows.reverse();
    if (range.after !== undefined) {
      const at = rows.findIndex((row) => row._id === range.after);
      if (at === -1) throw new Error("the cursor row is not in the range");
      rows = rows.slice(at + 1);
    }
    if (range.limit !== undefined) rows = rows.slice(0, range.limit);
    return rows as unknown as Doc<T>[];
  }

  /** Refuses a row that repeats the values of a unique index; with `touched`, only the indexes over those fields are checked. */
  private assertUnique(table: TableName, row: AnyDoc, touched?: ReadonlySet<string>): void {
    const unique = (UNIQUE_INDEXES as Partial<Record<TableName, readonly string[]>>)[table] ?? [];
    for (const index of unique) {
      const fields = indexFields(table, index);
      if (touched !== undefined && !fields.some((field) => touched.has(field))) continue;
      // A row without a value for the index's fields holds no entry in it, as SQLite leaves NULLs out of a unique
      // index: an email challenge has no linkHash until its message is sent.
      if (fields.some((field) => row[field] === undefined)) continue;
      for (const other of this.table(table, false).values()) {
        if (other._id !== row._id && fields.every((field) => compare(other[field], row[field]) === 0)) {
          throw new Error(`${table}: the unique index ${index} already holds those values`);
        }
      }
    }
  }

  async insert<T extends TableName>(table: T, fields: TableFields[T]): Promise<string> {
    this.assertOpen();
    this.nextId += 1;
    const id = `${table}:${this.nextId}`;
    const row = deepFreeze({ ...stored(fields), _id: id, _creationTime: this.startedAt }) as AnyDoc;
    this.assertUnique(table, row);
    this.table(table, true).set(id, row);
    return id;
  }

  async patch<T extends TableName>(table: T, id: string, fields: Patch<T>): Promise<void> {
    this.assertOpen();
    const existing = this.table(table, false).get(id);
    if (existing === undefined) throw new Error(`patch: no ${table} row has that id`);
    const merged: Record<string, unknown> = { ...existing };
    for (const [key, value] of Object.entries(fields)) {
      if (key === "_id" || key === "_creationTime") throw new Error(`patch: ${key} cannot be changed`);
      if (value === undefined) delete merged[key];
      else merged[key] = structuredClone(value);
    }
    const row = deepFreeze(merged) as AnyDoc;
    this.assertUnique(table, row, new Set(Object.keys(fields)));
    this.table(table, true).set(id, row);
  }

  async delete(table: TableName, id: string): Promise<void> {
    this.assertOpen();
    if (!this.table(table, false).has(id)) throw new Error(`delete: no ${table} row has that id`);
    this.table(table, true).delete(id);
  }

  async schedule(delayMs: number, job: ScheduledJob): Promise<string> {
    this.assertOpen();
    if (!Number.isFinite(delayMs) || delayMs < 0) throw new Error("schedule: the delay is a number of milliseconds, 0 or more");
    this.nextId += 1;
    const pending: PendingJob = deepFreeze({ id: `job:${this.nextId}`, runAt: this.startedAt + delayMs, job: structuredClone(job) });
    this.jobsWritten = [...(this.jobsWritten ?? this.state.jobs), pending];
    return pending.id;
  }

  async jobPending(jobId: string): Promise<boolean> {
    this.assertOpen();
    return (this.jobsWritten ?? this.state.jobs).some((pending) => pending.id === jobId);
  }
}

type AnyFlow = (tx: Transaction, ...args: unknown[]) => Promise<unknown>;

/** Makes an in-memory adapter that implements the whole storage interface by running the registry's flow functions. */
export function createMemoryAdapter(options: MemoryAdapterOptions = {}): MemoryAdapter {
  const clock = options.clock ?? createMemoryClock();
  const settings: StorageSettings = Object.freeze({ ...defaultStorageSettings(), ...options.settings });
  const hooks: Hooks = Object.freeze({ ...options.hooks });
  const state: State = { tables: new Map(TABLE_NAMES.map((name) => [name, new Map() as Table])), jobs: [], nextId: 0 };
  let tail: Promise<unknown> = Promise.resolve();

  async function execute<R>(fn: (tx: Transaction) => Promise<R>): Promise<R> {
    const tx = new MemoryTransaction(state, clock, settings, hooks);
    try {
      const result = await fn(tx);
      tx.commit();
      return result;
    } finally {
      tx.close();
    }
  }

  // One operation at a time: each starts after the one before it has committed or thrown.
  function enqueue<R>(work: () => Promise<R>): Promise<R> {
    const run = tail.then(work);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  const transact = <R>(fn: (tx: Transaction) => Promise<R>): Promise<R> => enqueue(() => execute(fn));

  const general = Object.fromEntries(
    OPERATION_NAMES.map((name: OperationName) => [
      name,
      (...args: unknown[]) => transact((tx) => (flows[name] as unknown as AnyFlow)(tx, ...args)),
    ]),
  );

  // The storage operation recordEvent takes only { type: "redirect_fallback" } (ARC-0014). A JavaScript caller is not
  // stopped by the type, so anything else is refused before the operation starts and nothing is written; every other
  // event type is written by the flow that makes the change. The flow receives a fresh object, never the caller's.
  const recordEvent: Storage["recordEvent"] = async (event) => {
    if (event === null || typeof event !== "object" || Array.isArray(event)) {
      throw new TypeError('recordEvent: event must be the object { type: "redirect_fallback" }');
    }
    const keys = Reflect.ownKeys(event);
    if (keys.length !== 1 || keys[0] !== "type" || (event as { readonly type?: unknown }).type !== "redirect_fallback") {
      throw new TypeError(
        'recordEvent: event must be exactly { type: "redirect_fallback" }; other event types are written by the flow that makes the change',
      );
    }
    return transact((tx) => flows.recordEvent(tx, { type: "redirect_fallback" }));
  };

  const storage = { ...general, recordEvent } as unknown as Storage;

  const jobs: MemoryJobs = {
    list: () =>
      [...state.jobs].sort((a, b) => a.runAt - b.runAt),
    runNext: async (runners: MemoryJobRunners = {}) => {
      const taken = await enqueue(async () => {
        const next = [...state.jobs].sort((a, b) => a.runAt - b.runAt)[0];
        if (next === undefined) return null;
        if (next.job.operation === "sendEmailChallenge") {
          if (runners.sendEmailChallenge === undefined) throw new Error("jobs.runNext: the next job is the email job; give runNext({ sendEmailChallenge })");
          state.jobs = state.jobs.filter((pending) => pending.id !== next.id);
          return next;
        }
        state.jobs = state.jobs.filter((pending) => pending.id !== next.id);
        const flow = flows as Operations;
        await execute<unknown>((tx) => {
          switch (next.job.operation) {
            case "cleanupBatch":
              return flow.cleanupBatch(tx, next.job.userId);
            case "sweepRateLimits":
              return flow.sweepRateLimits(tx);
            case "sweepAuthEvents":
              return flow.sweepAuthEvents(tx);
            case "sweepSessions":
              return flow.sweepSessions(tx);
            case "sweepAuthCodes":
              return flow.sweepAuthCodes(tx);
            case "organizationCleanupBatch":
              return flow.organizationCleanupBatch(tx, next.job.organizationId);
            case "sweepInvitations":
              return flow.sweepInvitations(tx);
            case "sweepEmailChallenges":
              return flow.sweepEmailChallenges(tx);
            case "sweepSecondFactors":
              return flow.sweepSecondFactors(tx);
            case "sweepSignInChallenges":
              return flow.sweepSignInChallenges(tx);
            default:
              throw new Error("jobs.runNext: the job names no storage operation");
          }
        });
        return next;
      });
      if (taken?.job.operation === "sendEmailChallenge") await runners.sendEmailChallenge?.(taken.job.challengeId);
      return taken;
    },
  };

  return {
    ...storage,
    clock,
    jobs,
    transact,
    dump: <T extends TableName>(table: T): Doc<T>[] => [...(state.tables.get(table) as Table).values()] as unknown as Doc<T>[],
  };
}
