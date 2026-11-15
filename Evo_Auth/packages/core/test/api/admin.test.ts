// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0022 REQ-0024 REQ-0068 TST-0016
// The admin storage operations on the in-memory adapter: ban and unban through the user-row flags, metadata that is
// replaced whole and refused unless it is a plain JSON object, the user reads and cursor paging, and getSelf, which
// applies sessionIsLive and never returns privateMetadata. Reads and writes are counted on the transaction.

import { describe, expect, it } from "vitest";
import { LIST_USERS_PAGE_LIMIT, SELF_ACCOUNTS_LIMIT } from "../../src/storage/flows/admin.js";
import { sessionIsLive } from "../../src/storage/flows/match.js";
import { flows, type Metadata, type UserDoc } from "../../src/storage/index.js";
import { addAccount, addSessions, addUser, counted, countedFailure, createFixture, liveSessions, on, snapshot, userRow, writesTo } from "../revoke/support.js";
import { createWorld, refreshBrowser, signIn } from "../session/support.js";
import { eventsSince } from "./support.js";

const SECOND = 1000;

describe("banUser", () => {
  it.each([3, 2500])("ends every session at once with one user-row write and no session read, for a user with %i sessions", async (count) => {
    const world = await createWorld();
    const browser = await signIn(world);
    await addSessions(world.adapter, browser.userId, count - 1);
    const bystander = await signIn(world);
    world.adapter.clock.advance(SECOND);
    const eventsBefore = world.adapter.dump("authEvents").length;

    const { result, calls } = await counted(world.adapter, (tx) => flows.banUser(tx, browser.userId));

    expect(result).toEqual({ outcome: "banned" });
    expect(writesTo(calls, "users")).toEqual([{ kind: "patch", table: "users" }]);
    expect(on(calls, "sessions")).toEqual([]);
    const user = userRow(world.adapter, browser.userId);
    const now = world.adapter.clock.now();
    expect([user.bannedAt, user.revokedAllAt, user.updatedAt]).toEqual([now, now, now]);

    // No session row was changed, and sessionIsLive refuses every one of them.
    expect(world.adapter.dump("sessions").filter((session) => session.revokedAt !== undefined)).toEqual([]);
    expect(world.adapter.dump("sessions").filter((session) => session.userId === browser.userId)).toHaveLength(count);
    expect(liveSessions(world.adapter, browser.userId)).toEqual([]);
    const row = world.adapter.dump("sessions").find((session) => session.sessionId === browser.sessionId);
    if (row === undefined) throw new Error("test: the session row is gone");
    expect(sessionIsLive(user, row, now)).toBe(false);
    expect(await world.adapter.checkSession(browser.sessionId)).toMatchObject({ outcome: "not_live" });
    expect((await refreshBrowser(world, browser)).outcome).toBe("session_ended");

    // Another user's session is untouched.
    expect((await world.adapter.checkSession(bystander.sessionId)).outcome).toBe("live");
    expect(eventsSince(world.adapter, eventsBefore)).toEqual([
      { type: "user_banned", userId: browser.userId },
      { type: "session_revoked", userId: browser.userId, reason: "ban" },
    ]);
  });

  it("answers banned to a user already banned, writes and records nothing, and keeps the first ban time", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    await adapter.banUser(userId);
    const first = userRow(adapter, userId);
    adapter.clock.advance(5 * SECOND);
    const before = snapshot(adapter);

    const { result, calls } = await counted(adapter, (tx) => flows.banUser(tx, userId));

    expect(result).toEqual({ outcome: "banned" });
    expect(calls.filter((call) => call.kind !== "get" && call.kind !== "query")).toEqual([]);
    expect(snapshot(adapter)).toBe(before);
    expect(userRow(adapter, userId).bannedAt).toBe(first.bannedAt);
  });

  it("bans again after an unban: one user-row write, a new bannedAt, both events, and the session made after the unban ends", async () => {
    const world = await createWorld();
    const first = await signIn(world);
    world.adapter.clock.advance(SECOND);
    await world.adapter.banUser(first.userId);
    const firstBan = userRow(world.adapter, first.userId);
    world.adapter.clock.advance(SECOND);
    expect(await world.adapter.unbanUser(first.userId)).toEqual({ outcome: "unbanned" });
    world.adapter.clock.advance(SECOND);
    const after = await signIn(world, { userId: first.userId });
    expect((await world.adapter.checkSession(after.sessionId)).outcome).toBe("live");
    world.adapter.clock.advance(SECOND);
    const eventsBefore = world.adapter.dump("authEvents").length;

    const { result, calls } = await counted(world.adapter, (tx) => flows.banUser(tx, first.userId));

    expect(result).toEqual({ outcome: "banned" });
    expect(writesTo(calls, "users")).toEqual([{ kind: "patch", table: "users" }]);
    const user = userRow(world.adapter, first.userId);
    const now = world.adapter.clock.now();
    expect(user.bannedAt).toBe(now);
    expect(user.bannedAt).not.toBe(firstBan.bannedAt);
    expect(user.revokedAllAt).toBe(now);
    expect(eventsSince(world.adapter, eventsBefore)).toEqual([
      { type: "user_banned", userId: first.userId },
      { type: "session_revoked", userId: first.userId, reason: "ban" },
    ]);
    expect(await world.adapter.checkSession(after.sessionId)).toMatchObject({ outcome: "not_live" });
    expect(await world.adapter.getSelf(after.sessionId)).toEqual({ outcome: "not_live" });
    expect((await refreshBrowser(world, after)).outcome).toBe("session_ended");
  });

  it("answers not_found for no user row and for a user marked deleted, writing nothing", async () => {
    const adapter = createFixture();
    const deleted = await addUser(adapter, { deletedAt: 1 });
    const before = snapshot(adapter);
    expect(await adapter.banUser("users:none")).toEqual({ outcome: "not_found" });
    expect(await adapter.banUser(deleted)).toEqual({ outcome: "not_found" });
    expect(snapshot(adapter)).toBe(before);
  });

  it("refuses a userId that is not a non-empty string before any read", async () => {
    const adapter = createFixture();
    for (const bad of ["", 7, null, undefined]) {
      const { error, calls } = await countedFailure(adapter, (tx) => flows.banUser(tx, bad as string));
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toBe("banUser: userId must be a non-empty string");
      expect(calls).toEqual([]);
    }
  });
});

describe("unbanUser", () => {
  it("clears bannedAt only: sessions from before the ban stay ended, and a session created after the unban is live", async () => {
    const world = await createWorld();
    const before = await signIn(world);
    world.adapter.clock.advance(SECOND);
    await world.adapter.banUser(before.userId);
    const banned = userRow(world.adapter, before.userId);
    world.adapter.clock.advance(SECOND);
    const eventsBefore = world.adapter.dump("authEvents").length;

    const { result, calls } = await counted(world.adapter, (tx) => flows.unbanUser(tx, before.userId));

    expect(result).toEqual({ outcome: "unbanned" });
    expect(writesTo(calls, "users")).toEqual([{ kind: "patch", table: "users" }]);
    expect(on(calls, "sessions")).toEqual([]);
    const user = userRow(world.adapter, before.userId);
    expect(user.bannedAt).toBeUndefined();
    expect(user.revokedAllAt).toBe(banned.revokedAllAt);
    expect(user.updatedAt).toBe(world.adapter.clock.now());
    expect(eventsSince(world.adapter, eventsBefore)).toEqual([{ type: "user_unbanned", userId: before.userId }]);

    expect(await world.adapter.checkSession(before.sessionId)).toMatchObject({ outcome: "not_live" });
    expect((await refreshBrowser(world, before)).outcome).toBe("session_ended");

    world.adapter.clock.advance(SECOND);
    const after = await signIn(world, { userId: before.userId });
    expect((await world.adapter.checkSession(after.sessionId)).outcome).toBe("live");
    expect((await world.adapter.getSelf(after.sessionId)).outcome).toBe("found");
    expect((await refreshBrowser(world, after)).outcome).toBe("rotated");
  });

  it("answers unbanned to a user who is not banned and writes and records nothing", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const before = snapshot(adapter);
    const { result, calls } = await counted(adapter, (tx) => flows.unbanUser(tx, userId));
    expect(result).toEqual({ outcome: "unbanned" });
    expect(calls.filter((call) => call.kind !== "get" && call.kind !== "query")).toEqual([]);
    expect(snapshot(adapter)).toBe(before);
  });

  it("answers not_found for no user row and for a user marked deleted, even when banned, writing nothing", async () => {
    const adapter = createFixture();
    const deleted = await addUser(adapter, { deletedAt: 1, bannedAt: 1 });
    const before = snapshot(adapter);
    expect(await adapter.unbanUser("users:none")).toEqual({ outcome: "not_found" });
    expect(await adapter.unbanUser(deleted)).toEqual({ outcome: "not_found" });
    expect(snapshot(adapter)).toBe(before);
  });
});

describe("setPublicMetadata and setPrivateMetadata", () => {
  const setters = [
    ["setPublicMetadata", "publicMetadata"],
    ["setPrivateMetadata", "privateMetadata"],
  ] as const;

  it.each(setters)("%s round-trips a JSON object and replaces the whole object, never merging", async (operation, field) => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const other = field === "publicMetadata" ? "privateMetadata" : "publicMetadata";
    const untouched = userRow(adapter, userId)[other];
    const first = { plan: "team", seats: 5, flags: [true, null, "beta", -1.5], nested: { a: { b: [] } }, empty: {} };
    adapter.clock.advance(SECOND);

    const { result, calls } = await counted(adapter, (tx) => flows[operation](tx, userId, first));
    expect(result).toEqual({ outcome: "updated" });
    expect(writesTo(calls, "users")).toEqual([{ kind: "patch", table: "users" }]);
    expect(userRow(adapter, userId)[field]).toEqual(first);
    expect(userRow(adapter, userId).updatedAt).toBe(adapter.clock.now());
    expect((await adapter.getUser(userId))?.[field]).toEqual(first);

    await adapter[operation](userId, { seats: 6 });
    expect(userRow(adapter, userId)[field]).toEqual({ seats: 6 });
    await adapter[operation](userId, {});
    expect(userRow(adapter, userId)[field]).toEqual({});
    expect(userRow(adapter, userId)[other]).toEqual(untouched);
  });

  it.each(setters)("%s stores a copy: changing the argument afterwards changes nothing stored", async (operation, field) => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const value = { list: [1, 2], inner: { k: "v" } };
    await adapter[operation](userId, value);
    value.list.push(3);
    value.inner.k = "changed";
    expect(userRow(adapter, userId)[field]).toEqual({ list: [1, 2], inner: { k: "v" } });
  });

  it.each(setters)("%s keeps a key named __proto__ as an ordinary property", async (operation, field) => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const value = JSON.parse('{"__proto__": {"polluted": true}, "plain": 1}') as Metadata;
    await adapter[operation](userId, value);
    const stored = userRow(adapter, userId)[field];
    expect(Object.keys(stored).sort()).toEqual(["__proto__", "plain"]);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  class Box {
    value = 1;
  }
  const cyclic: Record<string, unknown> = { a: 1 };
  cyclic["self"] = cyclic;
  const cyclicArray: unknown[] = [1];
  cyclicArray.push(cyclicArray);
  const sparse: unknown[] = [1];
  sparse[2] = 3;
  const extraProp = Object.assign([1, 2], { extra: true });
  const withGetter = Object.defineProperty({}, "computed", { get: () => 1, enumerable: true });
  const hidden = Object.defineProperty({ shown: 1 }, "hidden", { value: 2, enumerable: false });
  const nonJson: readonly (readonly [string, unknown])[] = [
    ["a top-level null", null],
    ["a top-level string", "marker-value"],
    ["a top-level number", 7],
    ["a top-level array", [1, 2]],
    ["undefined at the top level", undefined],
    ["an undefined property", { marker: "marker-value", gone: undefined }],
    ["a function", { fn: () => "marker-value" }],
    ["a symbol value", { sym: Symbol("marker-value") }],
    ["a symbol key", { [Symbol("marker-value")]: 1 }],
    ["a bigint", { big: 10n }],
    ["NaN", { n: Number.NaN }],
    ["Infinity", { n: Number.POSITIVE_INFINITY }],
    ["-Infinity", { list: [Number.NEGATIVE_INFINITY] }],
    ["a Date", { when: new Date(0) }],
    ["a Map", { map: new Map([["k", "marker-value"]]) }],
    ["a class instance", { box: new Box() }],
    ["a class instance at the top level", new Box()],
    ["a cycle through an object", cyclic],
    ["a cycle through an array", { list: cyclicArray }],
    ["an array hole", { list: sparse }],
    ["an array with an extra property", { list: extraProp }],
    ["a getter", withGetter],
    ["a non-enumerable property", hidden],
    ["a deep NaN", { a: { b: [{ c: Number.NaN }] } }],
  ];

  for (const [operation] of setters) {
    it.each(nonJson)(`${operation} refuses %s with a TypeError naming the argument, before any read`, async (_name, value) => {
      const adapter = createFixture();
      const userId = await addUser(adapter);
      const before = snapshot(adapter);
      const { error, calls } = await countedFailure(adapter, (tx) => flows[operation](tx, userId, value as Metadata));
      expect(error).toBeInstanceOf(TypeError);
      expect((error as Error).message).toMatch(new RegExp(`^${operation}: metadata must be a plain JSON object`));
      expect((error as Error).message).not.toContain("marker-value");
      expect(calls).toEqual([]);
      expect(snapshot(adapter)).toBe(before);
    });
  }

  it("accepts an object shared by two branches, which is not a cycle, and an object with no prototype", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    const shared = { k: 1 };
    expect(await adapter.setPublicMetadata(userId, { a: shared, b: shared })).toEqual({ outcome: "updated" });
    expect(userRow(adapter, userId).publicMetadata).toEqual({ a: { k: 1 }, b: { k: 1 } });
    const bare = Object.assign(Object.create(null) as Record<string, unknown>, { k: 2 }) as Metadata;
    expect(await adapter.setPrivateMetadata(userId, bare)).toEqual({ outcome: "updated" });
    expect(userRow(adapter, userId).privateMetadata).toEqual({ k: 2 });
  });

  it.each(setters)("%s answers not_found for no user row and for a user marked deleted, writing nothing", async (operation) => {
    const adapter = createFixture();
    const deleted = await addUser(adapter, { deletedAt: 1, displayName: "", avatarUrl: null, publicMetadata: {}, privateMetadata: {} });
    const before = snapshot(adapter);
    expect(await adapter[operation]("users:none", { plan: "x" })).toEqual({ outcome: "not_found" });
    expect(await adapter[operation](deleted, { plan: "x" })).toEqual({ outcome: "not_found" });
    expect(snapshot(adapter)).toBe(before);
  });

  it.each(setters)("%s records no event", async (operation) => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    await adapter[operation](userId, { plan: "x" });
    expect(adapter.dump("authEvents")).toEqual([]);
  });

  it.each(setters)("%s gives onUserUpdated the user row as it is after the write, inside the operation", async (operation, field) => {
    const seen: UserDoc[] = [];
    const adapter = createFixture({ hooks: { onUserUpdated: ({ user }) => void seen.push(user) } });
    const userId = await addUser(adapter);
    adapter.clock.advance(SECOND);
    await adapter[operation](userId, { plan: "hooked" });
    expect(seen).toHaveLength(1);
    expect(seen[0]?._id).toBe(userId);
    expect(seen[0]?.[field]).toEqual({ plan: "hooked" });
    expect(seen[0]?.updatedAt).toBe(adapter.clock.now());
  });

  it.each(setters)("%s with a throwing onUserUpdated leaves nothing written and the caller sees the error", async (operation) => {
    const boom = new Error("test: the hook fails");
    const adapter = createFixture({
      hooks: {
        onUserUpdated: () => {
          throw boom;
        },
      },
    });
    const userId = await addUser(adapter);
    const before = snapshot(adapter);
    await expect(adapter[operation](userId, { plan: "lost" })).rejects.toBe(boom);
    expect(snapshot(adapter)).toBe(before);
  });
});

describe("getUser", () => {
  it("returns the whole row, privateMetadata included, or null", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    expect(await adapter.getUser(userId)).toEqual(userRow(adapter, userId));
    expect((await adapter.getUser(userId))?.privateMetadata).toEqual({ note: "kept private" });
    expect(await adapter.getUser("users:none")).toBeNull();
  });

  it("refuses a userId that is not a non-empty string", async () => {
    const adapter = createFixture();
    await expect(adapter.getUser("")).rejects.toThrow(new TypeError("getUser: userId must be a non-empty string"));
  });
});

describe("listUsers", () => {
  async function addUsers(adapter: ReturnType<typeof createFixture>, count: number): Promise<string[]> {
    return adapter.transact(async (tx) => {
      const ids: string[] = [];
      for (let i = 0; i < count; i += 1) {
        const now = tx.now();
        ids.push(await tx.insert("users", { displayName: `User ${i}`, avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} }));
      }
      return ids;
    });
  }

  async function pageAll(adapter: ReturnType<typeof createFixture>, limit: number): Promise<{ ids: string[]; sizes: number[] }> {
    const ids: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof adapter.listUsers>> = await adapter.listUsers(cursor, limit);
      sizes.push(page.users.length);
      ids.push(...page.users.map((user) => user._id));
      cursor = page.nextCursor;
    } while (cursor !== null);
    return { ids, sizes };
  }

  it("pages through 250 users created in one instant in creation order, with no gap and no repeat", async () => {
    const adapter = createFixture();
    const created = await addUsers(adapter, 250);
    const { ids, sizes } = await pageAll(adapter, LIST_USERS_PAGE_LIMIT);
    expect(sizes).toEqual([100, 100, 50]);
    expect(ids).toEqual(created);
  });

  it("pages through users created at different times, with a page smaller than the limit", async () => {
    const adapter = createFixture();
    const created: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      created.push(...(await addUsers(adapter, 3)));
      adapter.clock.advance(SECOND);
    }
    const { ids, sizes } = await pageAll(adapter, 4);
    expect(sizes).toEqual([4, 4, 4, 4, 4, 1]);
    expect(ids).toEqual(created);
  });

  it("gives a null cursor on a last page that is exactly full, and an empty first page for an empty table", async () => {
    const adapter = createFixture();
    expect(await adapter.listUsers(null, 10)).toEqual({ users: [], nextCursor: null });
    await addUsers(adapter, 200);
    const first = await adapter.listUsers(null, 100);
    expect(first.users).toHaveLength(100);
    expect(first.nextCursor).not.toBeNull();
    const second = await adapter.listUsers(first.nextCursor, 100);
    expect(second.users).toHaveLength(100);
    expect(second.nextCursor).toBeNull();
  });

  it("reads at most limit + 1 user rows, and one more for the cursor's row", async () => {
    const adapter = createFixture();
    await addUsers(adapter, 30);
    const first = await counted(adapter, (tx) => flows.listUsers(tx, null, 10));
    expect(first.calls).toEqual([{ kind: "query", table: "users", index: "by_creationTime", limit: 11, rows: 11 }]);
    const second = await counted(adapter, (tx) => flows.listUsers(tx, first.result.nextCursor, 10));
    expect(second.calls).toEqual([
      { kind: "get", table: "users", rows: 1 },
      { kind: "query", table: "users", index: "by_creationTime", limit: 11, rows: 11 },
    ]);
  });

  it("returns privateMetadata in its rows, because only server code calls it", async () => {
    const adapter = createFixture();
    const userId = await addUser(adapter);
    expect((await adapter.listUsers(null, 1)).users[0]).toEqual(userRow(adapter, userId));
  });

  const toBase64url = (text: string): string => btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const madeUp: readonly (readonly [string, unknown])[] = [
    ["an empty string", ""],
    ["text without the prefix", "abc"],
    ["the prefix alone", "users."],
    ["characters outside base64url", "users.ab+c"],
    ["padding", `${"users."}${toBase64url("users:1")}=`],
    ["bytes that are not UTF-8", "users._w"],
    ["a non-canonical spelling", "users.dXNlcnM6MR"],
    ["a cursor naming no user row", `users.${toBase64url("users:999999")}`],
    ["a cursor naming a row of another table", `users.${toBase64url("sessions:1")}`],
    ["a number", 5],
  ];

  it.each(madeUp)("refuses %s as a cursor with a TypeError, without guessing", async (_name, cursor) => {
    const adapter = createFixture();
    await addUsers(adapter, 3);
    const { error, calls } = await countedFailure(adapter, (tx) => flows.listUsers(tx, cursor as string, 10));
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toMatch(/^listUsers: cursor must be/);
    expect(on(calls, "users").filter((call) => call.kind === "query")).toEqual([]);
  });

  it.each([0, 101, 1.5, Number.NaN, "10", null])("refuses the limit %s before any read", async (limit) => {
    const adapter = createFixture();
    const { error, calls } = await countedFailure(adapter, (tx) => flows.listUsers(tx, null, limit as number));
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toBe("listUsers: limit must be a whole number from 1 to 100");
    expect(calls).toEqual([]);
  });
});

describe("getSelf", () => {
  async function liveCaller() {
    const world = await createWorld();
    const browser = await signIn(world);
    await addAccount(world.adapter, browser.userId);
    await world.adapter.setPublicMetadata(browser.userId, { plan: "pro" });
    await world.adapter.setPrivateMetadata(browser.userId, { note: "server-only-marker" });
    return { world, browser };
  }

  it("returns the user, the session and the linked accounts for a live session, field by field", async () => {
    const { world, browser } = await liveCaller();
    const user = userRow(world.adapter, browser.userId);
    const session = world.adapter.dump("sessions").find((row) => row.sessionId === browser.sessionId);
    const account = world.adapter.dump("accounts").find((row) => row.userId === browser.userId);
    if (session === undefined || account === undefined) throw new Error("test: the seeded rows are missing");

    const { result, calls } = await counted(world.adapter, (tx) => flows.getSelf(tx, browser.sessionId));

    expect(result).toEqual({
      outcome: "found",
      user: { id: user._id, displayName: user.displayName, avatarUrl: user.avatarUrl, createdAt: user.createdAt, publicMetadata: { plan: "pro" } },
      accounts: [{ provider: account.provider, providerUserId: account.providerUserId, login: account.login, linkedAt: account.linkedAt }],
      session: {
        sessionId: session.sessionId,
        createdAt: session.createdAt,
        lastActiveAt: session.lastActiveAt,
        expiresAt: session.expiresAt,
        userAgent: session.userAgent,
      },
      // No authenticator: no enabledAt and no codes (ARC-0122).
      secondFactor: { authenticator: false, backupCodesRemaining: 0 },
    });
    expect(calls.filter((call) => call.kind !== "get" && call.kind !== "query")).toEqual([]);
    expect(on(calls, "accounts")).toEqual([{ kind: "query", table: "accounts", index: "by_userId", limit: SELF_ACCOUNTS_LIMIT, rows: 1 }]);
  });

  it("never returns privateMetadata, though the stored row holds it", async () => {
    const { world, browser } = await liveCaller();
    expect(userRow(world.adapter, browser.userId).privateMetadata).toEqual({ note: "server-only-marker" });
    const result = await world.adapter.getSelf(browser.sessionId);
    const text = JSON.stringify(result);
    expect(text).not.toContain("privateMetadata");
    expect(text).not.toContain("server-only-marker");
    expect(text).not.toContain("NonceHash");
    if (result.outcome !== "found") throw new Error("test: expected found");
    expect(Object.keys(result.user).sort()).toEqual(["avatarUrl", "createdAt", "displayName", "id", "publicMetadata"]);
  });

  const notLive: readonly (readonly [string, (world: Awaited<ReturnType<typeof createWorld>>, sessionId: string, userId: string) => Promise<unknown>])[] = [
    ["a missing session", async () => undefined],
    ["a revoked session", (world, sessionId) => world.adapter.revokeSession(sessionId, "self")],
    ["an expired session", async (world) => world.adapter.clock.advance(world.config.session.lifetimeSeconds * SECOND)],
    ["a banned user", (world, _sessionId, userId) => world.adapter.banUser(userId)],
    ["a user marked deleted", (world, _sessionId, userId) => world.adapter.deleteUserStart(userId)],
    ["a revoke-all", async (world, _sessionId, userId) => {
      world.adapter.clock.advance(SECOND);
      return world.adapter.revokeAllSessions(userId);
    }],
    ["a missing user row", (world, _sessionId, userId) => world.adapter.transact((tx) => tx.delete("users", userId))],
  ];

  it.each(notLive)("answers only not_live for %s, revealing nothing about the user", async (name, end) => {
    const { world, browser } = await liveCaller();
    await end(world, browser.sessionId, browser.userId);
    const sessionId = name === "a missing session" ? "no-such-session" : browser.sessionId;
    const before = snapshot(world.adapter);
    expect(await world.adapter.getSelf(sessionId)).toEqual({ outcome: "not_live" });
    expect(snapshot(world.adapter)).toBe(before);
  });

  it("refuses a sessionId that is not a non-empty string before any read", async () => {
    const adapter = createFixture();
    const { error, calls } = await countedFailure(adapter, (tx) => flows.getSelf(tx, ""));
    expect(error).toEqual(new TypeError("getSelf: sessionId must be a non-empty string"));
    expect(calls).toEqual([]);
  });
});
