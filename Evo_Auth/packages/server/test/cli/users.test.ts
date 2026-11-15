// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0094 BRN-0095 BRN-0096 REQ-0116 REQ-0121 REQ-0123 ARC-0061 ARC-0067 IMP-0078 TST-0118
// TST-0118 (users): users ban, unban and delete run core's own operation on the database the options name, with the
// server's operation context, so a ban writes its user.updated delivery row for each endpoint, without needing the
// endpoint's secret, and sends nothing. No command takes the lease, runs a job or starts the delivery loop; each works
// while a server holds the lease and while none runs. An unknown id prints that and exits 1.
// TST-0184 (the command line): users second-factor remove ends every session of the user, records second_factor_removed
// with no actor and, while email.sender is set, queues the administrator's notice for the running server to send.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memorySender } from "@evo-auth/core/testing";
import { openSqliteStorage } from "../../src/storage/adapter.js";
import { context, secondConnection } from "../storage/support.js";
import { GITHUB, signIn, startReceiver } from "../webhooks/support.js";
import { liveProject, newFolder, runWith, start, type LiveProject } from "./support.js";

/** A signed-in user in the project's database, made through a plain adapter that writes no delivery. */
async function seedUser(live: LiveProject): Promise<string> {
  const adapter = openSqliteStorage({ path: live.database });
  try {
    return (await signIn(adapter.operations(context()), GITHUB)).userId;
  } finally {
    await adapter.close();
  }
}

async function userRow(live: LiveProject, id: string): Promise<{ bannedAt: number | null; deletedAt: number | null }> {
  const adapter = openSqliteStorage({ path: live.database });
  try {
    const user = await adapter.operations(context()).getUser(id);
    return { bannedAt: user?.bannedAt ?? null, deletedAt: user?.deletedAt ?? null };
  } finally {
    await adapter.close();
  }
}

function deliveries(live: LiveProject): { endpointId: string; type: string; state: string; attempts: number }[] {
  return secondConnection(live.database)
    .all(`SELECT "endpointId", "type", "state", "attempts" FROM "webhook_deliveries" ORDER BY "seq"`, [])
    .map((row) => ({ endpointId: String(row["endpointId"]), type: String(row["type"]), state: String(row["state"]), attempts: Number(row["attempts"]) }));
}

function count(live: LiveProject, table: string): number {
  return Number(secondConnection(live.database).get(`SELECT count(*) AS "n" FROM "${table}"`, [])?.["n"]);
}

describe("evo-auth-server users", () => {
  it("bans and unbans, writing one user.updated delivery per endpoint, sending none, running no job and taking no lease", async () => {
    const receiver = await startReceiver();
    const live = await liveProject({
      webhooks: [
        { id: "app", url: receiver.url },
        { id: "audit", url: receiver.url },
      ],
    });
    const id = await seedUser(live);

    const banned = await runWith(live.dir, { env: live.env }, "users", "ban", id);
    expect(banned).toEqual({ code: 0, out: `Banned user ${id}. Their sessions have ended and stay refused until users unban.`, err: "" });
    expect((await userRow(live, id)).bannedAt).not.toBeNull();
    expect(deliveries(live)).toEqual([
      { endpointId: "app", type: "user.updated", state: "pending", attempts: 0 },
      { endpointId: "audit", type: "user.updated", state: "pending", attempts: 0 },
    ]);

    const unbanned = await runWith(live.dir, { env: live.env }, "users", "unban", id);
    expect(unbanned).toEqual({ code: 0, out: `Lifted the ban on user ${id}. Sessions from before the ban stay ended.`, err: "" });
    expect((await userRow(live, id)).bannedAt).toBeNull();
    expect(deliveries(live)).toHaveLength(4);

    expect(receiver.received).toEqual([]);
    expect(count(live, "runner_lease")).toBe(0);
  });

  it("starts a deletion: access ends at once, the clean-up job is left for the running server, and a second run says so", async () => {
    const live = await liveProject();
    const id = await seedUser(live);
    const jobsBefore = count(live, "jobs");

    const first = await runWith(live.dir, { env: live.env }, "users", "delete", id);
    expect(first).toEqual({ code: 0, out: `Started deleting user ${id}. Their access has ended, and the running server removes their rows.`, err: "" });
    expect((await userRow(live, id)).deletedAt).not.toBeNull();
    expect(count(live, "jobs")).toBeGreaterThan(jobsBefore);
    expect(count(live, "runner_lease")).toBe(0);

    const second = await runWith(live.dir, { env: live.env }, "users", "delete", id);
    expect(second).toEqual({ code: 0, out: `User ${id} is already deleted.`, err: "" });
  });

  it("refuses an unknown id for each command, printing that and exiting 1", async () => {
    const live = await liveProject();
    for (const action of ["ban", "unban", "delete"]) {
      const result = await runWith(live.dir, { env: live.env }, "users", action, "nobody");
      expect(result, action).toEqual({ code: 1, out: "", err: "No user has the id nobody." });
    }
  });

  it("takes an id that starts with a hyphen, as the random ids sometimes do, and one that starts with two after --", async () => {
    const live = await liveProject();
    expect(await runWith(live.dir, { env: live.env }, "users", "ban", "-abc")).toEqual({ code: 1, out: "", err: "No user has the id -abc." });
    expect(await runWith(live.dir, { env: live.env }, "users", "ban", "--", "--abc")).toEqual({ code: 1, out: "", err: "No user has the id --abc." });
    expect((await runWith(live.dir, { env: live.env }, "users", "ban", "--abc")).code).toBe(2);
  });

  it("works while a server holds the lease, and leaves that lease as it was", async () => {
    const live = await liveProject({ webhooks: [{ id: "app", url: "http://127.0.0.1:9/hook" }] });
    const id = await seedUser(live);
    const running = start(live);
    await running.listening;
    const lease = () => JSON.stringify(secondConnection(live.database).all(`SELECT "holder" FROM "runner_lease"`, []));
    const before = lease();
    expect(JSON.parse(before)).toHaveLength(1);

    const result = await runWith(live.dir, { env: live.env }, "users", "ban", id);
    expect(result.code).toBe(0);
    expect(lease()).toBe(before);
    expect((await userRow(live, id)).bannedAt).not.toBeNull();

    running.stop();
    expect(await running.finished).toBe(0);
  });

  it("needs no webhook secret: an endpoint with none in the environment still gets its user.updated row", async () => {
    const live = await liveProject({ webhooks: [{ id: "app", url: "http://127.0.0.1:9/hook" }], withoutSecret: ["app"] });
    expect(live.env["EVO_AUTH_WEBHOOK_APP_SECRET"]).toBeUndefined();
    const id = await seedUser(live);
    const result = await runWith(live.dir, { env: live.env }, "users", "ban", id);
    expect(result.code).toBe(0);
    expect(result.err).toBe("");
    expect((await userRow(live, id)).bannedAt).not.toBeNull();
    expect(deliveries(live)).toEqual([{ endpointId: "app", type: "user.updated", state: "pending", attempts: 0 }]);
  });

  it("removes a user's second factor: every session ends, no actor is recorded, and the notice is queued for the running server", async () => {
    const live = await liveProject({ config: { email: { sender: memorySender() } }, webhooks: [{ id: "app", url: "http://127.0.0.1:9/hook" }] });
    const address = "ada@example.com";
    const adapter = openSqliteStorage({ path: live.database });
    let id: string;
    let sessions: string[];
    try {
      const storage = adapter.operations(context());
      const first = await signIn(storage, GITHUB);
      const second = await signIn(storage, GITHUB);
      id = first.userId;
      sessions = [first.sessionId, second.sessionId];
      await adapter.transact(context(), async (tx) => {
        const now = tx.now();
        await tx.insert("accounts", { userId: id, provider: "email", providerUserId: address, login: address, linkedAt: now, email: address, emailVerified: true, emailLower: address });
        await tx.insert("secondFactors", {
          userId: id,
          kind: "totp",
          secretSealed: Buffer.alloc(55, 7).toString("base64url"),
          lastUsedStep: 1,
          confirmedAt: now,
          backupCodeHashes: [],
          createdAt: now,
        });
      });
    } finally {
      await adapter.close();
    }
    const jobsBefore = count(live, "jobs");

    const removed = await runWith(live.dir, { env: live.env }, "users", "second-factor", "remove", id);
    expect(removed).toEqual({
      code: 0,
      out: `Removed the second factor of user ${id}. Their sessions have ended. When email.sender is set and they have an email account, the running server emails them that it was turned off.`,
      err: "",
    });
    expect(count(live, "secondFactors")).toBe(0);
    const reader = openSqliteStorage({ path: live.database });
    try {
      const storage = reader.operations(context());
      for (const sessionId of sessions) expect((await storage.checkSession(sessionId)).outcome, sessionId).not.toBe("live");
    } finally {
      await reader.close();
    }
    const events = secondConnection(live.database)
      .all(`SELECT "doc" FROM "authEvents" ORDER BY "seq"`, [])
      .map((row) => JSON.parse(String(row["doc"])) as { type: string; reason?: string; actorUserId?: string });
    const removal = events.find((event) => event.type === "second_factor_removed");
    expect(removal).toBeDefined();
    expect(removal?.actorUserId).toBeUndefined();
    expect(events.find((event) => event.type === "session_revoked")?.reason).toBe("credential_removed");
    const notices = secondConnection(live.database)
      .all(`SELECT "doc" FROM "emailChallenges"`, [])
      .map((row) => JSON.parse(String(row["doc"])) as { purpose: string; emailLower: string; codeHash?: string });
    expect(notices).toEqual([expect.objectContaining({ purpose: "second_factor_removed_by_admin", emailLower: address })]);
    expect(notices[0]?.codeHash).toBeUndefined();
    // The factor is not in the user payload: no webhook delivery is written for its removal.
    expect(deliveries(live)).toEqual([]);
    // The send is left for the running server's job runner: a job row is written, nothing runs, no lease is taken.
    expect(count(live, "jobs")).toBeGreaterThan(jobsBefore);
    expect(count(live, "runner_lease")).toBe(0);

    const again = await runWith(live.dir, { env: live.env }, "users", "second-factor", "remove", id);
    expect(again).toEqual({ code: 1, out: "", err: `User ${id} does not exist or has no second factor.` });
  });

  it("refuses users second-factor without remove or with another word as a usage error", async () => {
    const live = await liveProject();
    expect((await runWith(live.dir, { env: live.env }, "users", "second-factor")).code).toBe(2);
    expect((await runWith(live.dir, { env: live.env }, "users", "second-factor", "wipe", "someone")).code).toBe(2);
    expect((await runWith(live.dir, { env: live.env }, "users", "second-factor", "remove")).code).toBe(2);
  });

  it("refuses a path with no database file, and does not create one", async () => {
    const live = await liveProject({ database: join(newFolder(), "missing.sqlite") });
    const result = await runWith(live.dir, { env: live.env }, "users", "ban", "someone");
    expect(result.code).toBe(1);
    expect(result.err).toBe("users ban refused: there is no database file at missing.sqlite, the path the server options name.");
    expect(existsSync(live.database)).toBe(false);
  });
});
