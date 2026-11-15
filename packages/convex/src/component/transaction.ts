// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0051 REQ-0072 ARC-0005 ARC-0013 ARC-0015 ARC-0036 IMP-0016
// Core's Transaction over a Convex function's context (ARC-0005, ARC-0015). Each component function makes one of these
// and runs the core flow function of the same name with it, so the protocol has one code path and none of it lives
// here. What this file decides is only how Convex carries the interface:
//
// - Row ids. A core row id is the Convex document id, as a string, unchanged. Every id that arrives, as an argument or
//   inside a cursor, is checked for its table with normalizeId before it is read: an id of another table, or text that
//   is not an id, reads as a missing row (get returns null, a query cursor is refused), and is never read. Convex's
//   normalizeId accepts more than one string form of one id; only the form the row's _id has is answered, so a second
//   spelling also reads as a missing row, on get, a query cursor, patch and delete alike.
// - Time. The time is read once, when the transaction is made, from Date.now(), which Convex fixes for the whole
//   function. Convex stamps _creationTime itself.
// - Settings and hooks arrive as the function's arguments. A hook is a function handle the app made; it runs with
//   ctx.runMutation inside this mutation and its error is not caught, so it discards this mutation's writes and those
//   of the app mutation that called it. A hook receives exactly what core passes: {user} with the user row, and
//   onSignIn {user, sessionId}. An absent hook is not called. onInvitationCreated is not one of them: the HTTP action
//   runs it after createInvitation's mutation has committed, so the link never reaches the component (ARC-0084).
// - Unique indexes. Convex has none, so an insert or patch that repeats the values of one of core's UNIQUE_INDEXES is
//   refused here, read inside the same serializable mutation. A row without a value for an index's fields is in no
//   unique index, as in SQLite: an email challenge has no linkHash until its message is sent.
// - Jobs. schedule maps a job to an internal function through a closed table, passing on this mutation's settings and
//   hooks, and returns the scheduled function's id. The email job is the one exception (review 15 section 5, the code
//   route's timing): it is the app's action, whose handle startEmailChallenge receives as `emailJob`, scheduled with the
//   challenge's id as its only argument, so the scheduler's table holds no setting, hook or secret for it. jobPending reads that job's _scheduled_functions row: pending and
//   inProgress are true, so a job reads as pending until it has run; success, failed, canceled and a missing row are
//   false. Only the flows schedule; this file starts no chain of its own.
//
// A query gets the same reader with no writer: it reads no settings, runs no hook and writes nothing.

import type { FunctionHandle, GenericDatabaseReader, GenericDatabaseWriter, Scheduler } from "convex/server";
import { compareValues, type Value } from "convex/values";
import {
  INDEXES,
  TABLE_NAMES,
  UNIQUE_INDEXES,
  type Doc,
  type Hooks,
  type IndexName,
  type IndexRange,
  type IndexValue,
  type Patch,
  type ScheduledJob,
  type StorageSettings,
  type TableFields,
  type TableName,
  type Transaction,
  type UserDoc,
} from "@evo-auth/core/storage";
import { internal } from "./_generated/api.js";
import type { DataModel } from "./_generated/dataModel.js";
import { CREATION_INDEX } from "./schema.js";

/** The hooks as the functions receive them: function handle strings, each optional. */
export interface HookHandles {
  readonly onUserCreated?: string | undefined;
  readonly onUserUpdated?: string | undefined;
  readonly onUserDeleted?: string | undefined;
  readonly onSignIn?: string | undefined;
}

/** What a mutation's transaction needs from its context. */
export interface MutationContext {
  readonly db: GenericDatabaseWriter<DataModel>;
  readonly scheduler: Scheduler;
  runMutation(handle: FunctionHandle<"mutation">, args: Record<string, Value>): Promise<unknown>;
}

/** What a mutation passes on besides its settings and hooks: the email job's handle, for startEmailChallenge only. */
export interface MutationExtras {
  readonly emailJob?: string;
}

/** What a query's transaction needs from its context. */
export interface QueryContext {
  readonly db: GenericDatabaseReader<DataModel>;
}

/** The internal function of each job (ARC-0036). A job outside this table is refused. */
const JOBS = {
  cleanupBatch: internal.jobs.cleanupBatch,
  sweepRateLimits: internal.jobs.sweepRateLimits,
  sweepAuthEvents: internal.jobs.sweepAuthEvents,
  sweepSessions: internal.jobs.sweepSessions,
  sweepAuthCodes: internal.jobs.sweepAuthCodes,
  organizationCleanupBatch: internal.jobs.organizationCleanupBatch,
  sweepInvitations: internal.jobs.sweepInvitations,
  sweepEmailChallenges: internal.jobs.sweepEmailChallenges,
  sweepSecondFactors: internal.jobs.sweepSecondFactors,
  sweepSignInChallenges: internal.jobs.sweepSignInChallenges,
} as const;

/** Convex's name for the index core calls by_creationTime, and its one field. */
const CONVEX_CREATION_INDEX = "by_creation_time";
const CREATION_TIME = "_creationTime";

type AnyRow = Record<string, unknown> & { readonly _id: string; readonly _creationTime: number };
type Bound = { readonly op: "gt" | "gte" | "lt" | "lte"; readonly value: IndexValue };
interface RangeBuilder {
  eq(field: string, value: unknown): RangeBuilder;
  gt(field: string, value: unknown): RangeBuilder;
  gte(field: string, value: unknown): RangeBuilder;
  lt(field: string, value: unknown): RangeBuilder;
  lte(field: string, value: unknown): RangeBuilder;
}
interface IndexedQuery {
  order(order: "asc" | "desc"): { take(n: number): Promise<AnyRow[]>; collect(): Promise<AnyRow[]> };
}
interface TableQuery {
  withIndex(index: string, range?: (q: RangeBuilder) => RangeBuilder): IndexedQuery;
}

function indexFields(table: TableName, index: string): readonly string[] {
  const fields = (INDEXES[table] as Record<string, readonly string[]> | undefined)?.[index];
  if (fields === undefined) throw new Error(`${table} has no index by that name`);
  return fields;
}

function requireTable(table: string): asserts table is TableName {
  if (!(TABLE_NAMES as readonly string[]).includes(table)) throw new Error("unknown table");
}

function compare(a: unknown, b: unknown): number {
  return compareValues(a as Value | undefined, b as Value | undefined);
}

/** The stricter of two bounds on the same side of a range: the one fewer values pass. */
function stricter(a: Bound | undefined, b: Bound | undefined): Bound | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  const order = compare(a.value, b.value);
  const lower = a.op === "gt" || a.op === "gte";
  if (order === 0) return a.op === "gt" || a.op === "lt" ? a : b;
  return lower === order > 0 ? a : b;
}

function passes(value: unknown, bound: Bound | undefined): boolean {
  if (bound === undefined) return true;
  const order = compare(value, bound.value);
  switch (bound.op) {
    case "gt":
      return order > 0;
    case "gte":
      return order >= 0;
    case "lt":
      return order < 0;
    case "lte":
      return order <= 0;
  }
}

function lowerOf(range: IndexRange): Bound | undefined {
  return stricter(
    range.gt === undefined ? undefined : { op: "gt", value: range.gt },
    range.gte === undefined ? undefined : { op: "gte", value: range.gte },
  );
}

function upperOf(range: IndexRange): Bound | undefined {
  return stricter(
    range.lt === undefined ? undefined : { op: "lt", value: range.lt },
    range.lte === undefined ? undefined : { op: "lte", value: range.lte },
  );
}

class ConvexTransaction implements Transaction {
  private readonly time: number;
  private readonly hookFunctions: Hooks;

  constructor(
    private readonly reader: GenericDatabaseReader<DataModel>,
    private readonly writer: MutationContext | null,
    private readonly settingsValue: StorageSettings | null,
    private readonly handles: HookHandles,
    private readonly extras: MutationExtras = {},
  ) {
    // The one reading of the time for this function: Convex fixes Date.now() for the whole function.
    this.time = Date.now();
    this.hookFunctions = Object.freeze(this.makeHooks());
  }

  get settings(): StorageSettings {
    if (this.settingsValue === null) throw new Error("a query reads no settings");
    return this.settingsValue;
  }

  get hooks(): Hooks {
    return this.hookFunctions;
  }

  now(): number {
    return this.time;
  }

  private makeHooks(): Hooks {
    const writer = this.writer;
    if (writer === null) return {};
    const run = (handle: string | undefined) =>
      handle === undefined
        ? undefined
        : async (event: Record<string, Value>): Promise<void> => {
            await writer.runMutation(handle as FunctionHandle<"mutation">, event);
          };
    const user = (handle: string | undefined) => {
      const hook = run(handle);
      return hook === undefined ? undefined : (event: { readonly user: UserDoc }) => hook({ user: event.user as unknown as Value });
    };
    const signIn = run(this.handles.onSignIn);
    return {
      ...(this.handles.onUserCreated === undefined ? {} : { onUserCreated: user(this.handles.onUserCreated) }),
      ...(this.handles.onUserUpdated === undefined ? {} : { onUserUpdated: user(this.handles.onUserUpdated) }),
      ...(this.handles.onUserDeleted === undefined ? {} : { onUserDeleted: user(this.handles.onUserDeleted) }),
      ...(signIn === undefined
        ? {}
        : {
            onSignIn: (event: { readonly user: UserDoc; readonly sessionId: string }) =>
              signIn({ user: event.user as unknown as Value, sessionId: event.sessionId }),
          }),
    };
  }

  private requireWriter(operation: string): MutationContext {
    if (this.writer === null) throw new Error(`${operation}: a query writes nothing`);
    return this.writer;
  }

  /** The document id of a row of `table`, or null when the text is not an id of that table. */
  private normalize(table: TableName, id: string): string | null {
    if (typeof id !== "string") return null;
    return this.reader.normalizeId(table, id);
  }

  /** The row whose _id is exactly `id`; null for any other text, including another spelling of the same id. */
  private async read(table: TableName, id: string): Promise<AnyRow | null> {
    const normal = this.normalize(table, id);
    if (normal === null || normal !== id) return null;
    return (await this.reader.get(normal as never)) as AnyRow | null;
  }

  async get<T extends TableName>(table: T, id: string): Promise<Doc<T> | null> {
    requireTable(table);
    return (await this.read(table, id)) as unknown as Doc<T> | null;
  }

  async query<T extends TableName>(table: T, index: IndexName<T>, range: IndexRange = {}): Promise<Doc<T>[]> {
    requireTable(table);
    const fields = indexFields(table, index);
    const eq = range.eq ?? [];
    const lower = lowerOf(range);
    const upper = upperOf(range);
    if (eq.length > fields.length) throw new Error(`${table}: the query gives more values than the index has fields`);
    if ((lower !== undefined || upper !== undefined) && eq.length === fields.length) {
      throw new Error(`${table}: the index has no field left for a range bound`);
    }
    if (range.limit !== undefined && (!Number.isInteger(range.limit) || range.limit < 1)) {
      throw new Error("a query limit is a whole number of at least 1");
    }
    const order = range.order ?? "asc";
    const convexIndex = index === CREATION_INDEX ? CONVEX_CREATION_INDEX : index;
    // Convex orders an index by its fields, then _creationTime, then _id: the backend's index key is the indexed values
    // followed by the document id ("For an index on (a, b), this will hold (doc.a, doc.b, doc._id)", IndexKey in
    // crates/common/src/index.rs of get-convex/convex-backend). _creationTime is not unique: rows written by separate
    // mutations can share one. A range can bound only the index's fields and _creationTime, never _id (convex 1.49.0,
    // IndexTiebreakerField and the withIndex range rules), so `keys` holds what a bound can name and _id is handled
    // below.
    const keys = fields[fields.length - 1] === CREATION_TIME ? [...fields] : [...fields, CREATION_TIME];

    const run = async (prefix: readonly unknown[], from: Bound | undefined, to: Bound | undefined, take: number | undefined) => {
      const scan = (this.reader.query(table) as unknown as TableQuery)
        .withIndex(convexIndex, (q) => {
          let builder = q;
          prefix.forEach((value, i) => {
            builder = builder.eq(keys[i] as string, value);
          });
          const field = keys[prefix.length] as string;
          if (from !== undefined) builder = builder[from.op](field, from.value);
          if (to !== undefined) builder = builder[to.op](field, to.value);
          return builder;
        })
        .order(order);
      return take === undefined ? scan.collect() : scan.take(take);
    };

    if (range.after === undefined) return (await run(eq, lower, upper, range.limit)) as unknown as Doc<T>[];

    // The rows after a cursor row R, nearest first. First those equal to R on every key and past it on _id: no bound
    // can name _id, so the rows tied with R on every key are read in the index's own order and those up to and
    // including R are dropped, which reads the tied rows before R as well. Then those equal to R on every key but the
    // last and past it on that one, then on one key fewer and past it on the next, down to the first key after the
    // prefix, where the query's own bounds apply as well.
    const cursor = await this.read(table, range.after);
    const inRange =
      cursor !== null &&
      eq.every((value, i) => compare(cursor[fields[i] as string], value) === 0) &&
      passes(cursor[fields[eq.length] as string], lower) &&
      passes(cursor[fields[eq.length] as string], upper);
    if (!inRange) throw new Error("the cursor row is not in the range");
    const tied = await run(
      keys.map((key) => cursor[key]),
      undefined,
      undefined,
      undefined,
    );
    const at = tied.findIndex((row) => row._id === cursor._id);
    if (at === -1) throw new Error("the cursor row is not in the range");
    const rows: AnyRow[] = tied.slice(at + 1, range.limit === undefined ? undefined : at + 1 + range.limit);
    for (let level = keys.length - 1; level >= eq.length; level -= 1) {
      const left = range.limit === undefined ? undefined : range.limit - rows.length;
      if (left === 0) break;
      const past: Bound = { op: order === "asc" ? "gt" : "lt", value: cursor[keys[level] as string] as IndexValue };
      const prefix = keys.slice(0, level).map((key) => cursor[key]);
      const own = level === eq.length;
      const from = order === "asc" ? (own ? stricter(lower, past) : past) : own ? lower : undefined;
      const to = order === "asc" ? (own ? upper : undefined) : own ? stricter(upper, past) : past;
      rows.push(...(await run(prefix, from, to, left)));
    }
    return rows as unknown as Doc<T>[];
  }

  /** Refuses a row that repeats the values of one of core's unique indexes; with `touched`, only indexes over those fields. */
  private async assertUnique(table: TableName, row: Record<string, unknown>, ownId: string | null, touched?: ReadonlySet<string>): Promise<void> {
    const unique = (UNIQUE_INDEXES as Partial<Record<TableName, readonly string[]>>)[table] ?? [];
    for (const index of unique) {
      const fields = indexFields(table, index);
      if (touched !== undefined && !fields.some((field) => touched.has(field))) continue;
      if (fields.some((field) => row[field] === undefined)) continue;
      const found = await (this.reader.query(table) as unknown as TableQuery)
        .withIndex(index, (q) => fields.reduce((builder, field) => builder.eq(field, row[field]), q))
        .order("asc")
        .take(2);
      if (found.some((other) => other._id !== ownId)) throw new Error(`${table}: the unique index ${index} already holds those values`);
    }
  }

  async insert<T extends TableName>(table: T, fields: TableFields[T]): Promise<string> {
    requireTable(table);
    const { db } = this.requireWriter("insert");
    await this.assertUnique(table, fields as unknown as Record<string, unknown>, null);
    return db.insert(table, fields as never);
  }

  async patch<T extends TableName>(table: T, id: string, fields: Patch<T>): Promise<void> {
    requireTable(table);
    const { db } = this.requireWriter("patch");
    const existing = await this.read(table, id);
    if (existing === null) throw new Error(`patch: no ${table} row has that id`);
    for (const key of Object.keys(fields)) {
      if (key === "_id" || key === "_creationTime") throw new Error(`patch: ${key} cannot be changed`);
    }
    const merged: Record<string, unknown> = { ...existing };
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) delete merged[key];
      else merged[key] = value;
    }
    await this.assertUnique(table, merged, existing._id, new Set(Object.keys(fields)));
    await db.patch(existing._id as never, fields as never);
  }

  async delete(table: TableName, id: string): Promise<void> {
    requireTable(table);
    const { db } = this.requireWriter("delete");
    const existing = await this.read(table, id);
    if (existing === null) throw new Error(`delete: no ${table} row has that id`);
    await db.delete(existing._id as never);
  }

  async schedule(delayMs: number, job: ScheduledJob): Promise<string> {
    const writer = this.requireWriter("schedule");
    if (typeof delayMs !== "number" || !Number.isFinite(delayMs) || delayMs < 0) {
      throw new Error("schedule: the delay is a number of milliseconds, 0 or more");
    }
    const context = { settings: this.settings, hooks: this.handles as Record<string, string> };
    switch (job?.operation) {
      case "cleanupBatch":
        return writer.scheduler.runAfter(delayMs, JOBS.cleanupBatch, { ...context, userId: job.userId });
      case "sweepRateLimits":
        return writer.scheduler.runAfter(delayMs, JOBS.sweepRateLimits, context);
      case "sweepAuthEvents":
        return writer.scheduler.runAfter(delayMs, JOBS.sweepAuthEvents, context);
      case "sweepSessions":
        return writer.scheduler.runAfter(delayMs, JOBS.sweepSessions, context);
      case "sweepAuthCodes":
        return writer.scheduler.runAfter(delayMs, JOBS.sweepAuthCodes, context);
      case "organizationCleanupBatch":
        return writer.scheduler.runAfter(delayMs, JOBS.organizationCleanupBatch, { ...context, organizationId: job.organizationId });
      case "sweepInvitations":
        return writer.scheduler.runAfter(delayMs, JOBS.sweepInvitations, context);
      case "sweepEmailChallenges":
        return writer.scheduler.runAfter(delayMs, JOBS.sweepEmailChallenges, context);
      case "sweepSecondFactors":
        return writer.scheduler.runAfter(delayMs, JOBS.sweepSecondFactors, context);
      case "sweepSignInChallenges":
        return writer.scheduler.runAfter(delayMs, JOBS.sweepSignInChallenges, context);
      case "sendEmailChallenge": {
        if (this.extras.emailJob === undefined) throw new Error("schedule: the email job needs the handle of the app's email job action");
        // The challenge's id and nothing else: no settings, no hooks.
        return writer.scheduler.runAfter(delayMs, this.extras.emailJob as FunctionHandle<"action">, { challengeId: job.challengeId });
      }
      default:
        throw new Error("schedule: unknown job");
    }
  }

  async jobPending(jobId: string): Promise<boolean> {
    if (typeof jobId !== "string") return false;
    const id = this.reader.system.normalizeId("_scheduled_functions", jobId);
    if (id === null) return false;
    const job = await this.reader.system.get(id);
    return job !== null && (job.state.kind === "pending" || job.state.kind === "inProgress");
  }
}

/** The transaction of a mutation: its context, the settings and hook handles it received. */
export function mutationTransaction(ctx: MutationContext, settings: StorageSettings, hooks: HookHandles, extras: MutationExtras = {}): Transaction {
  return new ConvexTransaction(ctx.db, ctx, settings, hooks, extras);
}

/**
 * The transaction of a query: reads only. A query that reads a setting (readSignInChallenge, whose methods depend on
 * passkeys.enabled) passes the settings it received; any other reads none.
 */
export function queryTransaction(ctx: QueryContext, settings: StorageSettings | null = null): Transaction {
  return new ConvexTransaction(ctx.db, null, settings, {});
}
