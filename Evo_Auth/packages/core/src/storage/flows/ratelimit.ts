// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0020 REQ-0058 REQ-0068 ARC-0005 ARC-0011 ARC-0036 IMP-0008 IMP-0012
// The flow family 'ratelimit' (ARC-0011, ARC-0036): the fixed-window counter hitRateLimit and the guarded sweep
// of expired rows. A hit reads its own key's row through by_key and writes at most that row; a refused hit writes
// nothing, so a flood past the limit costs one read each. The time is tx.now(). The rows of other keys are removed
// only by sweepRateLimits, at most 1,000 per run behind the cleanupJobs record `ratelimit_sweep`. ensureSweep is
// not a registry operation: the other flow files import it from here when they insert a limiter row of their own.
// Nothing here hashes, so this file imports no crypto; the subject of a key is hashed by the caller.

import type { HitRateLimitOutcome, SweepOutcome } from "../operations.js";
import type { RateLimitDoc } from "../records.js";
import type { Transaction } from "../transaction.js";

/** The key of the singleton cleanupJobs record that holds the id of the pending sweep job. */
export const SWEEP_GUARD_KEY = "ratelimit_sweep";
/** The most expired rows one sweep run deletes. */
export const SWEEP_BATCH_SIZE = 1000;
/** The wait before the next sweep run while limiter rows remain and the last batch was not full. */
export const SWEEP_IDLE_DELAY_MS = 600_000;

function requirePositiveSafeInteger(value: unknown, name: string): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`hitRateLimit: ${name} must be a positive safe integer`);
  }
}

// A wrong argument is a fault in the calling code, never request input, so it throws and the operation is discarded.
function requireArguments(key: unknown, limit: unknown, windowSeconds: unknown, peek: unknown): void {
  if (typeof key !== "string" || key.length === 0) throw new TypeError("hitRateLimit: key must be a non-empty string");
  requirePositiveSafeInteger(limit, "limit");
  requirePositiveSafeInteger(windowSeconds, "windowSeconds");
  if (peek !== undefined && typeof peek !== "boolean") throw new TypeError("hitRateLimit: peek must be a boolean or left out");
}

function refused(row: RateLimitDoc, now: number): HitRateLimitOutcome {
  return { outcome: "rate_limited", retryAfterSeconds: Math.max(1, Math.ceil((row.expiresAt - now) / 1000)) };
}

/**
 * Counts one hit on `key` in a fixed window of `windowSeconds`, admitting at most `limit` hits per window.
 * - No row: inserts count 1 (window start now, expiresAt now plus the window) and calls ensureSweep.
 * - The row's window has ended (now at or past expiresAt): restarts that same row at count 1.
 * - Count below the limit: adds 1. Count at the limit: refuses with rate_limited and writes nothing.
 * `retryAfterSeconds` is Math.max(1, Math.ceil(msLeft / 1000)). With `peek` true the row is read and the answer is
 * the one a hit would get now, but nothing is counted, written or scheduled; an `allowed` peek reports the count
 * already in the window (0 with no live window). A wrong argument throws a TypeError naming it; nothing else throws.
 */
export async function hitRateLimit(
  tx: Transaction,
  key: string,
  limit: number,
  windowSeconds: number,
  peek?: boolean,
): Promise<HitRateLimitOutcome> {
  requireArguments(key, limit, windowSeconds, peek);
  const now = tx.now();
  const [row] = await tx.query("rateLimits", "by_key", { eq: [key], limit: 1 });
  const live = row !== undefined && now < row.expiresAt;
  if (live && row.count >= limit) return refused(row, now);
  if (peek === true) return { outcome: "allowed", count: live ? row.count : 0 };

  const expiresAt = now + windowSeconds * 1000;
  if (row === undefined) {
    await tx.insert("rateLimits", { key, windowStart: now, count: 1, expiresAt });
    await ensureSweep(tx);
    return { outcome: "allowed", count: 1 };
  }
  if (!live) {
    await tx.patch("rateLimits", row._id, { windowStart: now, count: 1, expiresAt });
    return { outcome: "allowed", count: 1 };
  }
  await tx.patch("rateLimits", row._id, { count: row.count + 1 });
  return { outcome: "allowed", count: row.count + 1 };
}

/**
 * Makes sure one sweep job is pending (ARC-0036). Reads the guard record: when it names a job that has not started
 * nothing is written; otherwise it schedules a sweep to run at once and records the job's id in the same operation,
 * so two triggers, in one operation or in two, leave one chain.
 */
export async function ensureSweep(tx: Transaction): Promise<void> {
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [SWEEP_GUARD_KEY], limit: 1 });
  if (guard !== undefined && (await tx.jobPending(guard.jobId))) return;
  const jobId = await tx.schedule(0, { operation: "sweepRateLimits" });
  if (guard === undefined) await tx.insert("cleanupJobs", { key: SWEEP_GUARD_KEY, jobId });
  else await tx.patch("cleanupJobs", guard._id, { jobId });
}

/**
 * One run of the sweep: deletes at most SWEEP_BATCH_SIZE rows whose window has ended (expiresAt at or before now),
 * found through by_expiresAt, then records its successor in the same operation. After a full batch it schedules the
 * next run at once and reports `more`; otherwise it schedules the next run after 600 s while any limiter row remains,
 * and clears the guard record when none remain.
 */
export async function sweepRateLimits(tx: Transaction): Promise<SweepOutcome> {
  const now = tx.now();
  const expired = await tx.query("rateLimits", "by_expiresAt", { lte: now, limit: SWEEP_BATCH_SIZE });
  for (const row of expired) await tx.delete("rateLimits", row._id);
  const full = expired.length === SWEEP_BATCH_SIZE;
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [SWEEP_GUARD_KEY], limit: 1 });

  let delayMs: number | null = null;
  if (full) delayMs = 0;
  else if ((await tx.query("rateLimits", "by_expiresAt", { limit: 1 })).length > 0) delayMs = SWEEP_IDLE_DELAY_MS;

  if (delayMs === null) {
    if (guard !== undefined) await tx.delete("cleanupJobs", guard._id);
  } else {
    const jobId = await tx.schedule(delayMs, { operation: "sweepRateLimits" });
    if (guard === undefined) await tx.insert("cleanupJobs", { key: SWEEP_GUARD_KEY, jobId });
    else await tx.patch("cleanupJobs", guard._id, { jobId });
  }
  return { outcome: "swept", deleted: expired.length, more: full };
}
