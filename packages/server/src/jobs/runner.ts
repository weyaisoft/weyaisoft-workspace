// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0117 ARC-0036 ARC-0062 IMP-0074
// The job runner and its lease (ARC-0062, REQ-0117). The jobs core schedules are rows of the jobs table, written in
// the transaction that scheduled them. One runner per database file runs them, one at a time and through the
// adapter's queue like any operation: in one transaction it checks that it still holds the lease, takes the due job
// with the earliest runAt (ties by seq), deletes the row and runs the storage operation the job names with core's
// own flow, so a successor the flow schedules is written in that same transaction. A flow that throws rolls all of it
// back: the row stays, and a second transaction counts the failure and moves the job's runAt to its next attempt,
// after 1 s, 5 s, 30 s and 2 min, then every 10 min, with no give-up, since the row is the record that the work has
// not been done. A failing job therefore never blocks the due jobs behind it.
//
// The email job (review 15 section 5, the code route's timing) is not a storage operation: it makes a code and calls
// the app's sender, so it runs outside any transaction, through the emailJob option (auth.sendEmailChallenge with the
// server's storage). In one transaction the runner takes the due job and moves its runAt to the next attempt, as a
// failure would; then it runs the email job; then a second transaction deletes the row. The job sets the challenge's
// hashes once and sends only after that write, so a run after a restart or a failure sends nothing twice; a failed send
// is logged by the job and not retried. A throw, a storage failure before the hashes were written, leaves the row for
// its next attempt.
//
// Waking: the runner sleeps until the earliest runAt, and is woken when an operation of this process commits a new
// job, so a chain that schedules its next run at once proceeds without a polling delay. Jobs another process writes
// (a command-line write) are found by the lease renewal, which every 10 seconds also reads the earliest runAt: that
// needs no timer or transaction of its own, and 10 seconds is soon enough for clean-up whose access effects have
// already happened. Every timer is unref'd, so the runner never keeps the process alive by itself.
//
// The lease: the runner_lease row names the one runner of the file and when its lease expires, by the adapter's
// clock. start() takes it when it is absent or expired, or refuses; it is renewed every 10 seconds for 30. When a
// renewal or a job's check finds the row is no longer this runner's, the runner stops at once and reports it.
// stop() lets the running job finish, stops the timers and deletes the row if it is still this runner's.
//
// A log line names the event and, for a failed job, its operation; never its arguments, ids or the error.

import { randomBytes } from "node:crypto";
import type { Logger } from "@evo-auth/core";
import type { OperationContext, ScheduledJob } from "@evo-auth/core/storage";
import { readContext, runJob, type SqliteAdapter } from "../storage/adapter.js";
import type { Connection } from "../storage/driver.js";
import { JOBS_TABLE, LEASE_TABLE, quoted } from "../storage/schema.js";

/** How long a lease lasts after it is taken or renewed. */
export const LEASE_LIFETIME_MS = 30_000;
/** How often the runner renews its lease and looks for jobs another process wrote. */
export const LEASE_RENEW_INTERVAL_MS = 10_000;
/** The delay before each retry of a failing job: the first four retries, then RETRY_STEADY_MS for every later one. */
export const RETRY_DELAYS_MS: readonly number[] = Object.freeze([1_000, 5_000, 30_000, 120_000]);
export const RETRY_STEADY_MS = 600_000;

/** The log events the runner writes. */
export const RUNNER_EVENTS = Object.freeze({
  failed: {
    cleanupBatch: "job.cleanup_batch.failed",
    sweepRateLimits: "job.sweep_rate_limits.failed",
    sweepAuthEvents: "job.sweep_auth_events.failed",
    sweepSessions: "job.sweep_sessions.failed",
    sweepAuthCodes: "job.sweep_auth_codes.failed",
    organizationCleanupBatch: "job.organization_cleanup_batch.failed",
    sweepInvitations: "job.sweep_invitations.failed",
    sweepEmailChallenges: "job.sweep_email_challenges.failed",
    sweepSecondFactors: "job.sweep_second_factors.failed",
    sweepSignInChallenges: "job.sweep_signin_challenges.failed",
    sendEmailChallenge: "job.send_email_challenge.failed",
  } satisfies Record<ScheduledJob["operation"], string>,
  /** A job whose row names no operation the runner knows. */
  unknownFailed: "job.unknown.failed",
  /** The lease was found to be another runner's: this runner has stopped running jobs. */
  leaseLost: "runner.lease_lost",
  /** A runner transaction failed outside any job: taking or renewing the lease, or finding the next job. */
  runnerFailed: "runner.failed",
});

/** The longest delay setTimeout takes; a later wake-up is reached through the renewals. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** The delay before the next attempt of a job that has now failed `attempts` times (1 or more). */
export function retryDelayMs(attempts: number): number {
  return RETRY_DELAYS_MS[attempts - 1] ?? RETRY_STEADY_MS;
}

export interface JobRunnerOptions {
  /** The open storage whose jobs this runner runs. */
  readonly storage: SqliteAdapter;
  /** The settings and hooks each job's operation runs with. */
  readonly context: OperationContext;
  /** Core's logger: the runner passes it event names only. */
  readonly logger: Logger;
  /** Called once when the runner finds its lease is another runner's and stops running jobs. */
  readonly onLeaseLost?: () => void;
  /**
   * Runs the email job for a challenge: (challengeId) => auth.sendEmailChallenge(challengeId, { storage }). Without it
   * an email job fails each attempt and stays in the table.
   */
  readonly emailJob?: (challengeId: string) => Promise<void>;
}

/** What one pass of the runner did. */
export interface RunnerStep {
  /** The operation of each job that ran and committed, in order. */
  readonly ran: readonly string[];
  /** The operation of each job that failed and was put back for a later attempt, in order. */
  readonly failed: readonly string[];
  /** The earliest runAt of the jobs left, or null when none is left or the pass ended early. */
  readonly next: number | null;
}

export type RunnerState = "new" | "running" | "lost" | "stopped";

export interface JobRunner {
  /** Takes the lease, or throws when another runner holds it; then runs the due jobs and keeps running them. */
  start(): Promise<void>;
  /** Lets the running job finish, stops the timers and releases the lease if it is still this runner's. */
  stop(): Promise<void>;
  /** Runs every job due now, one transaction each, in turn with any pass already running; what the timers call. */
  step(): Promise<RunnerStep>;
  /** Renews the lease and looks for jobs written by another process; what the renewal timer calls. */
  renew(): Promise<void>;
  readonly state: RunnerState;
}

const OPTION_KEYS: ReadonlySet<PropertyKey> = new Set(["storage", "context", "logger", "onLeaseLost", "emailJob"]);

function readOptions(options: unknown): JobRunnerOptions {
  if (options === null || typeof options !== "object") throw new TypeError("createJobRunner: options must be { storage, context, logger, onLeaseLost?, emailJob? }");
  for (const key of Reflect.ownKeys(options)) {
    if (!OPTION_KEYS.has(key)) {
      throw new TypeError(`createJobRunner: options may hold only storage, context, logger, onLeaseLost and emailJob; ${String(key)} is not one of them`);
    }
  }
  const { storage, context, logger, onLeaseLost, emailJob } = options as Partial<Record<keyof JobRunnerOptions, unknown>>;
  if (storage === null || typeof storage !== "object" || typeof (storage as { transactWithTables?: unknown }).transactWithTables !== "function") {
    throw new TypeError("createJobRunner: options.storage must be the open SQLite storage");
  }
  if (typeof logger !== "function") throw new TypeError("createJobRunner: options.logger must be a function");
  if (onLeaseLost !== undefined && typeof onLeaseLost !== "function") throw new TypeError("createJobRunner: options.onLeaseLost must be a function");
  if (emailJob !== undefined && typeof emailJob !== "function") throw new TypeError("createJobRunner: options.emailJob must be a function");
  return {
    storage: storage as SqliteAdapter,
    context: readContext(context),
    logger: logger as Logger,
    ...(onLeaseLost === undefined ? {} : { onLeaseLost: onLeaseLost as () => void }),
    ...(emailJob === undefined ? {} : { emailJob: emailJob as (challengeId: string) => Promise<void> }),
  };
}

const JOBS = quoted(JOBS_TABLE);
const LEASE = quoted(LEASE_TABLE);

const SQL = Object.freeze({
  takeLease: `INSERT INTO ${LEASE} ("id", "holder", "expiresAt") VALUES (1, ?, ?) ON CONFLICT ("id") DO UPDATE SET "holder" = excluded."holder", "expiresAt" = excluded."expiresAt" WHERE ${LEASE}."expiresAt" <= ?`,
  renewLease: `UPDATE ${LEASE} SET "expiresAt" = ? WHERE "id" = 1 AND "holder" = ?`,
  holdsLease: `SELECT 1 AS "held" FROM ${LEASE} WHERE "id" = 1 AND "holder" = ?`,
  releaseLease: `DELETE FROM ${LEASE} WHERE "id" = 1 AND "holder" = ?`,
  dueJob: `SELECT "id", "job" FROM ${JOBS} WHERE "runAt" <= ? ORDER BY "runAt", "seq" LIMIT 1`,
  nextRunAt: `SELECT "runAt" FROM ${JOBS} ORDER BY "runAt", "seq" LIMIT 1`,
  deleteJob: `DELETE FROM ${JOBS} WHERE "id" = ?`,
  failJob: `UPDATE ${JOBS} SET "attempts" = "attempts" + 1, "runAt" = ? + (CASE "attempts" ${RETRY_DELAYS_MS.map((delay, i) => `WHEN ${i} THEN ${delay}`).join(" ")} ELSE ${RETRY_STEADY_MS} END) WHERE "id" = ?`,
});

/** The refusal of a second runner on the same file. It names the lease, never the holder. */
const LEASE_HELD = "runner_lease: another server is running on this database file and holds its job runner lease; stop that server, or wait for its lease to expire, before starting this one";

const OPERATIONS: ReadonlySet<string> = new Set(Object.keys(RUNNER_EVENTS.failed));

/** The operation a stored job names, or "unknown" when the row does not name one the runner knows. */
function operationOf(text: string): ScheduledJob["operation"] | "unknown" {
  try {
    const operation = (JSON.parse(text) as { readonly operation?: unknown } | null)?.operation;
    return typeof operation === "string" && OPERATIONS.has(operation) ? (operation as ScheduledJob["operation"]) : "unknown";
  } catch {
    return "unknown";
  }
}

type JobResult =
  | { readonly kind: "ran" | "failed"; readonly operation: string }
  | { readonly kind: "email"; readonly id: string; readonly challengeId: string }
  | { readonly kind: "idle"; readonly now: number; readonly next: number | null }
  | { readonly kind: "lost" };

/** Creates the runner of the jobs in `storage`; nothing runs until start(). */
export function createJobRunner(options: JobRunnerOptions): JobRunner {
  const { storage, context, logger, onLeaseLost, emailJob } = readOptions(options);
  const holder = randomBytes(16).toString("base64url");
  let state: RunnerState = "new";
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;
  let renewTimer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let wakeQueued = false;
  // Passes run one after another; the renewal runs beside them, so a long pass never delays it.
  let passes: Promise<unknown> = Promise.resolve();
  let renewing: Promise<unknown> = Promise.resolve();
  let stopping: Promise<void> | undefined;

  const log = (event: string): void => {
    try {
      logger(event);
    } catch {
      // A logger's failure never changes what the runner does.
    }
  };

  const holds = (tables: Connection): boolean => tables.get(SQL.holdsLease, [holder]) !== undefined;
  const nextRunAt = (tables: Connection): number | null => {
    const row = tables.get(SQL.nextRunAt, []);
    return row === undefined ? null : (row["runAt"] as number);
  };

  function halt(): void {
    clearTimeout(wakeTimer);
    clearInterval(renewTimer);
    wakeTimer = undefined;
    renewTimer = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
  }

  function loseLease(): void {
    if (state !== "running") return;
    state = "lost";
    halt();
    log(RUNNER_EVENTS.leaseLost);
    try {
      onLeaseLost?.();
    } catch {
      // The server's callback failing does not restart the runner.
    }
  }

  /** Sets the wake-up for the earliest job, or clears it when there is none. */
  function arm(next: number | null, now: number): void {
    clearTimeout(wakeTimer);
    wakeTimer = undefined;
    if (state !== "running" || next === null) return;
    wakeTimer = setTimeout(wake, Math.min(Math.max(0, next - now), MAX_TIMER_MS));
    wakeTimer.unref();
  }

  /** Queues one pass unless one is already waiting to start; the waiting pass will see the new job. */
  function wake(): void {
    if (state !== "running" || wakeQueued) return;
    wakeQueued = true;
    const run = passes.then(() => {
      wakeQueued = false;
      return pass();
    });
    passes = run.catch(() => log(RUNNER_EVENTS.runnerFailed));
  }

  /** Counts a failure of the job and moves it to its next attempt, if this runner still holds the lease. */
  async function recordFailure(id: string): Promise<boolean> {
    return storage.transactWithTables(context, async (tx, tables) => {
      if (!holds(tables)) return false;
      tables.run(SQL.failJob, [tx.now(), id]);
      return true;
    });
  }

  /** Runs the earliest due job in a transaction of its own. */
  async function runOne(): Promise<JobResult> {
    let picked: { readonly id: string; readonly operation: string } | undefined;
    try {
      return await storage.transactWithTables(context, async (tx, tables): Promise<JobResult> => {
        if (!holds(tables)) return { kind: "lost" };
        const now = tx.now();
        const row = tables.get(SQL.dueJob, [now]);
        if (row === undefined) return { kind: "idle", now, next: nextRunAt(tables) };
        const text = row["job"] as string;
        picked = { id: row["id"] as string, operation: operationOf(text) };
        const job = JSON.parse(text) as ScheduledJob;
        if (job.operation === "sendEmailChallenge" && typeof job.challengeId === "string") {
          // Taken, and moved to its next attempt in case this run does not finish; the row is deleted once it has.
          tables.run(SQL.failJob, [now, picked.id]);
          return { kind: "email", id: picked.id, challengeId: job.challengeId };
        }
        tables.run(SQL.deleteJob, [picked.id]);
        await runJob(tx, job);
        return { kind: "ran", operation: picked.operation };
      });
    } catch (error) {
      // A throw before a job was taken is the runner's own failure: nothing is counted against a job.
      if (picked === undefined) throw error;
      if (!(await recordFailure(picked.id))) return { kind: "lost" };
      const { operation } = picked;
      log(operation === "unknown" ? RUNNER_EVENTS.unknownFailed : RUNNER_EVENTS.failed[operation as ScheduledJob["operation"]]);
      return { kind: "failed", operation };
    }
  }

  /** Runs the email job outside any transaction, then deletes its row; a throw leaves the row for its next attempt. */
  async function runEmail(id: string, challengeId: string): Promise<Exclude<JobResult, { readonly kind: "email" }>> {
    const operation = "sendEmailChallenge";
    try {
      if (emailJob === undefined) throw new Error("no email job");
      await emailJob(challengeId);
    } catch {
      log(RUNNER_EVENTS.failed[operation]);
      return { kind: "failed", operation };
    }
    const deleted = await storage.transactWithTables(context, async (_tx, tables) => {
      if (!holds(tables)) return false;
      tables.run(SQL.deleteJob, [id]);
      return true;
    });
    return deleted ? { kind: "ran", operation } : { kind: "lost" };
  }

  /** Runs jobs until none is due, then sleeps until the earliest one left. */
  async function pass(): Promise<RunnerStep> {
    const ran: string[] = [];
    const failed: string[] = [];
    while (state === "running") {
      const taken = await runOne();
      const result = taken.kind === "email" ? await runEmail(taken.id, taken.challengeId) : taken;
      if (result.kind === "lost") {
        loseLease();
        break;
      }
      if (result.kind === "idle") {
        arm(result.next, result.now);
        return { ran, failed, next: result.next };
      }
      (result.kind === "ran" ? ran : failed).push(result.operation);
    }
    return { ran, failed, next: null };
  }

  async function renewOnce(): Promise<void> {
    if (state !== "running") return;
    const result = await storage.transactWithTables(context, async (tx, tables) => {
      const now = tx.now();
      if (tables.run(SQL.renewLease, [now + LEASE_LIFETIME_MS, holder]) === 0) return null;
      return { now, next: nextRunAt(tables) };
    });
    if (result === null) loseLease();
    else if (result.next !== null && result.next <= result.now) wake();
    else arm(result.next, result.now);
  }

  function renew(): Promise<void> {
    const run = renewing.then(renewOnce);
    renewing = run.catch(() => undefined);
    return run;
  }

  async function start(): Promise<void> {
    if (state !== "new") throw new Error("the job runner has already been started");
    state = "running";
    let taken: boolean;
    try {
      taken = await storage.transactWithTables(context, async (tx, tables) => {
        const now = tx.now();
        return tables.run(SQL.takeLease, [holder, now + LEASE_LIFETIME_MS, now]) === 1;
      });
    } catch (error) {
      state = "new";
      throw error;
    }
    if (!taken) {
      state = "new";
      throw new Error(LEASE_HELD);
    }
    unsubscribe = storage.onJobCommitted(wake);
    renewTimer = setInterval(() => {
      renew().catch(() => log(RUNNER_EVENTS.runnerFailed));
    }, LEASE_RENEW_INTERVAL_MS);
    renewTimer.unref();
    // The jobs already due, after a restart among them, run at once.
    wake();
  }

  function stop(): Promise<void> {
    if (stopping !== undefined) return stopping;
    const started = state !== "new";
    state = "stopped";
    halt();
    stopping = (async () => {
      await passes;
      await renewing;
      if (started) {
        await storage.transactWithTables(context, async (_tx, tables) => {
          tables.run(SQL.releaseLease, [holder]);
        });
      }
    })();
    return stopping;
  }

  return Object.freeze({
    start,
    stop,
    step(): Promise<RunnerStep> {
      const run = passes.then(pass);
      passes = run.catch(() => log(RUNNER_EVENTS.runnerFailed));
      return run;
    },
    renew,
    get state() {
      return state;
    },
  });
}
