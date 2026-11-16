// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0094 BRN-0095 REQ-0024 REQ-0118 ARC-0064 IMP-0077 TST-0115 TST-0116
// TST-0115, the server's half: which changes write deliveries, the body and headers sent, the signature, and the
// start refusals of a bad endpoint or secret. The receiver's half, verifyWebhook's refusals, is core's test.
//
// The outbox tests run no delivery loop, so they also show the writer working without one, as a command-line write
// does.

import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyWebhook } from "@evo-auth/core";
import { createMemoryClock } from "@evo-auth/core/testing";
import { readWebhookEndpoints } from "../../src/webhooks/index.js";
import { freshPath, openAdapter, secondConnection } from "../storage/support.js";
import { GITHUB, GOOGLE, deliveryRows, newSecret, signIn, startReceiver, webhookContext, webhooksOver, type DeliveryRow } from "./support.js";

const userCount = (path: string): number => Number(secondConnection(path).get(`SELECT count(*) AS "n" FROM "users"`, [])?.["n"]);

describe("the outbox", () => {
  it("writes one row per endpoint for each change, user.updated for ban, unban, link and unlink, while onUserUpdated stays silent for ban and unban", async () => {
    const path = freshPath();
    const clock = createMemoryClock();
    const adapter = openAdapter(clock, path);
    const appCalls: string[] = [];
    const webhooks = webhooksOver(
      adapter,
      [
        { id: "app", url: "https://app.example.com/hook", secret: newSecret() },
        { id: "audit", url: "http://localhost:9/hook", secret: newSecret() },
      ],
      {
        onUserCreated: () => void appCalls.push("created"),
        onUserUpdated: () => void appCalls.push("updated"),
        onUserDeleted: () => void appCalls.push("deleted"),
      },
    );
    const storage = adapter.operations(webhookContext(webhooks));

    let seen = 0;
    let called = 0;
    /** The rows and app hook calls the last change added. */
    const added = (): { rows: DeliveryRow[]; calls: string[] } => {
      const rows = deliveryRows(path);
      const result = { rows: rows.slice(seen), calls: appCalls.slice(called) };
      seen = rows.length;
      called = appCalls.length;
      return result;
    };
    const expectUpdated = (calls: string[]) => {
      const { rows, calls: made } = added();
      expect(rows.map((row) => [row.endpointId, row.type, row.state, row.attempts, row.firstAttemptAt])).toEqual([
        ["app", "user.updated", "pending", 0, null],
        ["audit", "user.updated", "pending", 0, null],
      ]);
      expect(rows[0]?.body).toBe(rows[1]?.body);
      expect(rows[0]?.id).not.toBe(rows[1]?.id);
      expect(made).toEqual(calls);
      return JSON.parse(rows[0]?.body as string) as { data: { user: Record<string, unknown> } };
    };

    const { userId, sessionId } = await signIn(storage);
    const created = added();
    expect(created.rows.map((row) => [row.endpointId, row.type])).toEqual([
      ["app", "user.created"],
      ["audit", "user.created"],
    ]);
    expect(created.calls).toEqual(["created"]);

    await signIn(storage, { ...GITHUB, displayName: "Ada Lovelace" });
    expect(expectUpdated(["updated"]).data.user["displayName"]).toBe("Ada Lovelace");

    expect(await storage.banUser(userId)).toEqual({ outcome: "banned" });
    expect(typeof expectUpdated([]).data.user["bannedAt"]).toBe("number");

    expect(await storage.unbanUser(userId)).toEqual({ outcome: "unbanned" });
    expect(expectUpdated([]).data.user["bannedAt"]).toBeUndefined();

    // A session from the same moment as the ban would count as from before it.
    clock.advance(1_000);
    const { sessionId: fresh } = await signIn(storage);
    added();
    expect(await storage.reverify(fresh, { provider: GITHUB.provider, providerUserId: GITHUB.providerUserId })).toMatchObject({ outcome: "reverified" });
    expect(added().rows).toEqual([]);
    expect(await storage.linkAccount(fresh, GOOGLE, 600)).toEqual({ outcome: "linked" });
    expectUpdated([]);

    expect(await storage.unlinkAccount(userId, { provider: GOOGLE.provider, providerUserId: GOOGLE.providerUserId }, fresh)).toEqual({ outcome: "unlinked" });
    expectUpdated([]);

    expect(await storage.setPrivateMetadata(userId, { plan: "pro" })).toEqual({ outcome: "updated" });
    expect(expectUpdated(["updated"]).data.user["privateMetadata"]).toEqual({ plan: "pro" });

    expect(await storage.deleteUserStart(userId)).toEqual({ outcome: "started" });
    const deleted = added();
    expect(deleted.rows.map((row) => [row.endpointId, row.type])).toEqual([
      ["app", "user.deleted"],
      ["audit", "user.deleted"],
    ]);
    expect(JSON.parse(deleted.rows[0]?.body as string)).toEqual({ type: "user.deleted", timestamp: expect.any(Number), data: { id: userId } });
    expect(deleted.calls).toEqual(["deleted"]);
    expect(sessionId).not.toBe(fresh);
  });

  it("writes nothing when an app hook throws, and the change is discarded with its deliveries", async () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const webhooks = webhooksOver(adapter, [{ id: "app", url: "https://app.example.com/hook", secret: newSecret() }], {
      onUserCreated: () => {
        throw new Error("the app refused the user");
      },
    });
    const storage = adapter.operations(webhookContext(webhooks));
    await expect(signIn(storage)).rejects.toThrow("the app refused the user");
    expect(userCount(path)).toBe(0);
    expect(deliveryRows(path)).toEqual([]);
  });

  it("writes user.updated for a display name change and nothing for setting or changing a password (TST-0166)", async () => {
    const path = freshPath();
    const adapter = openAdapter(createMemoryClock(), path);
    const appCalls: string[] = [];
    const webhooks = webhooksOver(adapter, [{ id: "app", url: "https://app.example.com/hook", secret: newSecret() }], {
      onUserUpdated: () => void appCalls.push("updated"),
    });
    const storage = adapter.operations(webhookContext(webhooks));
    const address = "ada@example.test";
    const { userId, sessionId } = await signIn(storage, {
      provider: "email",
      providerUserId: address,
      login: address,
      displayName: address,
      avatarUrl: null,
      email: address,
      emailVerified: true,
    });
    const before = deliveryRows(path).length;

    // A made-up value in core's stored format; no password is hashed here.
    const hash = (seed: string) => `$evo-pbkdf2-sha256$i=600000$p=1$${seed.repeat(22)}$${seed.repeat(43)}`;
    const reverified = async () => expect(await storage.reverify(sessionId, { provider: "email", providerUserId: address })).toEqual({ outcome: "reverified" });
    await reverified();
    expect(await storage.changePassword(sessionId, hash("A"), 600)).toEqual({ outcome: "set" });
    await reverified();
    expect(await storage.changePassword(sessionId, hash("B"), 600)).toEqual({ outcome: "changed" });
    expect(deliveryRows(path)).toHaveLength(before);
    expect(appCalls).toEqual([]);

    expect(await storage.setDisplayName(userId, "Ada Lovelace")).toEqual({ outcome: "updated" });
    const rows = deliveryRows(path).slice(before);
    expect(rows.map((row) => [row.endpointId, row.type])).toEqual([["app", "user.updated"]]);
    expect((JSON.parse(rows[0]?.body as string) as { data: { user: Record<string, unknown> } }).data.user["displayName"]).toBe("Ada Lovelace");
    expect(appCalls).toEqual(["updated"]);

    // A username set queues user.updated too (review 18 section 6, TST-0212).
    const named = deliveryRows(path).length;
    expect(await storage.changeUsername({ sessionId, maxAgeSeconds: 600 }, "ada")).toEqual({ outcome: "set", username: "ada" });
    expect(deliveryRows(path).slice(named).map((row) => [row.endpointId, row.type])).toEqual([["app", "user.updated"]]);
    // The payload carries the name, and the earlier body carried null (TST-0221).
    const userOf = (row: { body: string } | undefined) => (JSON.parse(row?.body as string) as { data: { user: Record<string, unknown> } }).data.user;
    expect([userOf(rows[0]).username, userOf(deliveryRows(path).at(-1)).username]).toEqual([null, "ada"]);
    expect(appCalls).toEqual(["updated", "updated"]);
  });
});

describe("what is sent", () => {
  it("sends the stored body with ARC-0064's headers, signed with the current and the previous secret during a rotation", async () => {
    const receiver = await startReceiver();
    const clock = createMemoryClock();
    const path = freshPath();
    const adapter = openAdapter(clock, path);
    const current = newSecret();
    const previous = newSecret();
    const webhooks = webhooksOver(adapter, [{ id: "app", url: receiver.url, secret: current, previous }]);
    const storage = adapter.operations(webhookContext(webhooks));

    const { userId } = await signIn(storage);
    const [row] = deliveryRows(path);
    webhooks.loop.start();
    await receiver.waitFor(1);
    const [request] = receiver.received;
    if (request === undefined || row === undefined) throw new Error("test: nothing was sent");

    expect(request.path).toBe("/hook");
    expect(request.body).toBe(row.body);
    expect(JSON.parse(request.body)).toEqual({
      type: "user.created",
      timestamp: clock.now(),
      data: {
        user: {
          id: userId,
          displayName: "Ada",
          avatarUrl: null,
          createdAt: clock.now(),
          updatedAt: clock.now(),
          publicMetadata: {},
          privateMetadata: {},
          email: "ada@example.com",
          username: null,
        },
      },
    });
    expect(request.headers["content-type"]).toBe("application/json");
    expect(request.headers["webhook-id"]).toBe(row.id);
    const timestamp = request.headers["webhook-timestamp"] as string;
    expect(timestamp).toBe(String(Math.floor(clock.now() / 1000)));

    // The Standard Webhooks signature, computed here from the secrets' text: the key is the base64 after whsec_.
    const expected = (secret: string) =>
      `v1,${createHmac("sha256", Buffer.from(secret.slice("whsec_".length), "base64")).update(`${row.id}.${timestamp}.${request.body}`).digest("base64")}`;
    expect(request.headers["webhook-signature"]).toBe(`${expected(current)} ${expected(previous)}`);
    for (const secret of [current, previous]) {
      expect(await verifyWebhook({ secrets: [secret], headers: request.headers, body: request.body, now: clock.now() })).toMatchObject({ type: "user.created" });
    }
  });
});

describe("the start refusals", () => {
  const secret = newSecret();
  const env = { EVO_AUTH_WEBHOOK_APP_SECRET: secret };
  const refusal = (webhooks: unknown, given: Record<string, string> = env): string => {
    try {
      readWebhookEndpoints(webhooks, given);
    } catch (error) {
      return (error as Error).message;
    }
    throw new Error("test: the endpoints were accepted");
  };

  it("refuses an id outside the pattern, naming its place in the list and not the id", () => {
    const message = refusal([{ id: "App-Hook", url: "https://app.example.com/hook" }]);
    expect(message).toContain("webhooks[0]");
    expect(message).not.toContain("App-Hook");
  });

  it("refuses an id listed twice, naming it", () => {
    expect(
      refusal([
        { id: "app", url: "https://a.example.com/hook" },
        { id: "app", url: "https://b.example.com/hook" },
      ]),
    ).toContain("webhook endpoint app");
  });

  it("refuses http to a host that is not loopback, naming the endpoint and not the URL", () => {
    for (const url of ["http://app.example.com/hook?token=abc", "http://10.0.0.5/hook", "ftp://localhost/hook", "not a url"]) {
      const message = refusal([{ id: "app", url }]);
      expect(message).toContain("webhook endpoint app");
      expect(message).not.toContain(url);
    }
    for (const url of ["https://app.example.com/hook", "http://localhost:3000/hook", "http://127.0.0.1/hook", "http://[::1]:8080/hook"]) {
      expect(readWebhookEndpoints([{ id: "app", url }], env).map((endpoint) => endpoint.url)).toEqual([url]);
    }
  });

  it("refuses a missing or malformed secret, naming the variable and never its value", () => {
    const endpoints = [{ id: "app", url: "https://app.example.com/hook" }];
    expect(refusal(endpoints, {})).toContain("EVO_AUTH_WEBHOOK_APP_SECRET is not set");
    const short = `whsec_${Buffer.alloc(16, 7).toString("base64")}`;
    for (const bad of [short, secret.slice("whsec_".length), `${secret}!`]) {
      const message = refusal(endpoints, { EVO_AUTH_WEBHOOK_APP_SECRET: bad });
      expect(message).toContain("EVO_AUTH_WEBHOOK_APP_SECRET is not whsec_");
      expect(message).not.toContain(bad);
    }
    const previous = refusal(endpoints, { ...env, EVO_AUTH_WEBHOOK_APP_SECRET_PREVIOUS: short });
    expect(previous).toContain("EVO_AUTH_WEBHOOK_APP_SECRET_PREVIOUS");
    expect(previous).not.toContain(short);
  });

  it("keeps the keys out of an endpoint's enumerable members", () => {
    const [endpoint] = readWebhookEndpoints([{ id: "app", url: "https://app.example.com/hook" }], env);
    expect(JSON.stringify(endpoint)).toBe('{"id":"app","url":"https://app.example.com/hook","events":["user.created","user.updated","user.deleted"]}');
    expect(endpoint?.keys).toHaveLength(1);
  });

  it("gives an endpoint without an events list the three user events, and one with a list exactly its list", () => {
    const url = "https://app.example.com/hook";
    const [plain, listed] = readWebhookEndpoints([{ id: "app", url }, { id: "orgs", url, events: ["organization.created", "organizationMembership.deleted"] }], {
      ...env,
      EVO_AUTH_WEBHOOK_ORGS_SECRET: secret,
    });
    expect(plain?.events).toEqual(["user.created", "user.updated", "user.deleted"]);
    expect(listed?.events).toEqual(["organization.created", "organizationMembership.deleted"]);
  });

  it("refuses a bad events list, naming the endpoint and the entry and never the name given", () => {
    const url = "https://app.example.com/hook";
    const cases: [unknown, string][] = [
      [["user.created", "invitation.created"], "webhook endpoint app: events[1] is not a known event type"],
      [["user.created", "user.created"], "webhook endpoint app: events[1] is listed more than once"],
      ["user.created", "webhook endpoint app: events must be a list of one or more event type names"],
      [[], "webhook endpoint app: events must be a list of one or more event type names"],
      [[1], "webhook endpoint app: events[0] is not a known event type"],
    ];
    for (const [events, expected] of cases) {
      const message = refusal([{ id: "app", url, events }]);
      expect(message).toBe(expected);
    }
  });
});
