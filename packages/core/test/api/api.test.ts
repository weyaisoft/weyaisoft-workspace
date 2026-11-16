// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0022 REQ-0024 REQ-0068 TST-0016
// TST-0016: the server API reads, lists, bans, unbans, revokes, edits metadata and deletes users on the in-memory
// adapter; the hooks run inside the operation and a throwing hook discards its writes; getSelf answers a live session
// and refuses one that is not; privateMetadata leaves only through the server API. A storage double shows each method
// reaches the operation it names. The cases for onUserCreated and onSignIn need the sign-in operation and run as soon
// as it is built.

import { describe, expect, it } from "vitest";
import { createAuthApi, LIST_USERS_PAGE_LIMIT, type AuthApiStorage } from "../../src/api/index.js";
import { newNonce, newSessionId, nonceHash } from "../../src/crypto/index.js";
import { accountSubject } from "../../src/ratelimit/index.js";
import type { UserDoc } from "../../src/storage/index.js";
import { createMemoryAdapter, memorySender } from "../../src/testing/index.js";
import { createTestConfig } from "../../test-support/index.js";
import { addAccount, addSessions, addUser, createFixture, liveSessions, snapshot, userRow } from "../revoke/support.js";
import { createWorld, refreshBrowser, signIn } from "../session/support.js";
import { DOUBLE_USER, eventsSince, storageDouble } from "./support.js";

const SECOND = 1000;

type Meta = { plan: string; seats: number };
type Hidden = { stripeId: string };

describe("createAuthApi", () => {
  it("refuses a storage that is not an adapter or lacks an operation, naming the operation", () => {
    expect(() => createAuthApi(null as unknown as AuthApiStorage)).toThrow(new TypeError("createAuthApi: storage must be a storage adapter"));
    const { storage } = storageDouble();
    const { deleteUserStart: _dropped, ...partial } = storage;
    expect(() => createAuthApi(partial as unknown as AuthApiStorage)).toThrow(new TypeError("createAuthApi: storage has no deleteUserStart operation"));
  });

  it("reaches the operation each method names, with its arguments; revokeSession passes reason admin", async () => {
    const { storage, calls } = storageDouble();
    const api = createAuthApi<Meta, Hidden>(storage);
    expect(Object.isFrozen(api)).toBe(true);

    expect(await api.banUser("u1")).toEqual({ outcome: "banned" });
    expect(await api.unbanUser("u1")).toEqual({ outcome: "unbanned" });
    expect(await api.revokeSession("s1")).toEqual({ outcome: "revoked" });
    expect(await api.revokeAllSessions("u1")).toEqual({ outcome: "revoked" });
    expect(await api.setPublicMetadata("u1", { plan: "pro", seats: 2 })).toEqual({ outcome: "updated" });
    expect(await api.setPrivateMetadata("u1", { stripeId: "cus_1" })).toEqual({ outcome: "updated" });
    expect(await api.deleteUser("u1")).toEqual({ outcome: "started" });
    expect(await api.removeSecondFactor("u1")).toEqual({ outcome: "removed" });
    await api.getUser("u1");
    await api.listUsers({ cursor: "c", limit: 5 });

    expect(calls).toEqual([
      { operation: "banUser", args: ["u1"] },
      { operation: "unbanUser", args: ["u1"] },
      { operation: "revokeSession", args: ["s1", "admin"] },
      { operation: "revokeAllSessions", args: ["u1"] },
      { operation: "setPublicMetadata", args: ["u1", { plan: "pro", seats: 2 }] },
      { operation: "setPrivateMetadata", args: ["u1", { stripeId: "cus_1" }] },
      { operation: "deleteUserStart", args: ["u1"] },
      // No actor, as the command line removes; no notice without the config to say a sender is set.
      { operation: "removeSecondFactor", args: [{ userId: "u1", actorUserId: null }, false] },
      { operation: "getUser", args: ["u1"] },
      { operation: "listUsers", args: ["c", 5] },
    ]);
  });

  it("asks removeSecondFactor for its notice only when the config given says email.sender is set", async () => {
    const withSender = await createTestConfig({ config: { email: { sender: memorySender() } } });
    const withoutSender = await createTestConfig();
    for (const [config, notify] of [
      [withSender.config, true],
      [withoutSender.config, false],
    ] as const) {
      const { storage, calls } = storageDouble();
      expect(await createAuthApi(storage, config).removeSecondFactor("u1")).toEqual({ outcome: "removed" });
      expect(calls).toEqual([{ operation: "removeSecondFactor", args: [{ userId: "u1", actorUserId: null }, notify] }]);
    }
  });

  it("returns a user with id and both metadata objects, and passes the page cursor through", async () => {
    const { storage, calls } = storageDouble();
    const api = createAuthApi(storage);
    const expected = {
      id: DOUBLE_USER._id,
      displayName: DOUBLE_USER.displayName,
      avatarUrl: null,
      createdAt: DOUBLE_USER.createdAt,
      updatedAt: DOUBLE_USER.updatedAt,
      publicMetadata: { plan: "pro" },
      privateMetadata: { tier: "internal" },
      // The row has no email, so the server API answers null (ARC-0044).
      email: null,
      username: null,
    };
    expect(await api.getUser("u1")).toEqual(expected);
    expect(await api.listUsers()).toEqual({ users: [expected], nextCursor: "next" });
    expect(await api.listUsers({})).toEqual({ users: [expected], nextCursor: "next" });
    expect(calls.slice(1).map((call) => call.args)).toEqual([[null, LIST_USERS_PAGE_LIMIT], [null, LIST_USERS_PAGE_LIMIT]]);
  });

  it("passes null through from getUser", async () => {
    const { storage } = storageDouble();
    const api = createAuthApi({ ...storage, getUser: async () => null });
    expect(await api.getUser("u1")).toBeNull();
  });

  it.each([null, 5, "c", [], { cursor: null, extra: 1 }])("refuses listUsers options %j before calling storage", async (options) => {
    const { storage, calls } = storageDouble();
    const api = createAuthApi(storage);
    await expect(api.listUsers(options as never)).rejects.toBeInstanceOf(TypeError);
    expect(calls).toEqual([]);
  });
});

describe("TST-0016: the server API on the in-memory adapter", () => {
  it("getUser returns the user with both metadata objects, or null", async () => {
    const adapter = createFixture();
    const api = createAuthApi<Meta, Hidden>(adapter);
    const userId = await addUser(adapter);
    await api.setPublicMetadata(userId, { plan: "team", seats: 3 });
    await api.setPrivateMetadata(userId, { stripeId: "cus_42" });
    const user = await api.getUser(userId);
    expect(user?.id).toBe(userId);
    expect(user?.publicMetadata).toEqual({ plan: "team", seats: 3 });
    expect(user?.privateMetadata).toEqual({ stripeId: "cus_42" });
    expect(await api.getUser("users:none")).toBeNull();
  });

  it("listUsers pages 150 users at most 100 per page with a cursor, returning every user once", async () => {
    const adapter = createFixture();
    const api = createAuthApi(adapter);
    const created: string[] = [];
    for (let i = 0; i < 150; i += 1) {
      created.push(await addUser(adapter, { displayName: `User ${i}` }));
      if (i % 40 === 0) adapter.clock.advance(SECOND);
    }
    const first = await api.listUsers();
    expect(first.users).toHaveLength(100);
    expect(first.nextCursor).not.toBeNull();
    const second = await api.listUsers({ cursor: first.nextCursor });
    expect(second.users).toHaveLength(50);
    expect(second.nextCursor).toBeNull();
    expect([...first.users, ...second.users].map((user) => user.id)).toEqual(created);
    await expect(api.listUsers({ limit: 101 })).rejects.toBeInstanceOf(TypeError);
    await expect(api.listUsers({ cursor: "made-up" })).rejects.toBeInstanceOf(TypeError);
  });

  it("banUser ends every session, refuses the refresh and records user_banned and session_revoked with reason ban", async () => {
    const world = await createWorld();
    const api = createAuthApi(world.adapter);
    const browser = await signIn(world);
    await addSessions(world.adapter, browser.userId, 2);
    world.adapter.clock.advance(SECOND);
    const from = world.adapter.dump("authEvents").length;

    expect(await api.banUser(browser.userId)).toEqual({ outcome: "banned" });
    expect(liveSessions(world.adapter, browser.userId)).toEqual([]);
    expect((await refreshBrowser(world, browser)).outcome).toBe("session_ended");
    expect(eventsSince(world.adapter, from)).toEqual([
      { type: "user_banned", userId: browser.userId },
      { type: "session_revoked", userId: browser.userId, reason: "ban" },
    ]);
    expect(await api.banUser("users:none")).toEqual({ outcome: "not_found" });
  });

  it("unbanUser clears the ban, records user_unbanned, and earlier sessions stay revoked", async () => {
    const world = await createWorld();
    const api = createAuthApi(world.adapter);
    const browser = await signIn(world);
    world.adapter.clock.advance(SECOND);
    await api.banUser(browser.userId);
    const from = world.adapter.dump("authEvents").length;

    expect(await api.unbanUser(browser.userId)).toEqual({ outcome: "unbanned" });
    expect((await api.getUser(browser.userId))?.bannedAt).toBeUndefined();
    expect(eventsSince(world.adapter, from)).toEqual([{ type: "user_unbanned", userId: browser.userId }]);
    expect(await world.adapter.checkSession(browser.sessionId)).toMatchObject({ outcome: "not_live" });
    world.adapter.clock.advance(SECOND);
    const fresh = await signIn(world, { userId: browser.userId });
    expect((await world.adapter.checkSession(fresh.sessionId)).outcome).toBe("live");
  });

  it("revokeSession revokes one session with reason admin and records session_revoked", async () => {
    const world = await createWorld();
    const api = createAuthApi(world.adapter);
    const browser = await signIn(world);
    const other = await signIn(world, { userId: browser.userId });
    const from = world.adapter.dump("authEvents").length;

    expect(await api.revokeSession(browser.sessionId)).toEqual({ outcome: "revoked" });
    const row = world.adapter.dump("sessions").find((session) => session.sessionId === browser.sessionId);
    expect(row?.revokeReason).toBe("admin");
    expect((await refreshBrowser(world, browser)).outcome).toBe("session_ended");
    expect((await world.adapter.checkSession(other.sessionId)).outcome).toBe("live");
    expect(eventsSince(world.adapter, from)).toEqual([
      { type: "session_revoked", userId: browser.userId, sessionId: browser.sessionId, reason: "admin" },
    ]);
    expect(await api.revokeSession(browser.sessionId)).toEqual({ outcome: "already_ended", userId: browser.userId });
    expect(await api.revokeSession("no-such-session")).toEqual({ outcome: "not_found" });
    expect(eventsSince(world.adapter, from)).toHaveLength(1);
  });

  it("revokeSession reports a session that has already ended as already_ended, and writes nothing", async () => {
    const world = await createWorld();
    const api = createAuthApi(world.adapter);
    const expired = await signIn(world);
    const row = world.adapter.dump("sessions").find((session) => session.sessionId === expired.sessionId);
    world.adapter.clock.set(row!.expiresAt);
    const before = JSON.stringify([world.adapter.dump("sessions"), world.adapter.dump("authEvents")]);
    expect(await api.revokeSession(expired.sessionId)).toEqual({ outcome: "already_ended", userId: expired.userId });
    expect(JSON.stringify([world.adapter.dump("sessions"), world.adapter.dump("authEvents")])).toBe(before);
  });

  it("revokeAllSessions ends every session of the user and records session_revoked with reason revoke_all", async () => {
    const world = await createWorld();
    const api = createAuthApi(world.adapter);
    const browser = await signIn(world);
    await addSessions(world.adapter, browser.userId, 4);
    world.adapter.clock.advance(SECOND);
    const from = world.adapter.dump("authEvents").length;

    expect(await api.revokeAllSessions(browser.userId)).toEqual({ outcome: "revoked" });
    expect(liveSessions(world.adapter, browser.userId)).toEqual([]);
    expect((await refreshBrowser(world, browser)).outcome).toBe("session_ended");
    expect(eventsSince(world.adapter, from)).toEqual([{ type: "session_revoked", userId: browser.userId, reason: "revoke_all" }]);
  });

  it("setPublicMetadata replaces publicMetadata and leaves privateMetadata alone", async () => {
    const adapter = createFixture();
    const api = createAuthApi<Meta, Hidden>(adapter);
    const userId = await addUser(adapter);
    await api.setPrivateMetadata(userId, { stripeId: "cus_7" });
    expect(await api.setPublicMetadata(userId, { plan: "pro", seats: 1 })).toEqual({ outcome: "updated" });
    expect(await api.setPublicMetadata(userId, { plan: "team", seats: 9 })).toEqual({ outcome: "updated" });
    const user = await api.getUser(userId);
    expect(user?.publicMetadata).toEqual({ plan: "team", seats: 9 });
    expect(user?.privateMetadata).toEqual({ stripeId: "cus_7" });
    expect(await api.setPublicMetadata("users:none", { plan: "x", seats: 0 })).toEqual({ outcome: "not_found" });
  });

  it("setPrivateMetadata replaces privateMetadata and leaves publicMetadata alone", async () => {
    const adapter = createFixture();
    const api = createAuthApi<Meta, Hidden>(adapter);
    const userId = await addUser(adapter);
    await api.setPublicMetadata(userId, { plan: "pro", seats: 1 });
    expect(await api.setPrivateMetadata(userId, { stripeId: "cus_8" })).toEqual({ outcome: "updated" });
    const user = await api.getUser(userId);
    expect(user?.privateMetadata).toEqual({ stripeId: "cus_8" });
    expect(user?.publicMetadata).toEqual({ plan: "pro", seats: 1 });
    await expect(api.setPrivateMetadata(userId, { stripeId: Number.NaN } as unknown as Hidden)).rejects.toBeInstanceOf(TypeError);
  });

  it("deleteUser ends access at once with no reverification, records user_deleted and session_revoked, and schedules clean-up", async () => {
    const world = await createWorld();
    const api = createAuthApi(world.adapter);
    const browser = await signIn(world);
    const from = world.adapter.dump("authEvents").length;

    expect(await api.deleteUser(browser.userId)).toEqual({ outcome: "started" });
    expect(userRow(world.adapter, browser.userId).deletedAt).toBe(world.adapter.clock.now());
    expect(await world.adapter.checkSession(browser.sessionId)).toMatchObject({ outcome: "not_live" });
    expect(eventsSince(world.adapter, from)).toEqual([
      { type: "user_deleted", userId: browser.userId },
      { type: "session_revoked", userId: browser.userId, reason: "delete" },
    ]);
    expect(world.adapter.jobs.list().map((pending) => pending.job)).toContainEqual({ operation: "cleanupBatch", userId: browser.userId });
    expect(await api.deleteUser(browser.userId)).toEqual({ outcome: "already_deleted" });
    expect(await api.deleteUser("users:none")).toEqual({ outcome: "not_found" });
  });

  it("onUserUpdated receives {user} after a metadata change", async () => {
    const seen: unknown[] = [];
    const adapter = createMemoryAdapter({ hooks: { onUserUpdated: (event) => void seen.push(event) } });
    const api = createAuthApi<Meta, Hidden>(adapter);
    const userId = await addUser(adapter);
    await api.setPublicMetadata(userId, { plan: "pro", seats: 4 });
    expect(seen).toHaveLength(1);
    const event = seen[0] as { user: UserDoc };
    expect(Object.keys(event)).toEqual(["user"]);
    expect(event.user._id).toBe(userId);
    expect(event.user.publicMetadata).toEqual({ plan: "pro", seats: 4 });
  });

  it("onUserDeleted receives {user} with deletedAt set", async () => {
    const seen: unknown[] = [];
    const adapter = createMemoryAdapter({ hooks: { onUserDeleted: (event) => void seen.push(event) } });
    const api = createAuthApi(adapter);
    const userId = await addUser(adapter);
    await api.deleteUser(userId);
    expect(seen).toHaveLength(1);
    const event = seen[0] as { user: UserDoc };
    expect(Object.keys(event)).toEqual(["user"]);
    expect(event.user._id).toBe(userId);
    expect(event.user.deletedAt).toBe(adapter.clock.now());
  });

  it("a throwing onUserDeleted through deleteUser leaves nothing written and the caller sees the error", async () => {
    const boom = new Error("test: onUserDeleted fails");
    const adapter = createMemoryAdapter({
      hooks: {
        onUserDeleted: () => {
          throw boom;
        },
      },
    });
    const api = createAuthApi(adapter);
    const userId = await addUser(adapter);
    await addSessions(adapter, userId, 2);
    await addAccount(adapter, userId);
    const before = snapshot(adapter);
    await expect(api.deleteUser(userId)).rejects.toBe(boom);
    expect(snapshot(adapter)).toBe(before);
    expect(userRow(adapter, userId).deletedAt).toBeUndefined();
  });

  it("a throwing onUserUpdated leaves nothing written and the caller sees the error", async () => {
    const boom = new Error("test: onUserUpdated fails");
    const adapter = createMemoryAdapter({
      hooks: {
        onUserUpdated: () => {
          throw boom;
        },
      },
    });
    const api = createAuthApi<Meta, Hidden>(adapter);
    const userId = await addUser(adapter);
    const before = snapshot(adapter);
    await expect(api.setPublicMetadata(userId, { plan: "lost", seats: 0 })).rejects.toBe(boom);
    await expect(api.setPrivateMetadata(userId, { stripeId: "lost" })).rejects.toBe(boom);
    expect(snapshot(adapter)).toBe(before);
  });

  it("getSelf returns the user, the session and the linked accounts for a live session and refuses one that is not live", async () => {
    const world = await createWorld();
    const browser = await signIn(world);
    await addAccount(world.adapter, browser.userId);
    const live = await world.adapter.getSelf(browser.sessionId);
    if (live.outcome !== "found") throw new Error("test: expected found");
    expect(live.user.id).toBe(browser.userId);
    expect(live.session.sessionId).toBe(browser.sessionId);
    expect(live.accounts).toHaveLength(1);
    expect(Object.keys(live.accounts[0] ?? {}).sort()).toEqual(["linkedAt", "login", "provider", "providerUserId"]);

    await world.adapter.revokeSession(browser.sessionId, "self");
    expect(await world.adapter.getSelf(browser.sessionId)).toEqual({ outcome: "not_live" });
  });

  it("privateMetadata is returned only by the server API, never by getSelf, the read behind GET /me", async () => {
    const world = await createWorld();
    const api = createAuthApi<Meta, Hidden>(world.adapter);
    const browser = await signIn(world);
    await api.setPublicMetadata(browser.userId, { plan: "pro", seats: 1 });
    await api.setPrivateMetadata(browser.userId, { stripeId: "cus_private_marker" });

    expect((await api.getUser(browser.userId))?.privateMetadata).toEqual({ stripeId: "cus_private_marker" });
    expect((await api.listUsers()).users[0]?.privateMetadata).toEqual({ stripeId: "cus_private_marker" });
    const self = JSON.stringify(await world.adapter.getSelf(browser.sessionId));
    expect(self).toContain('"plan":"pro"');
    expect(self).not.toContain("cus_private_marker");
    expect(self).not.toContain("privateMetadata");
    for (const read of [await world.adapter.checkSession(browser.sessionId), await world.adapter.listSessions(browser.sessionId)]) {
      expect(JSON.stringify(read)).not.toContain("cus_private_marker");
    }
  });

  const profile = () => ({
    provider: "github",
    providerUserId: `api-test-${newNonce()}`,
    login: "api-test-user",
    displayName: "API Test User",
    avatarUrl: null,
  });

  // The account subject is made as the signing pipeline's preflight makes it, from the profile's provider pair.
  const subjectOf = (who: { provider: string; providerUserId: string }) => accountSubject(who.provider, who.providerUserId);

  it("onUserCreated receives {user} and onSignIn receives {user, sessionId}", async () => {
    const created: unknown[] = [];
    const signedIn: unknown[] = [];
    const adapter = createMemoryAdapter({
      hooks: { onUserCreated: (event) => void created.push(event), onSignIn: (event) => void signedIn.push(event) },
    });
    const sessionId = newSessionId();
    const who = profile();
    const result = await adapter.completeSignIn(who, await subjectOf(who), "Test Browser/1.0", null, sessionId, await nonceHash(newNonce()));
    if (result.outcome !== "signed_in") throw new Error("test: expected signed_in");
    expect(created).toHaveLength(1);
    expect(Object.keys(created[0] as object)).toEqual(["user"]);
    expect((created[0] as { user: UserDoc }).user._id).toBe(result.userId);
    expect(signedIn).toHaveLength(1);
    expect(Object.keys(signedIn[0] as object).sort()).toEqual(["sessionId", "user"]);
    expect(signedIn[0]).toMatchObject({ sessionId, user: { _id: result.userId } });
  });

  it("a throwing onUserCreated discards the sign-in's writes", async () => {
    const boom = new Error("test: onUserCreated fails");
    const adapter = createMemoryAdapter({
      hooks: {
        onUserCreated: () => {
          throw boom;
        },
      },
    });
    const before = snapshot(adapter);
    const who = profile();
    await expect(
      adapter.completeSignIn(who, await subjectOf(who), "Test Browser/1.0", null, newSessionId(), await nonceHash(newNonce())),
    ).rejects.toBe(boom);
    expect(snapshot(adapter)).toBe(before);
  });
});
