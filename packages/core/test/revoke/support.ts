// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0023 REQ-0034 REQ-0035 REQ-0076 TST-0009 TST-0046
// Shared support for the revocation tests: rows seeded straight into the in-memory adapter, a counting proxy around
// the transaction an operation runs in (each read with the rows it returned and the limit it asked for, each write
// with its table, in call order), and helpers to read a user's rows. The adapter itself is not changed. Nothing here
// makes or prints a token, a nonce or a hash.

import { sessionIsLive } from "../../src/storage/flows/match.js";
import {
  flows,
  type Doc,
  type Hooks,
  type IndexRange,
  type ScheduledJob,
  type TableName,
  type Transaction,
  type UserFields,
} from "../../src/storage/index.js";
import { createMemoryAdapter, createMemoryClock, type MemoryAdapter } from "../../src/testing/index.js";

export const SECOND = 1000;

/** One transaction call, in order. `rows` is what a read returned; `limit` is what a query asked for. */
export type Call =
  | { readonly kind: "get"; readonly table: TableName; readonly rows: number }
  | { readonly kind: "query"; readonly table: TableName; readonly index: string; readonly limit: number | undefined; readonly rows: number }
  | { readonly kind: "insert" | "patch" | "delete"; readonly table: TableName }
  | { readonly kind: "schedule"; readonly job: ScheduledJob }
  | { readonly kind: "jobPending" };

/** A transaction that records each call, with the rows a read returned, before handing back the answer. */
export function countingTransaction(tx: Transaction, calls: Call[]): Transaction {
  const counted = {
    settings: tx.settings,
    hooks: tx.hooks,
    now: () => tx.now(),
    get: async (table: TableName, id: string) => {
      const row = await tx.get(table, id);
      calls.push({ kind: "get", table, rows: row === null ? 0 : 1 });
      return row;
    },
    query: async (table: TableName, index: string, range?: IndexRange) => {
      const rows = await (tx.query as (t: TableName, i: string, r?: IndexRange) => Promise<unknown[]>)(table, index, range);
      calls.push({ kind: "query", table, index, limit: range?.limit, rows: rows.length });
      return rows;
    },
    insert: (table: TableName, fields: object) => {
      calls.push({ kind: "insert", table });
      return (tx.insert as (t: TableName, f: object) => Promise<string>)(table, fields);
    },
    patch: (table: TableName, id: string, fields: object) => {
      calls.push({ kind: "patch", table });
      return (tx.patch as (t: TableName, i: string, f: object) => Promise<void>)(table, id, fields);
    },
    delete: (table: TableName, id: string) => {
      calls.push({ kind: "delete", table });
      return tx.delete(table, id);
    },
    schedule: (delayMs: number, job: ScheduledJob) => {
      calls.push({ kind: "schedule", job });
      return tx.schedule(delayMs, job);
    },
    jobPending: (jobId: string) => {
      calls.push({ kind: "jobPending" });
      return tx.jobPending(jobId);
    },
  };
  return counted as unknown as Transaction;
}

/** Runs one flow function as one adapter operation through the counting proxy and returns its result and calls. */
export async function counted<R>(adapter: MemoryAdapter, flow: (tx: Transaction) => Promise<R>): Promise<{ result: R; calls: Call[] }> {
  const calls: Call[] = [];
  const result = await adapter.transact((tx) => flow(countingTransaction(tx, calls)));
  return { result, calls };
}

/** Like `counted`, for a call expected to throw: the error and the calls made before it. */
export async function countedFailure(adapter: MemoryAdapter, flow: (tx: Transaction) => Promise<unknown>): Promise<{ error: unknown; calls: Call[] }> {
  const calls: Call[] = [];
  try {
    await adapter.transact((tx) => flow(countingTransaction(tx, calls)));
  } catch (error) {
    return { error, calls };
  }
  throw new Error("test: expected the operation to throw");
}

/** The calls that touch `table`. */
export function on(calls: readonly Call[], table: TableName): Call[] {
  return calls.filter((call) => "table" in call && call.table === table);
}

/** The writes (insert, patch, delete) to `table`. */
export function writesTo(calls: readonly Call[], table: TableName): Call[] {
  return on(calls, table).filter((call) => call.kind === "insert" || call.kind === "patch" || call.kind === "delete");
}

/** Rows read from the three tables cleanupBatch empties, and rows deleted from them. */
export function batchCounts(calls: readonly Call[]): { readRows: number; deletes: number; userReads: number } {
  const tables: readonly TableName[] = ["sessions", "accounts", "authEvents"];
  let readRows = 0;
  let deletes = 0;
  let userReads = 0;
  for (const call of calls) {
    if ((call.kind === "get" || call.kind === "query") && tables.includes(call.table)) readRows += call.rows;
    if ((call.kind === "get" || call.kind === "query") && call.table === "users") userReads += 1;
    if (call.kind === "delete") deletes += 1;
  }
  return { readRows, deletes, userReads };
}

export function createFixture(options: { readonly hooks?: Hooks } = {}): MemoryAdapter {
  return createMemoryAdapter({ clock: createMemoryClock(), ...(options.hooks === undefined ? {} : { hooks: options.hooks }) });
}

export const USER: UserFields = {
  displayName: "Revoke Tester",
  avatarUrl: "https://avatars.example.com/revoke-tester.png",
  createdAt: 0,
  updatedAt: 0,
  publicMetadata: { plan: "pro" },
  privateMetadata: { note: "kept private" },
};

export async function addUser(adapter: MemoryAdapter, fields: Partial<UserFields> = {}): Promise<string> {
  return adapter.transact(async (tx) => {
    const now = tx.now();
    return tx.insert("users", { ...USER, createdAt: now, updatedAt: now, ...fields });
  });
}

let sessionCounter = 0;

/** Inserts `count` live sessions for the user in one operation, created now, and returns their session ids. */
export async function addSessions(adapter: MemoryAdapter, userId: string, count: number): Promise<string[]> {
  return adapter.transact(async (tx) => {
    const now = tx.now();
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      sessionCounter += 1;
      const sessionId = `revoke-test-session-${sessionCounter}`;
      await tx.insert("sessions", {
        sessionId,
        userId,
        createdAt: now,
        lastActiveAt: now,
        expiresAt: now + tx.settings.sessionLifetimeSeconds * SECOND,
        purgeAt: now + (tx.settings.sessionLifetimeSeconds + tx.settings.authEventsRetentionSeconds) * SECOND,
        eventsUntil: now + tx.settings.authEventsRetentionSeconds * SECOND,
        userAgent: "Test Browser/1.0",
        currentGeneration: 0,
        currentNonceHashes: [`test-hash-${sessionCounter}`],
      });
      ids.push(sessionId);
    }
    return ids;
  });
}

let accountCounter = 0;

export async function addAccount(adapter: MemoryAdapter, userId: string): Promise<void> {
  accountCounter += 1;
  const n = accountCounter;
  await adapter.transact(async (tx) => {
    await tx.insert("accounts", { userId, provider: "github", providerUserId: `revoke-test-${n}`, login: `tester-${n}`, linkedAt: tx.now() });
  });
}

/** Records an event for the user through recordEvent, as a flow would. */
export async function addEvent(adapter: MemoryAdapter, userId: string): Promise<void> {
  await adapter.transact((tx) => flows.recordEvent(tx, { type: "sign_in", userId }));
}

/** Every committed row carrying the user's id, in the three tables cleanupBatch empties. */
export function rowsOf(adapter: MemoryAdapter, userId: string): { sessions: Doc<"sessions">[]; accounts: Doc<"accounts">[]; events: Doc<"authEvents">[] } {
  return {
    sessions: adapter.dump("sessions").filter((row) => row.userId === userId),
    accounts: adapter.dump("accounts").filter((row) => row.userId === userId),
    events: adapter.dump("authEvents").filter((row) => row.userId === userId),
  };
}

export function userRow(adapter: MemoryAdapter, userId: string): Doc<"users"> {
  const row = adapter.dump("users").find((user) => user._id === userId);
  if (row === undefined) throw new Error("test: no user row has that id");
  return row;
}

/** The sessions of the user that sessionIsLive admits now, from the committed rows. */
export function liveSessions(adapter: MemoryAdapter, userId: string): Doc<"sessions">[] {
  const user = adapter.dump("users").find((row) => row._id === userId) ?? null;
  const now = adapter.clock.now();
  return rowsOf(adapter, userId).sessions.filter((session) => sessionIsLive(user, session, now));
}

/** The pending cleanupBatch jobs. */
export function cleanupJobs(adapter: MemoryAdapter): { readonly runAt: number; readonly userId: string }[] {
  return adapter.jobs
    .list()
    .flatMap((pending) => (pending.job.operation === "cleanupBatch" ? [{ runAt: pending.runAt, userId: pending.job.userId }] : []));
}

/** A snapshot of every table and the job list, for "nothing was written" checks. */
export function snapshot(adapter: MemoryAdapter): string {
  const tables = ["users", "accounts", "sessions", "rateLimits", "cleanupJobs", "authEvents"] as const;
  return JSON.stringify([tables.map((table) => adapter.dump(table)), adapter.jobs.list()]);
}
