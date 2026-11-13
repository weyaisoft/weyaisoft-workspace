// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0016 REQ-0021 ARC-0014 ARC-0036 IMP-0033
// The flow family 'audit' (ARC-0014, ARC-0036): recordEvent writes one authEvents row inside the calling flow's own
// transaction, so the event exists exactly when the change it records committed, and sweepAuthEvents removes expired
// rows behind the cleanupJobs record `authevents_sweep`. recordEvent refuses an event that names a session;
// recordSessionEvent writes those, is no flow or operation, and is called only by writeSessionEvents (purge.ts). The
// row holds only type, userId, sessionId, reason, actorUserId, provider, providerUserId, organizationId, at and expiresAt: the writer
// refuses any other field in the event, so a token, a token hash, a secret, an address or a redirect value cannot be
// passed in. provider and providerUserId belong to account_linked and account_unlinked alone, which must carry both,
// with the bounds of the account fields (ARC-0048). passkey_added and passkey_removed carry the user only, never a
// credential id, key or counter (ARC-0077). The organisation events (ORGANIZATION_EVENT_TYPES) must carry
// organizationId, and no other event may (ARC-0087). actorUserId is a
// separate, optional argument that only the admin flows pass (ARC-0045): the admin who made the change. `at` is tx.now() and `expiresAt` is `at`
// plus the retention setting in force at that moment; changing the setting rewrites no row already written. A wrong
// argument is a fault in the calling code, never request input, so it throws a TypeError that names the field and never
// quotes a value, and nothing is written. Nothing here logs. The redirect_fallback event is gated by its two rate-limit
// buckets in route code (src/audit), because this file may not import the bucket helpers.

import type { AuthEventInput, RecordEventOutcome, SweepOutcome } from "../operations.js";
import {
  AUTH_EVENT_TYPES,
  ORGANIZATION_EVENT_TYPES,
  REVOKE_REASONS,
  type AuthEventFields,
  type AuthEventType,
  type RevokeReason,
} from "../records.js";
import type { Transaction } from "../transaction.js";

/** The key of the singleton cleanupJobs record that holds the id of the pending event sweep job. */
export const EVENT_SWEEP_GUARD_KEY = "authevents_sweep";
/** The most expired rows one sweep run deletes. */
export const EVENT_SWEEP_BATCH_SIZE = 1000;
/** The wait before the next sweep run while event rows remain and the last batch was not full. */
export const EVENT_SWEEP_IDLE_DELAY_MS = 600_000;

const EVENT_TYPES: ReadonlySet<string> = new Set(AUTH_EVENT_TYPES);
const REASONS: ReadonlySet<string> = new Set(REVOKE_REASONS);
const ALLOWED_FIELDS: ReadonlySet<string | symbol> = new Set(["type", "userId", "sessionId", "reason", "provider", "providerUserId", "organizationId"]);
const ACCOUNT_EVENTS: ReadonlySet<string> = new Set(["account_linked", "account_unlinked"]);
const ORGANIZATION_EVENTS: ReadonlySet<string> = new Set(ORGANIZATION_EVENT_TYPES);
/** The provider id grammar of ARC-0043, which an event's provider follows as an account's does (ARC-0048). */
const PROVIDER_ID = /^[a-z][a-z0-9]{1,31}$/;
/** The longest providerUserId an event holds, the account field's bound (ARC-0040, ARC-0048). */
const MAX_PROVIDER_USER_ID_LENGTH = 255;

function requireNonEmptyString(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) throw new TypeError(`recordEvent: ${name} must be a non-empty string`);
}

/**
 * Checks the event and returns the row's own fields. The four allowed properties are read from the object once, into
 * locals, and the checks and the write use those copies, so a getter cannot answer differently the second time. A
 * property that is present but undefined counts as not given.
 */
function checkedFields(
  event: unknown,
): Pick<AuthEventFields, "type" | "userId" | "sessionId" | "reason" | "provider" | "providerUserId" | "organizationId"> {
  if (event === null || typeof event !== "object") throw new TypeError("recordEvent: event must be an object");
  for (const key of Reflect.ownKeys(event)) {
    if (!ALLOWED_FIELDS.has(key)) {
      const named = typeof key === "symbol" ? "a symbol property" : `the property "${key}"`;
      throw new TypeError(`recordEvent: event may hold only type, userId, sessionId, reason, provider, providerUserId and organizationId, not ${named}`);
    }
  }
  const source = event as Record<string, unknown>;
  const type = source.type;
  const userId = source.userId;
  const sessionId = source.sessionId;
  const reason = source.reason;
  const provider = source.provider;
  const providerUserId = source.providerUserId;
  const organizationId = source.organizationId;

  if (typeof type !== "string" || !EVENT_TYPES.has(type)) throw new TypeError("recordEvent: type must be one of the auth event types");
  if (userId !== undefined) requireNonEmptyString(userId, "userId");
  if (sessionId !== undefined) requireNonEmptyString(sessionId, "sessionId");
  if (reason !== undefined && (typeof reason !== "string" || !REASONS.has(reason))) {
    throw new TypeError("recordEvent: reason must be one of the revoke reasons");
  }
  if (reason !== undefined && type !== "session_revoked") throw new TypeError("recordEvent: reason is allowed only on a session_revoked event");
  if (reason === undefined && type === "session_revoked") throw new TypeError("recordEvent: a session_revoked event needs a reason");
  if (ACCOUNT_EVENTS.has(type)) {
    if (typeof provider !== "string" || !PROVIDER_ID.test(provider)) throw new TypeError("recordEvent: provider must be a provider id");
    if (typeof providerUserId !== "string" || providerUserId.length === 0 || providerUserId.length > MAX_PROVIDER_USER_ID_LENGTH) {
      throw new TypeError(`recordEvent: providerUserId must be text of 1 to ${MAX_PROVIDER_USER_ID_LENGTH} characters`);
    }
  } else if (provider !== undefined || providerUserId !== undefined) {
    throw new TypeError("recordEvent: provider and providerUserId are allowed only on account_linked and account_unlinked");
  }
  if (ORGANIZATION_EVENTS.has(type)) requireNonEmptyString(organizationId, "organizationId");
  else if (organizationId !== undefined) throw new TypeError("recordEvent: organizationId is allowed only on the organisation events");

  return {
    type: type as AuthEventType,
    ...(userId === undefined ? {} : { userId: userId as string }),
    ...(sessionId === undefined ? {} : { sessionId: sessionId as string }),
    ...(reason === undefined ? {} : { reason: reason as RevokeReason }),
    ...(provider === undefined ? {} : { provider: provider as string }),
    ...(providerUserId === undefined ? {} : { providerUserId: providerUserId as string }),
    ...(organizationId === undefined ? {} : { organizationId: organizationId as string }),
  };
}

/**
 * Writes one authEvents row: the checked fields, `at` from the transaction's clock and `expiresAt` as `at` plus
 * authEventsRetentionSeconds in milliseconds, then makes sure a sweep is pending. The caller never supplies `at` or
 * `expiresAt`. Call it inside the transaction of the change the event records; a later failure of that operation
 * discards the event with it. An event that names a session is refused before anything is written: a sessionId
 * property, own or inherited, whatever its value. Such an event is written by recordSessionEvent, with its session row.
 * `actorUserId`, when given, is the admin who made the change; only the admin flows pass it.
 */
export async function recordEvent(tx: Transaction, event: AuthEventInput, actorUserId?: string): Promise<RecordEventOutcome> {
  if (event !== null && typeof event === "object" && "sessionId" in event) {
    throw new TypeError("recordEvent: sessionId may not be present; an event that names a session is written with its session row");
  }
  const fields = checkedFields(event);
  return writeEvent(tx, fields, checkedActor(actorUserId, "recordEvent"));
}

/**
 * Writes one authEvents row that names a session, with the same checks and row as recordEvent; sessionId must be a
 * non-empty string. It is not a flow or an operation: writeSessionEvents calls it, in the operation that writes the
 * session row's eventsUntil and purgeAt for the event.
 */
export async function recordSessionEvent(
  tx: Transaction,
  event: AuthEventInput & { readonly sessionId: string },
  actorUserId?: string,
): Promise<RecordEventOutcome> {
  const fields = checkedFields(event);
  if (fields.sessionId === undefined) throw new TypeError("recordSessionEvent: sessionId must be a non-empty string");
  return writeEvent(tx, fields, checkedActor(actorUserId, "recordSessionEvent"));
}

/** The actor argument: undefined, or a non-empty string; anything else is a TypeError naming it. */
function checkedActor(actorUserId: unknown, caller: string): string | undefined {
  if (actorUserId === undefined) return undefined;
  if (typeof actorUserId !== "string" || actorUserId.length === 0) throw new TypeError(`${caller}: actorUserId must be a non-empty string`);
  return actorUserId;
}

/** Inserts the checked fields as one row with `at` and `expiresAt`, then makes sure a sweep is pending. */
async function writeEvent(tx: Transaction, fields: ReturnType<typeof checkedFields>, actorUserId: string | undefined): Promise<RecordEventOutcome> {
  const at = tx.now();
  const actor = actorUserId === undefined ? {} : { actorUserId };
  await tx.insert("authEvents", { ...fields, ...actor, at, expiresAt: at + tx.settings.authEventsRetentionSeconds * 1000 });
  await ensureEventSweep(tx);
  return { outcome: "recorded" };
}

/**
 * Makes sure one event sweep job is pending (ARC-0036). Reads the guard record: when it names a job that has not
 * started nothing is written; otherwise it schedules a sweep to run at once and records the job's id in the same
 * operation, so two triggers, in one operation or in two, leave one chain.
 */
export async function ensureEventSweep(tx: Transaction): Promise<void> {
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [EVENT_SWEEP_GUARD_KEY], limit: 1 });
  if (guard !== undefined && (await tx.jobPending(guard.jobId))) return;
  const jobId = await tx.schedule(0, { operation: "sweepAuthEvents" });
  if (guard === undefined) await tx.insert("cleanupJobs", { key: EVENT_SWEEP_GUARD_KEY, jobId });
  else await tx.patch("cleanupJobs", guard._id, { jobId });
}

/**
 * One run of the sweep: deletes at most EVENT_SWEEP_BATCH_SIZE rows whose expiresAt is at or before now, found
 * through by_expiresAt, then records its successor in the same operation. After a full batch it schedules the next
 * run at once and reports `more`; otherwise it schedules the next run after 600 s while any event row remains, and
 * clears the guard record when none remain.
 */
export async function sweepAuthEvents(tx: Transaction): Promise<SweepOutcome> {
  const now = tx.now();
  const expired = await tx.query("authEvents", "by_expiresAt", { lte: now, limit: EVENT_SWEEP_BATCH_SIZE });
  for (const row of expired) await tx.delete("authEvents", row._id);
  const full = expired.length === EVENT_SWEEP_BATCH_SIZE;
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [EVENT_SWEEP_GUARD_KEY], limit: 1 });

  let delayMs: number | null = null;
  if (full) delayMs = 0;
  else if ((await tx.query("authEvents", "by_expiresAt", { limit: 1 })).length > 0) delayMs = EVENT_SWEEP_IDLE_DELAY_MS;

  if (delayMs === null) {
    if (guard !== undefined) await tx.delete("cleanupJobs", guard._id);
  } else {
    const jobId = await tx.schedule(delayMs, { operation: "sweepAuthEvents" });
    if (guard === undefined) await tx.insert("cleanupJobs", { key: EVENT_SWEEP_GUARD_KEY, jobId });
    else await tx.patch("cleanupJobs", guard._id, { jobId });
  }
  return { outcome: "swept", deleted: expired.length, more: full };
}
