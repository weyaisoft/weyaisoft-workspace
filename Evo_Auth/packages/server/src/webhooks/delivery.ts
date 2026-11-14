// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077
// The delivery loop of signed webhooks (ARC-0064, REQ-0118), built like the job runner and run beside it, by the
// running server only and under the same lease: the server starts it after the runner has taken the lease and stops
// it before the runner. A command never runs it.
//
// One pass sends the due pending deliveries one at a time, earliest due first (ties by seq). Each delivery is read in
// a transaction of its own, sent outside any transaction, and its result written in another transaction of its own,
// so a slow endpoint never holds the database. A send is a POST of the stored body with Content-Type
// application/json, webhook-id (the row's id, the same on every attempt), webhook-timestamp (the time of sending, in
// seconds) and webhook-signature: "v1," and the base64 HMAC-SHA256 of "{id}.{timestamp}.{body}" under the current
// secret's key, and a second v1 signature, space-separated, under the previous one during a rotation. It waits at
// most 10 seconds, follows no redirect, and counts any 2xx answer as delivered. Anything else, a 3xx included, is a
// failed attempt: the next is due 5 s, 30 s, 2 min, 10 min, 30 min, 1 h, 3 h and 6 h after the failures in turn, then
// every 6 h, and a failure 72 hours or more after the first attempt marks the row failed, which is kept. A delivery
// sent but not recorded, because the process stopped in between, is still pending and is sent again with the same id:
// delivery is at least once, and the id lets a receiver drop the repeat. A row for an endpoint that is no longer
// configured is left as it is.
//
// Waking: the loop sleeps until the earliest due delivery, and is woken when an operation of this process commits new
// deliveries. Deliveries another process wrote (a command-line write or a redelivery) are found by a read every 10
// seconds. Every timer is unref'd.
//
// A log line names the event only; never the endpoint, its URL, the delivery, the body or the error.

import { createHmac } from "node:crypto";
import type { Logger } from "@evo-auth/core";
import type { SqliteAdapter } from "../storage/adapter.js";
import type { Connection } from "../storage/driver.js";
import { WEBHOOK_DELIVERIES_TABLE, quoted } from "../storage/schema.js";
import type { WebhookEndpoint } from "./endpoints.js";

/** How long a send waits for the endpoint's answer. */
export const DELIVERY_TIMEOUT_MS = 10_000;
/** The delay after each failed attempt, in turn; RETRY_STEADY_MS after every later one. */
export const RETRY_DELAYS_MS: readonly number[] = Object.freeze([5_000, 30_000, 120_000, 600_000, 1_800_000, 3_600_000, 10_800_000, 21_600_000]);
export const RETRY_STEADY_MS = 21_600_000;
/** A failure this long or longer after the first attempt marks the delivery failed. */
export const GIVE_UP_AFTER_MS = 72 * 3_600_000;
/** How often the loop looks for deliveries another process wrote. */
export const POLL_INTERVAL_MS = 10_000;

/** The log events the loop writes. */
export const DELIVERY_EVENTS = Object.freeze({
  /** One attempt was not answered with a 2xx; another follows. */
  attemptFailed: "webhook.attempt_failed",
  /** A delivery was given up and marked failed. */
  failed: "webhook.delivery_failed",
  /** A transaction of the loop failed outside any send. */
  loopFailed: "webhook.loop_failed",
});

const MAX_TIMER_MS = 2 ** 31 - 1;

/** The delay before the next attempt of a delivery that has now failed `attempts` times (1 or more). */
export function retryDelayMs(attempts: number): number {
  return RETRY_DELAYS_MS[attempts - 1] ?? RETRY_STEADY_MS;
}

/** The webhook-signature header: one v1 signature per key, space-separated. With no key it refuses: a delivery is never sent unsigned. */
export function signatureHeader(keys: readonly Uint8Array[], id: string, timestamp: number, body: string): string {
  if (keys.length === 0) throw new Error("webhooks: a delivery cannot be signed without a key");
  return keys.map((key) => `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`, "utf8").digest("base64")}`).join(" ");
}

/** What one pass of the loop did, by delivery. */
export interface DeliveryStep {
  readonly delivered: number;
  readonly retried: number;
  readonly failed: number;
  /** When the earliest pending delivery is due, or null when none is left or the pass ended early. */
  readonly next: number | null;
}

export type DeliveryLoopState = "new" | "running" | "stopped";

export interface DeliveryLoop {
  /** Starts sending; the deliveries already due are sent at once. */
  start(): void;
  /** Lets the send in progress end (or abandons it unrecorded), stops the timers and resolves when the loop is idle. */
  stop(): Promise<void>;
  /** Sends every delivery due now, in turn with any pass already running; what the timers call. */
  step(): Promise<DeliveryStep>;
  readonly state: DeliveryLoopState;
}

/** What only the package's own tests change: how long a send waits. */
export interface DeliveryInternals {
  readonly timeoutMs?: number;
}

const TABLE = quoted(WEBHOOK_DELIVERIES_TABLE);

interface DueRow {
  readonly id: string;
  readonly endpointId: string;
  readonly body: string;
  readonly attempts: number;
}

type Picked = { readonly kind: "due"; readonly row: DueRow; readonly now: number } | { readonly kind: "idle"; readonly now: number; readonly next: number | null };

/** Creates the loop that sends the deliveries of `endpoints`; nothing is sent until start(). */
export function createDeliveryLoop(storage: SqliteAdapter, endpoints: readonly WebhookEndpoint[], logger: Logger, internals: DeliveryInternals = {}): DeliveryLoop {
  const timeoutMs = internals.timeoutMs ?? DELIVERY_TIMEOUT_MS;
  const byId = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint]));
  const placeholders = endpoints.map(() => "?").join(", ");
  const ids = [...byId.keys()];
  const DUE = `SELECT "id", "endpointId", "body", "attempts" FROM ${TABLE} WHERE "state" = 'pending' AND "nextAttemptAt" <= ? AND "endpointId" IN (${placeholders}) ORDER BY "nextAttemptAt", "seq" LIMIT 1`;
  const NEXT = `SELECT "nextAttemptAt" FROM ${TABLE} WHERE "state" = 'pending' AND "endpointId" IN (${placeholders}) ORDER BY "nextAttemptAt", "seq" LIMIT 1`;

  let state: DeliveryLoopState = "new";
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let wakeQueued = false;
  let passes: Promise<unknown> = Promise.resolve();
  let stopping: Promise<void> | undefined;
  const stopper = new AbortController();

  const log = (event: string): void => {
    try {
      logger(event);
    } catch {
      // A logger's failure never changes what the loop does.
    }
  };

  const nextDue = (tables: Connection): number | null => {
    const row = tables.get(NEXT, ids);
    return row === undefined ? null : (row["nextAttemptAt"] as number);
  };

  function arm(next: number | null, now: number): void {
    clearTimeout(wakeTimer);
    wakeTimer = undefined;
    if (state !== "running" || next === null) return;
    wakeTimer = setTimeout(wake, Math.min(Math.max(0, next - now), MAX_TIMER_MS));
    wakeTimer.unref();
  }

  /** Queues one pass unless one is already waiting to start; the waiting pass will see the new deliveries. */
  function wake(): void {
    if (state !== "running" || wakeQueued) return;
    wakeQueued = true;
    const run = passes.then(() => {
      wakeQueued = false;
      return pass();
    });
    passes = run.catch(() => log(DELIVERY_EVENTS.loopFailed));
  }

  /** Sends the stored body to the endpoint; true for a 2xx answer, false for any other answer or none. */
  async function send(endpoint: WebhookEndpoint, row: DueRow, seconds: number): Promise<boolean> {
    try {
      const response = await fetch(endpoint.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": row.id,
          "webhook-timestamp": String(seconds),
          "webhook-signature": signatureHeader(endpoint.keys, row.id, seconds, row.body),
        },
        body: row.body,
        redirect: "manual",
        signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), stopper.signal]),
      });
      // The answer's body is not read.
      await response.body?.cancel().catch(() => undefined);
      return response.status >= 200 && response.status < 300;
    } catch {
      return false;
    }
  }

  /** Writes an attempt's result, unless the row changed since it was read. */
  function record(row: DueRow, attemptAt: number, delivered: boolean): Promise<"delivered" | "retried" | "failed" | "changed"> {
    return storage.transactTables((tables, now) => {
      const current = tables.get(`SELECT "attempts", "firstAttemptAt", "state" FROM ${TABLE} WHERE "id" = ?`, [row.id]);
      if (current === undefined || current["state"] !== "pending" || current["attempts"] !== row.attempts) return "changed";
      const first = (current["firstAttemptAt"] as number | null) ?? attemptAt;
      const attempts = row.attempts + 1;
      if (delivered) {
        tables.run(`UPDATE ${TABLE} SET "state" = 'delivered', "attempts" = ?, "firstAttemptAt" = ? WHERE "id" = ?`, [attempts, first, row.id]);
        return "delivered";
      }
      if (now - first >= GIVE_UP_AFTER_MS) {
        tables.run(`UPDATE ${TABLE} SET "state" = 'failed', "attempts" = ?, "firstAttemptAt" = ? WHERE "id" = ?`, [attempts, first, row.id]);
        return "failed";
      }
      tables.run(`UPDATE ${TABLE} SET "attempts" = ?, "firstAttemptAt" = ?, "nextAttemptAt" = ? WHERE "id" = ?`, [attempts, first, now + retryDelayMs(attempts), row.id]);
      return "retried";
    });
  }

  /** Sends deliveries until none is due, then sleeps until the earliest one left. */
  async function pass(): Promise<DeliveryStep> {
    const counts = { delivered: 0, retried: 0, failed: 0 };
    while (state === "running") {
      const picked = await storage.transactTables((tables, now): Picked => {
        const row = tables.get(DUE, [now, ...ids]);
        if (row === undefined) return { kind: "idle", now, next: nextDue(tables) };
        return {
          kind: "due",
          now,
          row: { id: row["id"] as string, endpointId: row["endpointId"] as string, body: row["body"] as string, attempts: row["attempts"] as number },
        };
      });
      if (picked.kind === "idle") {
        arm(picked.next, picked.now);
        return { ...counts, next: picked.next };
      }
      const endpoint = byId.get(picked.row.endpointId) as WebhookEndpoint;
      const delivered = await send(endpoint, picked.row, Math.floor(picked.now / 1000));
      // A send that stop() cut short is left pending, unrecorded, to be sent again.
      if (stopper.signal.aborted) break;
      const result = await record(picked.row, picked.now, delivered);
      if (result === "changed") continue;
      counts[result] += 1;
      if (result === "retried") log(DELIVERY_EVENTS.attemptFailed);
      if (result === "failed") log(DELIVERY_EVENTS.failed);
    }
    return { ...counts, next: null };
  }

  /** Looks for deliveries another process wrote. */
  async function poll(): Promise<void> {
    if (state !== "running") return;
    const found = await storage.transactTables((tables, now) => ({ now, next: nextDue(tables) }));
    if (found.next !== null && found.next <= found.now) wake();
    else arm(found.next, found.now);
  }

  function start(): void {
    if (state !== "new") throw new Error("the webhook delivery loop has already been started");
    // An endpoint read without its secrets (the command line's) can be written to but never sent to.
    const unsigned = endpoints.find((endpoint) => endpoint.keys.length === 0);
    if (unsigned !== undefined) throw new Error(`webhooks: endpoint ${unsigned.id} has no signing key, so the delivery loop cannot send to it`);
    state = "running";
    if (endpoints.length === 0) return;
    unsubscribe = storage.onTablesCommitted(wake);
    pollTimer = setInterval(() => {
      poll().catch(() => log(DELIVERY_EVENTS.loopFailed));
    }, POLL_INTERVAL_MS);
    pollTimer.unref();
    // The deliveries already due, after a restart among them, are sent at once.
    wake();
  }

  function stop(): Promise<void> {
    if (stopping !== undefined) return stopping;
    state = "stopped";
    clearTimeout(wakeTimer);
    clearInterval(pollTimer);
    unsubscribe?.();
    stopper.abort();
    stopping = passes.then(() => undefined);
    return stopping;
  }

  return Object.freeze({
    start,
    stop,
    step(): Promise<DeliveryStep> {
      if (endpoints.length === 0) return Promise.resolve({ delivered: 0, retried: 0, failed: 0, next: null });
      const run = passes.then(pass);
      passes = run.catch(() => log(DELIVERY_EVENTS.loopFailed));
      return run;
    },
    get state() {
      return state;
    },
  });
}
