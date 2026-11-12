// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0021 ARC-0005 ARC-0008 ARC-0036 IMP-0052
// The flow family 'purge' (ARC-0036, ARC-0008, REQ-0020): when a session row may be deleted, and the guarded sweep
// that deletes it. Each session row carries purgeAt, the time from which it may be deleted: expiresAt plus
// authEvents.retentionSeconds when it is created, brought forward to revokedAt plus that retention when it is revoked,
// never moved later. The retention is the transaction's settings.authEventsRetentionSeconds at the moment of the
// write; the sweep never reads it, so changing the setting rewrites no row. An auth event is written while its session
// is alive and expires that long after, so no event outlives the session it names.
//
// writeRevocation is the one place that sets a session's revokedAt: every revoking flow calls it, so revokedAt and
// purgeAt are always written together. sweepSessions deletes by purgeAt alone, through sessions.by_purgeAt, at most
// SESSION_SWEEP_BATCH_SIZE rows per run behind the cleanupJobs record `sessions_sweep`; each run asks again for the rows
// due now and never pages with a cursor. Nothing here logs, and no error quotes a value.

import type { SweepOutcome } from "../operations.js";
import type { RevokeReason, SessionDoc } from "../records.js";
import type { Transaction } from "../transaction.js";

/** The key of the singleton cleanupJobs record that holds the id of the pending session sweep job. */
export const SESSION_SWEEP_GUARD_KEY = "sessions_sweep";
/** The most session rows one sweep run deletes. */
export const SESSION_SWEEP_BATCH_SIZE = 1000;
/** The wait before the next sweep run while session rows remain and the last batch was not full. */
export const SESSION_SWEEP_IDLE_DELAY_MS = 600_000;

/** The time a session dead since `deadAt` may be deleted: `deadAt` plus the retention setting in force now. */
export function purgeAfter(tx: Transaction, deadAt: number): number {
  return deadAt + tx.settings.authEventsRetentionSeconds * 1000;
}

/**
 * Revokes a session row that is not yet revoked: sets revokedAt to now and revokeReason, and brings purgeAt forward to
 * now plus the retention when that is earlier than the row's purgeAt; it never moves purgeAt later. Records no event:
 * the caller records the ones its revocation needs. A row that is already revoked is a fault in the caller, which
 * checks first, so it throws and nothing is written: the first revocation, its reason and its purgeAt stand.
 */
export async function writeRevocation(tx: Transaction, session: SessionDoc, reason: RevokeReason): Promise<void> {
  if (session.revokedAt !== undefined) throw new Error("writeRevocation: the session is already revoked");
  const now = tx.now();
  await tx.patch("sessions", session._id, {
    revokedAt: now,
    revokeReason: reason,
    purgeAt: Math.min(session.purgeAt, purgeAfter(tx, now)),
  });
}

/**
 * Makes sure one session sweep job is pending (ARC-0036). Reads the guard record: when it names a job that has not
 * run nothing is written; otherwise it schedules a sweep to run at once and records the job's id in the same
 * operation, so two triggers, in one operation or in two, leave one chain.
 */
export async function ensureSessionSweep(tx: Transaction): Promise<void> {
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [SESSION_SWEEP_GUARD_KEY], limit: 1 });
  if (guard !== undefined && (await tx.jobPending(guard.jobId))) return;
  const jobId = await tx.schedule(0, { operation: "sweepSessions" });
  if (guard === undefined) await tx.insert("cleanupJobs", { key: SESSION_SWEEP_GUARD_KEY, jobId });
  else await tx.patch("cleanupJobs", guard._id, { jobId });
}

/**
 * One run of the session sweep: deletes at most SESSION_SWEEP_BATCH_SIZE rows whose purgeAt is at or before now,
 * found through by_purgeAt, then records its successor in the same operation. It reads neither expiresAt nor
 * revokedAt: purgeAt alone decides. After a full batch it schedules the next run at once and reports `more`;
 * otherwise it schedules the next run after 600 s while any session row remains, and clears the guard record when
 * none remain.
 */
export async function sweepSessions(tx: Transaction): Promise<SweepOutcome> {
  const now = tx.now();
  const due = await tx.query("sessions", "by_purgeAt", { lte: now, limit: SESSION_SWEEP_BATCH_SIZE });
  for (const row of due) await tx.delete("sessions", row._id);
  const full = due.length === SESSION_SWEEP_BATCH_SIZE;
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [SESSION_SWEEP_GUARD_KEY], limit: 1 });

  let delayMs: number | null = null;
  if (full) delayMs = 0;
  else if ((await tx.query("sessions", "by_purgeAt", { limit: 1 })).length > 0) delayMs = SESSION_SWEEP_IDLE_DELAY_MS;

  if (delayMs === null) {
    if (guard !== undefined) await tx.delete("cleanupJobs", guard._id);
  } else {
    const jobId = await tx.schedule(delayMs, { operation: "sweepSessions" });
    if (guard === undefined) await tx.insert("cleanupJobs", { key: SESSION_SWEEP_GUARD_KEY, jobId });
    else await tx.patch("cleanupJobs", guard._id, { jobId });
  }
  return { outcome: "swept", deleted: due.length, more: full };
}
