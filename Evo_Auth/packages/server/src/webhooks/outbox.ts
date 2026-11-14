// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077
// The outbox of signed webhooks (ARC-0064): the writer and the rows. A user change writes one webhook_deliveries row
// per endpoint inside the change's own transaction, through the adapter's writeInOperation, so the change and its
// deliveries commit together or not at all, and a hook that throws discards both. The writer only writes: the
// delivery loop of a running server sends the rows, so a command-line write leaves them for it.
//
// The body is the event exactly as it is sent and signed: { "type", "timestamp", "data" }, the timestamp being the
// operation's time in milliseconds, and data { "user": <the server API's view of the user> } for the user events, or
// { "id" } for user.deleted; { "organization": <the organisation without privateMetadata> } or, for
// organization.deleted, { "id" }; and { "membership": { organizationId, userId, role, createdAt, updatedAt } } for the
// membership events (ARC-0089). A delivery row is written only for an endpoint whose events list takes the type.

import { randomBytes } from "node:crypto";
import { toAuthApiUser, type OperationContext, type OrganizationDoc, type UserDoc } from "@evo-auth/core/storage";
import type { SqliteAdapter } from "../storage/adapter.js";
import { WEBHOOK_DELIVERIES_TABLE, quoted } from "../storage/schema.js";
import type { WebhookEndpoint } from "./endpoints.js";

export type { WebhookEventType } from "./endpoints.js";

/**
 * A change to write deliveries for: what the webhook slot is given, and the two user events the app's hooks give
 * (user.created and user.deleted, with the user row).
 */
export type OutboxEvent =
  | Parameters<NonNullable<OperationContext["webhookSlot"]>>[0]
  | { readonly type: "user.created" | "user.deleted"; readonly user: UserDoc };

/** A delivery's state: pending until delivered or given up as failed. */
export type DeliveryState = "pending" | "delivered" | "failed";

const TABLE = quoted(WEBHOOK_DELIVERIES_TABLE);

const INSERT = `INSERT INTO ${TABLE} ("id", "endpointId", "type", "body", "nextAttemptAt", "attempts", "state") VALUES (?, ?, ?, ?, ?, 0, 'pending')`;

/** An organisation as a payload carries it: every member of the server API's view except privateMetadata. */
function organizationData(row: OrganizationDoc): object {
  return {
    id: row._id,
    name: row.name,
    slug: row.slug,
    imageUrl: row.imageUrl,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    memberCount: row.memberCount,
    publicMetadata: row.publicMetadata,
  };
}

function eventData(event: OutboxEvent): object {
  switch (event.type) {
    case "user.deleted":
      return { id: event.user._id };
    case "user.created":
    case "user.updated":
      return { user: toAuthApiUser(event.user) };
    case "organization.created":
    case "organization.updated":
      return { organization: organizationData(event.organization) };
    case "organization.deleted":
      return { id: event.organizationId };
    case "organizationMembership.created":
    case "organizationMembership.updated":
    case "organizationMembership.deleted": {
      const { organizationId, userId, role, createdAt, updatedAt } = event.membership;
      return { membership: { organizationId, userId, role, createdAt, updatedAt } };
    }
  }
}

/** The body of an event at `timestamp`, as it is stored, signed and sent. */
export function eventBody(event: OutboxEvent, timestamp: number): string {
  return JSON.stringify({ type: event.type, timestamp, data: eventData(event) });
}

/** A delivery's id, its webhook-id: 16 random bytes as base64url, so it holds no full stop. */
function deliveryId(): string {
  return `msg_${randomBytes(16).toString("base64url")}`;
}

/**
 * Writes one pending delivery of the event per endpoint that takes its type, due at once, inside the operation running
 * now. With no such endpoint it writes nothing. It throws, and the operation is rolled back, when it is called outside
 * an operation of `storage`.
 */
export function writeDeliveries(storage: SqliteAdapter, endpoints: readonly Pick<WebhookEndpoint, "id" | "events">[], event: OutboxEvent): void {
  const taking = endpoints.filter((endpoint) => endpoint.events.includes(event.type));
  if (taking.length === 0) return;
  storage.writeInOperation((tables, now) => {
    const body = eventBody(event, now);
    for (const endpoint of taking) tables.run(INSERT, [deliveryId(), endpoint.id, event.type, body, now]);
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
