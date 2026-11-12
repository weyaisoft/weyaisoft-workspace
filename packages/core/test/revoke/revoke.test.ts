// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0034 REQ-0076 TST-0046
// TST-0046, the revocation half: revokeSession sets a live session's flag in one write and writes nothing for one that
// is not live, and revokeAllSessions ends every session of a user with one user-row write whatever the number of
// sessions, reading no session row. Both are checked by counting the transaction calls each operation makes.

import { describe, expect, it } from "vitest";
import { sessionIsLive } from "../../src/storage/flows/match.js";
import { REVOKE_REASONS, flows } from "../../src/storage/index.js";
import { createWorld, refreshBrowser, signIn } from "../session/support.js";
import { addSessions, addUser, counted, countedFailure, createFixture, liveSessions, on, snapshot, userRow, writesTo } from "./support.js";

describe("revokeSession", () => {
  it("revokes a live session with its reason and records one session_revoked event with the ids and reason", async () => {
    const world = await createWorld();
    const browser = await signIn(world);
    const other = await signIn(world, { userId: browser.userId });
    const before = world.adapter.dump("authEvents").length;

    const { result } = await counted(world.adapter, (tx) => flows.revokeSession(tx, browser.sessionId, "admin"));
    expect(result).toEqual({ outcome: "revoked" });

    const row = world.adapter.dump("sessions").find((session) => session.sessionId === browser.sessionId);
    expect(row?.revokedAt).toBe(world.adapter.clock.now());
    expect(row?.revokeReason).toBe("admin");
    const added = world.adapter.dump("authEvents").slice(before);
    expect(added).toHaveLength(1);
    const { at, expiresAt, _id, _creationTime, ...event } = added[0] as (typeof added)[number];
    expect(event).toEqual({ type: "session_revoked", userId: browser.userId, sessionId: browser.sessionId, reason: "admin" });
    expect([typeof at, typeof expiresAt, typeof _id, typeof _creationTime]).toEqual(["number", "number", "string", "number"]);

    // The other session of the same user is untouched and still live.
    const otherRow = world.adapter.dump("sessions").find((session) => session.sessionId === other.sessionId);
    expect(otherRow?.revokedAt).toBeUndefined();
  });

  it("is refused by sessionIsLive in the same instant, and exchangeRefresh with its current token answers session_ended", async () => {
    const world = await createWorld();
    const browser = await signIn(world);
    expect((await world.adapter.checkSession(browser.sessionId)).outcome).toBe("live");

    await world.adapter.revokeSession(browser.sessionId, "admin");

    const user = userRow(world.adapter, browser.userId);
    const row = world.adapter.dump("sessions").find((session) => session.sessionId === browser.sessionId);
    if (row === undefined) throw new Error("test: the session row is gone");
    expect(sessionIsLive(user, row, world.adapter.clock.now())).toBe(false);
    expect(await world.adapter.checkSession(browser.sessionId)).toMatchObject({ outcome: "not_live" });
    const exchanged = await refreshBrowser(world, browser);
    expect(exchanged.outcome).toBe("session_ended");
  });

  it("answers already_ended to a second call, writes nothing and keeps the first reason", async () => {
    const world = await createWorld();
    const browser = await signIn(world);
    await world.adapter.revokeSession(browser.sessionId, "self");
    const firstAt = world.adapter.dump("sessions").find((session) => session.sessionId === browser.sessionId)?.revokedAt;
    world.adapter.clock.advance(5 * 1000);
    const before = snapshot(world.adapter);

    const { result, calls } = await counted(world.adapter, (tx) => flows.revokeSession(tx, browser.sessionId, "admin"));

    expect(result).toEqual({ outcome: "already_ended", userId: browser.userId });
    expect(snapshot(world.adapter)).toBe(before);
    expect(calls.filter((call) => call.kind !== "get" && call.kind !== "query")).toEqual([]);
    const row = world.adapter.dump("sessions").find((session) => session.sessionId === browser.sessionId);
    expect(row?.revokeReason).toBe("self");
    expect(row?.revokedAt).toBe(firstAt);
  });

  it("answers not_found for an unknown session id and writes nothing", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    await addSessions(adapter, userId, 2);
    const before = snapshot(adapter);
    expect(await adapter.revokeSession("no-such-session", "admin")).toEqual({ outcome: "not_found" });
    expect(snapshot(adapter)).toBe(before);
  });

  // A session that is not live by sessionIsLive's rule: nothing changes for anyone holding it, so nothing is written.
  for (const reason of REVOKE_REASONS) {
    it(`answers already_ended for an expired session with reason ${reason}: no flag, no purgeAt change, no event`, async () => {
      const adapter = createFixture();
      const userId = await addUser(adapter);
      const [sessionId] = await addSessions(adapter, userId, 1);
      adapter.clock.set(adapter.dump("sessions")[0]!.expiresAt);
      const before = snapshot(adapter);
      const { result, calls } = await counted(adapter, (tx) => flows.revokeSession(tx, sessionId!, reason));
      expect(result).toEqual({ outcome: "already_ended", userId });
      expect(snapshot(adapter)).toBe(before);
      expect(calls.filter((call) => call.kind !== "get" && call.kind !== "query")).toEqual([]);
    });
  }

  it("answers already_ended, writing nothing, for a session whose user is banned, deleted, missing or revoked-all", async () => {
    const adapter = createFixture();
    const banned = await addUser(adapter, { bannedAt: 1 });
    const deleted = await addUser(adapter, { deletedAt: 1 });
    const missing = await addUser(adapter);
    const all = await addUser(adapter);
    const [bannedSession] = await addSessions(adapter, banned, 1);
    const [deletedSession] = await addSessions(adapter, deleted, 1);
    const [missingSession] = await addSessions(adapter, missing, 1);
    const [allSession] = await addSessions(adapter, all, 1);
    await adapter.transact((tx) => tx.delete("users", missing));
    // revokedAllAt equal to the session's createdAt ends it, as sessionIsLive reads it.
    const createdAt = adapter.dump("sessions").find((session) => session.sessionId === allSession)!.createdAt;
    await adapter.transact((tx) => tx.patch("users", all, { revokedAllAt: createdAt }));
    const before = snapshot(adapter);
    expect(await adapter.revokeSession(bannedSession!, "ban")).toEqual({ outcome: "already_ended", userId: banned });
    expect(await adapter.revokeSession(deletedSession!, "delete")).toEqual({ outcome: "already_ended", userId: deleted });
    expect(await adapter.revokeSession(missingSession!, "admin")).toEqual({ outcome: "already_ended", userId: missing });
    expect(await adapter.revokeSession(allSession!, "self")).toEqual({ outcome: "already_ended", userId: all });
    expect(snapshot(adapter)).toBe(before);
  });

  it("still revokes a session one millisecond before its expiresAt", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const [sessionId] = await addSessions(adapter, userId, 1);
    adapter.clock.set(adapter.dump("sessions")[0]!.expiresAt - 1);
    expect(await adapter.revokeSession(sessionId!, "admin")).toEqual({ outcome: "revoked" });
    expect(adapter.dump("sessions")[0]?.revokedAt).toBe(adapter.clock.now());
  });

  it("accepts every reason in REVOKE_REASONS", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const ids = await addSessions(adapter, userId, REVOKE_REASONS.length);
    for (const [i, reason] of REVOKE_REASONS.entries()) {
      expect(await adapter.revokeSession(ids[i]!, reason)).toEqual({ outcome: "revoked" });
    }
    expect(adapter.dump("sessions").map((session) => session.revokeReason)).toEqual([...REVOKE_REASONS]);
  });

  it("refuses any other reason, and a bad session id, with a TypeError before any read", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const [sessionId] = await addSessions(adapter, userId, 1);
    const before = snapshot(adapter);
    const badReasons: unknown[] = ["", "Admin", "logout", "sign-out", undefined, null, 1, {}, ["admin"]];
    for (const reason of badReasons) {
      const { error, calls } = await countedFailure(adapter, (tx) => flows.revokeSession(tx, sessionId!, reason as "admin"));
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain("reason");
      if (typeof reason === "string" && reason.length > 0) expect((error as Error).message).not.toContain(reason);
      expect(calls).toEqual([]);
    }
    for (const bad of ["", undefined, null, 42]) {
      const { error, calls } = await countedFailure(adapter, (tx) => flows.revokeSession(tx, bad as string, "admin"));
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain("sessionId");
      expect(calls).toEqual([]);
    }
    expect(snapshot(adapter)).toBe(before);
  });

  it("writes exactly one session row, reads no other session and reads only the session's user", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const [sessionId] = await addSessions(adapter, userId, 5);
    const { calls } = await counted(adapter, (tx) => flows.revokeSession(tx, sessionId!, "admin"));
    expect(on(calls, "sessions")).toEqual([
      { kind: "query", table: "sessions", index: "by_sessionId", limit: 1, rows: 1 },
      { kind: "patch", table: "sessions" },
    ]);
    expect(on(calls, "users")).toEqual([{ kind: "get", table: "users", rows: 1 }]);
    expect(on(calls, "accounts")).toEqual([]);
    expect(writesTo(calls, "authEvents")).toEqual([{ kind: "insert", table: "authEvents" }]);
    expect(calls.filter((call) => call.kind === "schedule" && call.job.operation === "cleanupBatch")).toEqual([]);
    expect(adapter.dump("sessions").filter((session) => session.revokedAt !== undefined).map((session) => session.sessionId)).toEqual([sessionId]);
  });
});

describe("revokeAllSessions", () => {
  it.each([3, 2500])("writes one user row and reads or writes no session row for a user with %i sessions", async (count) => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const otherUser = await addUser(adapter);
    await addSessions(adapter, userId, count);
    await addSessions(adapter, otherUser, 2);
    adapter.clock.advance(1000);
    const eventsBefore = adapter.dump("authEvents").length;

    const { result, calls } = await counted(adapter, (tx) => flows.revokeAllSessions(tx, userId));

    expect(result).toEqual({ outcome: "revoked" });
    expect(writesTo(calls, "users")).toEqual([{ kind: "patch", table: "users" }]);
    expect(on(calls, "sessions")).toEqual([]);
    expect(on(calls, "accounts")).toEqual([]);
    expect(userRow(adapter, userId).revokedAllAt).toBe(adapter.clock.now());
    expect(userRow(adapter, userId).updatedAt).toBe(adapter.clock.now());

    // Every session of the user is refused at once; no session row was changed; the other user is untouched.
    expect(liveSessions(adapter, userId)).toEqual([]);
    expect(adapter.dump("sessions").filter((session) => session.revokedAt !== undefined)).toEqual([]);
    const ids = adapter.dump("sessions").filter((session) => session.userId === userId).map((session) => session.sessionId);
    expect(await adapter.checkSession(ids[0]!)).toMatchObject({ outcome: "not_live" });
    expect(await adapter.checkSession(ids[ids.length - 1]!)).toMatchObject({ outcome: "not_live" });
    expect(liveSessions(adapter, otherUser)).toHaveLength(2);

    const added = adapter.dump("authEvents").slice(eventsBefore);
    expect(added.map(({ type, userId: id, sessionId, reason }) => ({ type, userId: id, sessionId, reason }))).toEqual([
      { type: "session_revoked", userId, sessionId: undefined, reason: "revoke_all" },
    ]);
  });

  it("leaves a session created one millisecond later live", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const [old] = await addSessions(adapter, userId, 1);
    await adapter.revokeAllSessions(userId);
    adapter.clock.advance(1);
    const [fresh] = await addSessions(adapter, userId, 1);
    expect(await adapter.checkSession(old!)).toMatchObject({ outcome: "not_live" });
    expect((await adapter.checkSession(fresh!)).outcome).toBe("live");
  });

  it("moves the flag forward and records again when called a second time", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    await adapter.revokeAllSessions(userId);
    const first = userRow(adapter, userId).revokedAllAt;
    adapter.clock.advance(10_000);
    expect(await adapter.revokeAllSessions(userId)).toEqual({ outcome: "revoked" });
    expect(userRow(adapter, userId).revokedAllAt).toBe((first as number) + 10_000);
    expect(adapter.dump("authEvents").filter((event) => event.reason === "revoke_all")).toHaveLength(2);
  });

  it("answers not_found for a deleted user and writes nothing", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter, { deletedAt: 1 });
    const before = snapshot(adapter);
    expect(await adapter.revokeAllSessions(userId)).toEqual({ outcome: "not_found" });
    expect(snapshot(adapter)).toBe(before);
  });

  it("answers not_found for an unknown user and writes nothing", async () => {
    const adapter = createFixture();
    await addUser(adapter);
    const before = snapshot(adapter);
    expect(await adapter.revokeAllSessions("users:999")).toEqual({ outcome: "not_found" });
    expect(snapshot(adapter)).toBe(before);
  });

  it("refuses a bad user id with a TypeError before any read", async () => {
    const adapter = createFixture();
    for (const bad of ["", undefined, null, 7]) {
      const { error, calls } = await countedFailure(adapter, (tx) => flows.revokeAllSessions(tx, bad as string));
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toContain("userId");
      expect(calls).toEqual([]);
    }
  });
});
