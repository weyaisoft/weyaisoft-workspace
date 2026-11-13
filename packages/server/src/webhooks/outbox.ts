// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077
// The outbox of signed webhooks (ARC-0064): the writer and the rows. A user change writes one webhook_deliveries row
// per endpoint inside the change's own transaction, through the adapter's writeInOperation, so the change and its
// deliveries commit together or not at all, and a hook that throws discards both. The writer only writes: the
// delivery loop of a running server sends the rows, so a command-line write leaves them for it.
//
// The body is the event exactly as it is sent and signed: { "type", "timestamp", "data" }, the timestamp being the
// operation's time in milliseconds, and data { "user": <the server API's view of the user> }, or { "id" } for
// user.deleted.

import { randomBytes } from "node:crypto";
import { toAuthApiUser, type UserDoc } from "@evo-auth/core/storage";
import type { SqliteAdapter } from "../storage/adapter.js";
import { WEBHOOK_DELIVERIES_TABLE, quoted } from "../storage/schema.js";

/** The three events a webhook carries. */
export type WebhookEventType = "user.created" | "user.updated" | "user.deleted";

/** A delivery's state: pending until delivered or given up as failed. */
export type DeliveryState = "pending" | "delivered" | "failed";

const TABLE = quoted(WEBHOOK_DELIVERIES_TABLE);

const INSERT = `INSERT INTO ${TABLE} ("id", "endpointId", "type", "body", "nextAttemptAt", "attempts", "state") VALUES (?, ?, ?, ?, ?, 0, 'pending')`;

/** The body of an event about `user` at `timestamp`, as it is stored, signed and sent. */
export function eventBody(type: WebhookEventType, user: UserDoc, timestamp: number): string {
  const data = type === "user.deleted" ? { id: user._id } : { user: toAuthApiUser(user) };
  return JSON.stringify({ type, timestamp, data });
}

/** A delivery's id, its webhook-id: 16 random bytes as base64url, so it holds no full stop. */
function deliveryId(): string {
  return `msg_${randomBytes(16).toString("base64url")}`;
}

/**
 * Writes one pending delivery of the event per endpoint, due at once, inside the operation running now. It throws, and
 * the operation is rolled back, when it is called outside an operation of `storage`.
 */
export function writeDeliveries(storage: SqliteAdapter, endpointIds: readonly string[], type: WebhookEventType, user: UserDoc): void {
  if (endpointIds.length === 0) return;
  storage.writeInOperation((tables, now) => {
    const body = eventBody(type, user, now);
    for (const endpointId of endpointIds) tables.run(INSERT, [deliveryId(), endpointId, type, body, now]);
  });
}

/** What redeliverWebhook did. */
export type RedeliverOutcome = { readonly outcome: "redelivered" } | { readonly outcome: "not_found" } | { readonly outcome: "not_failed"; readonly state: DeliveryState };

/**
 * Makes a failed delivery pending again, due at once, with its attempts and its first attempt cleared, so it is sent
 * again with the same id and the same body and gets a full schedule. Only a failed delivery is changed. A running
 * server's delivery loop sends it.
 */
export function redeliverWebhook(storage: SqliteAdapter, id: string): Promise<RedeliverOutcome> {
  return storage.transactTables((tables, now): RedeliverOutcome => {
    if (typeof id !== "string") return { outcome: "not_found" };
    const row = tables.get(`SELECT "state" FROM ${TABLE} WHERE "id" = ?`, [id]);
    if (row === undefined) return { outcome: "not_found" };
    const state = row["state"] as DeliveryState;
    if (state !== "failed") return { outcome: "not_failed", state };
    tables.run(`UPDATE ${TABLE} SET "state" = 'pending', "attempts" = 0, "firstAttemptAt" = NULL, "nextAttemptAt" = ? WHERE "id" = ?`, [now, id]);
    return { outcome: "redelivered" };
  });
}
