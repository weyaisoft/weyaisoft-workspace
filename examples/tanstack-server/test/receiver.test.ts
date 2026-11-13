// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0115 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079 TST-0119
// The webhook receiver (TST-0119's receiver part): a delivery is signed here with Node's own crypto, as core's webhook
// tests sign one, over "{id}.{timestamp}." and the body's bytes, keyed with the bytes the base64 after whsec_ decodes
// to. A good delivery is stored, a bad signature is refused and stores nothing, and a repeated webhook id changes
// nothing. Every secret is made in the test; each test has its own table file in a fresh scratch folder.

import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { openUsersTable, type UsersTable } from "../src/lib/users-table.js";
import { createWebhookReceiver } from "../src/lib/webhook-receiver.js";

const NOW = 1_794_000_000_000;

function newSecret(): string {
  return `whsec_${randomBytes(32).toString("base64")}`;
}

function sign(secret: string, id: string, timestamp: string, body: string): string {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`, "utf8").digest("base64")}`;
}

function user(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "users:1",
    displayName: "Ada Lovelace",
    avatarUrl: null,
    createdAt: NOW - 60_000,
    updatedAt: NOW - 1_000,
    publicMetadata: {},
    privateMetadata: {},
    email: "ada@example.com",
    ...overrides,
  };
}

/** A POST as the Evo Auth server sends it, signed with `secret` unless `signature` is given. */
function delivery(secret: string, id: string, payload: object, signature?: string): Request {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(NOW / 1000));
  return new Request("http://localhost:3010/webhooks/evo-auth", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": signature ?? sign(secret, id, timestamp, body),
    },
    body,
  });
}

describe("the webhook receiver", () => {
  let scratch: string;
  let table: UsersTable;
  let secret: string;
  let logged: string[];
  let receive: (request: Request) => Promise<Response>;

  beforeEach(() => {
    scratch = mkdtempSync(join(tmpdir(), "evo-auth-example-users-"));
    table = openUsersTable(join(scratch, "app.sqlite"));
    secret = newSecret();
    logged = [];
    receive = createWebhookReceiver({ secret, table, now: () => NOW, log: (line) => logged.push(line) });
  });

  afterEach(() => {
    table.close();
    rmSync(scratch, { recursive: true, force: true });
  });

  it("stores a delivery signed with the endpoint's secret and answers 204", async () => {
    const response = await receive(delivery(secret, "msg_1", { type: "user.created", timestamp: NOW, data: { user: user() } }));
    expect(response.status).toBe(204);
    expect(table.list()).toEqual([
      { id: "users:1", displayName: "Ada Lovelace", email: "ada@example.com", avatarUrl: null, bannedAt: null, updatedAt: NOW - 1_000 },
    ]);
    expect(table.lastDelivery()).toEqual({ type: "user.created", userId: "users:1", receivedAt: NOW, changed: true });
  });

  it("refuses a delivery whose signature does not match with 400 and stores nothing", async () => {
    const payload = { type: "user.created", timestamp: NOW, data: { user: user() } };
    const forged = delivery(secret, "msg_1", payload, sign(newSecret(), "msg_1", String(Math.floor(NOW / 1000)), JSON.stringify(payload)));
    const response = await receive(forged);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "no_matching_signature" });
    expect(table.list()).toEqual([]);
    expect(table.lastDelivery()).toBeNull();
    expect(logged.join("\n")).not.toContain(secret);
  });

  it("answers a repeated webhook id with 204 and changes nothing", async () => {
    const first = await receive(delivery(secret, "msg_1", { type: "user.updated", timestamp: NOW, data: { user: user() } }));
    expect(first.status).toBe(204);
    const before = { users: table.list(), last: table.lastDelivery() };

    const renamed = user({ displayName: "Ada King", updatedAt: NOW });
    const again = await receive(delivery(secret, "msg_1", { type: "user.updated", timestamp: NOW, data: { user: renamed } }));
    expect(again.status).toBe(204);
    expect({ users: table.list(), last: table.lastDelivery() }).toEqual(before);
  });

  it("answers an organisation event with 204 and changes nothing", async () => {
    const membership = { organizationId: "organizations:1", userId: "users:1", role: "member", createdAt: NOW, updatedAt: NOW };
    const response = await receive(delivery(secret, "msg_1", { type: "organizationMembership.created", timestamp: NOW, data: { membership } }));
    expect(response.status).toBe(204);
    expect(table.list()).toEqual([]);
    expect(table.lastDelivery()).toBeNull();
    expect(logged).toEqual(["[webhook] organizationMembership.created ignored"]);
  });
});
