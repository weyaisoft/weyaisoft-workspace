// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0100 REQ-0102 TST-0088
// TST-0088: the admin reads return bounded, allow-listed data. 250 users, every second one banned by an admin, each
// with an account, a live session and private metadata; one user with a live, a revoked and an expired session and a
// long user agent; events written by users and by an admin. The list pages and the banned filter reach every user
// once; the exact search by id finds a user and a prefix finds none, and combines with the banned filter by AND; user
// detail, sessions and both event lists hold the allow-listed fields only; and no response holds anything on the
// never-sent list. Each list entry carries the primary account's login, the providers once each in linking order and
// isAdmin; a search needs searchBy, one of id, login and email. The search by login and by email is TST-0097, in
// search.test.ts.

import { beforeAll, describe, expect, it } from "vitest";
import { adminGetUser } from "../../src/storage/flows/admin.js";
import { flows } from "../../src/storage/index.js";
import {
  PRIVATE_MARKER,
  SECOND,
  type Person,
  type World,
  addPerson,
  addSession,
  createWorld,
  expectRefusal,
  resolveAliases,
  run,
} from "./support.js";

const USERS = 250;

interface Fixture {
  readonly world: World;
  readonly admin: Person;
  readonly crowd: Person[];
  readonly banned: Set<string>;
  /** A user with a live, a revoked and an expired session and a long user agent. */
  readonly target: Person;
  readonly liveExtra: string;
  readonly revoked: string;
  readonly expired: string;
}

let fixture: Fixture;

async function getJson(world: World, admin: Person, path: string): Promise<Record<string, unknown>> {
  const response = await world.send(path, { as: admin });
  expect(response.status, path).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

beforeAll(async () => {
  const world = await createWorld({ people: ["A", "D"], admins: ["A", "D"] });
  const admin = world.people.A as Person;
  const crowd: Person[] = [];
  const banned = new Set<string>();
  for (let i = 0; i < USERS; i += 1) {
    world.clock.advance(SECOND);
    const person = await addPerson(world.adapter, `u${i}`);
    crowd.push(person);
    if (i % 2 === 1) {
      await run(world, (tx) => flows.banUser(tx, person.userId, admin.userId));
      banned.add(person.userId);
    }
  }
  const target = crowd[0] as Person;
  world.clock.advance(SECOND);
  const liveExtra = await addSession(world.adapter, target.userId, `Long Agent ${"x".repeat(400)}\u{1F600}`);
  const revoked = await addSession(world.adapter, target.userId, "Revoked Browser");
  const expired = await addSession(world.adapter, target.userId, "Expired Browser");
  world.clock.advance(SECOND);
  await run(world, (tx) => flows.revokeSession(tx, revoked, "self"));
  await run(world, async (tx) => {
    const [row] = await tx.query("sessions", "by_sessionId", { eq: [expired], limit: 1 });
    if (row === undefined) throw new Error("test setup: no expired session row");
    await tx.patch("sessions", row._id, { expiresAt: tx.now() - 1 });
  });
  world.clock.advance(SECOND);
  await run(world, (tx) => flows.revokeAllSessions(tx, (crowd[2] as Person).userId));
  fixture = { world, admin, crowd, banned, target, liveExtra, revoked, expired };
}, 120_000);

describe("TST-0088 admin reads: bounded, allow-listed data with the users map", () => {
  it("pages the user list at most 100 at a time, and the cursor reaches every user once", async () => {
    const { world, admin } = fixture;
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await getJson(world, admin, `/admin/users${cursor === null ? "" : `?cursor=${encodeURIComponent(cursor)}`}`);
      expect(Object.keys(page).sort()).toEqual(["nextCursor", "users"]);
      const users = page.users as { id: string }[];
      expect(users.length).toBeLessThanOrEqual(100);
      seen.push(...users.map((user) => user.id));
      cursor = page.nextCursor as string | null;
      pages += 1;
    } while (cursor !== null && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(world.adapter.dump("users").map((user) => user._id));
    expect(new Set(seen).size).toBe(USERS + 2);
  });

  it("gives each listed user exactly {id, displayName, avatarUrl, createdAt, bannedAt, login, providers, username, isAdmin}", async () => {
    const { world, admin, banned } = fixture;
    const page = await getJson(world, admin, "/admin/users");
    for (const user of page.users as Record<string, unknown>[]) {
      expect(Object.keys(user).sort()).toEqual(["avatarUrl", "bannedAt", "createdAt", "displayName", "id", "isAdmin", "login", "providers", "username"]);
      expect(user.bannedAt === null).toBe(!banned.has(user.id as string));
    }
  });

  it("pages the banned filter through banned users only, and a cursor still works after its user is unbanned", async () => {
    const { world, admin, banned } = fixture;
    const first = await getJson(world, admin, "/admin/users?banned=1");
    const firstIds = (first.users as { id: string }[]).map((user) => user.id);
    expect(firstIds).toHaveLength(100);
    expect(typeof first.nextCursor).toBe("string");
    // The admin unbans the last user on the page, then asks for the next page.
    const last = firstIds[firstIds.length - 1] as string;
    await run(world, (tx) => flows.unbanUser(tx, last, admin.userId));
    const second = await getJson(world, admin, `/admin/users?banned=1&cursor=${encodeURIComponent(first.nextCursor as string)}`);
    const secondIds = (second.users as { id: string }[]).map((user) => user.id);
    expect(second.nextCursor).toBeNull();
    expect([...firstIds, ...secondIds].sort()).toEqual([...banned].sort());
    await run(world, (tx) => flows.banUser(tx, last, admin.userId));
  });

  it("finds a user by exact id, and nothing by a prefix of it", async () => {
    const { world, admin, crowd } = fixture;
    const user = crowd[10] as Person;
    const found = await getJson(world, admin, `/admin/users?search=${encodeURIComponent(user.userId)}&searchBy=id`);
    expect(Object.keys(found).sort()).toEqual(["nextCursor", "users"]);
    expect((found.users as { id: string }[]).map((entry) => entry.id)).toEqual([user.userId]);
    expect(found.nextCursor).toBeNull();
    const prefix = await getJson(world, admin, `/admin/users?search=${encodeURIComponent(user.userId.slice(0, -1))}&searchBy=id`);
    expect(prefix.users).toEqual([]);
    const nobody = await getJson(world, admin, "/admin/users?search=nobody-at-all&searchBy=id");
    expect(nobody).toEqual({ users: [], nextCursor: null });
  });

  it("refuses a read that names a user by a second spelling of their id, and the search finds nobody by one", async () => {
    const world = await createWorld();
    const { A, C, D } = world.people;
    // Storage resolves each second spelling to the row of the user it stands for, as Convex's normalizeId may.
    resolveAliases(world, { "second-spelling-C": C.userId, "second-spelling-D": D.userId });
    expect((await world.storage.adminGetUser("second-spelling-C"))?.user.id).toBe(C.userId);
    for (const alias of ["second-spelling-C", "second-spelling-D"]) {
      for (const path of ["/admin/user", "/admin/user/sessions", "/admin/events"]) {
        await expectRefusal(await world.send(`${path}?userId=${alias}`, { as: A }), 400, "invalid_request");
      }
      expect(await getJson(world, A, `/admin/users?search=${alias}&searchBy=id`)).toEqual({ users: [], nextCursor: null });
    }
  });

  it("combines the search with the banned filter by AND", async () => {
    const { world, admin, crowd } = fixture;
    const bannedUser = crowd[11] as Person;
    const notBanned = crowd[12] as Person;
    const both = await getJson(world, admin, `/admin/users?search=${encodeURIComponent(bannedUser.userId)}&searchBy=id&banned=1`);
    expect((both.users as { id: string }[]).map((entry) => entry.id)).toEqual([bannedUser.userId]);
    const neither = await getJson(world, admin, `/admin/users?search=${encodeURIComponent(notBanned.userId)}&searchBy=id&banned=1`);
    expect(neither.users).toEqual([]);
  });

  it("shows user detail with isAdmin, the accounts and no privateMetadata key", async () => {
    const { world, admin, target } = fixture;
    const detail = await getJson(world, admin, `/admin/user?userId=${encodeURIComponent(target.userId)}`);
    expect(Object.keys(detail).sort()).toEqual(["accounts", "isAdmin", "secondFactor", "user"]);
    expect(Object.keys(detail.user as object).sort()).toEqual(["avatarUrl", "bannedAt", "createdAt", "displayName", "id", "publicMetadata", "username"]);
    // The account gains emailVerified (false: this one has no email) beside the three fields it had.
    expect(detail.accounts).toEqual([{ provider: "github", login: target.login, emailVerified: false, linkedAt: expect.any(Number) }]);
    expect(detail.isAdmin).toBe(false);
    const self = await getJson(world, admin, `/admin/user?userId=${encodeURIComponent(admin.userId)}`);
    expect(self.isAdmin).toBe(true);
  });

  it("builds user detail from an allow-list even when storage hands back a whole row", async () => {
    const { world, admin, target } = fixture;
    const row = world.adapter.dump("users").find((user) => user._id === target.userId);
    world.replace("adminGetUser", async () => ({
      user: { ...row, id: target.userId, bannedAt: null },
      accounts: [{ provider: "github", login: target.login, linkedAt: 1, providerUserId: "leak", userId: target.userId }],
      // The second factor as a storage that hands back too much would: only the three view fields leave.
      secondFactor: { authenticator: true, backupCodesRemaining: 3, enabledAt: 5, secretSealed: PRIVATE_MARKER },
    }));
    try {
      const detail = await getJson(world, admin, `/admin/user?userId=${encodeURIComponent(target.userId)}`);
      expect(Object.keys(detail.user as object).sort()).toEqual(["avatarUrl", "bannedAt", "createdAt", "displayName", "id", "publicMetadata", "username"]);
      expect(Object.keys((detail.accounts as object[])[0] as object).sort()).toEqual(["emailVerified", "linkedAt", "login", "provider"]);
      expect(detail.secondFactor).toEqual({ authenticator: true, backupCodesRemaining: 3, enabledAt: 5 });
      expect(JSON.stringify(detail)).not.toContain(PRIVATE_MARKER);
    } finally {
      world.replace("adminGetUser", undefined);
    }
  });

  it("passes the password's state through on the email account only, as two booleans and nothing else of the password", async () => {
    const { world, admin, target } = fixture;
    world.replace("adminGetUser", async () => ({
      user: { id: target.userId, displayName: "T", avatarUrl: null, createdAt: 1, bannedAt: null, publicMetadata: {} },
      accounts: [
        { provider: "email", login: "t@example.test", email: "t@example.test", emailVerified: true, linkedAt: 1, passwordSet: true, passwordDisabled: true, hash: PRIVATE_MARKER },
        { provider: "github", login: target.login, linkedAt: 2, passwordSet: true, passwordDisabled: false },
      ],
      secondFactor: { authenticator: false, backupCodesRemaining: 0 },
    }));
    try {
      const detail = await getJson(world, admin, `/admin/user?userId=${encodeURIComponent(target.userId)}`);
      expect(detail.accounts).toEqual([
        { provider: "email", login: "t@example.test", email: "t@example.test", emailVerified: true, linkedAt: 1, passwordSet: true, passwordDisabled: true },
        { provider: "github", login: target.login, emailVerified: false, linkedAt: 2 },
      ]);
      expect(JSON.stringify(detail)).not.toContain(PRIVATE_MARKER);
    } finally {
      world.replace("adminGetUser", undefined);
    }
  });

  it("returns from adminGetUser the allow-listed fields only, never privateMetadata", async () => {
    const { world, target } = fixture;
    const view = await run(world, (tx) => adminGetUser(tx, target.userId));
    expect(Object.keys(view?.user ?? {}).sort()).toEqual(["avatarUrl", "bannedAt", "createdAt", "displayName", "id", "publicMetadata", "username"]);
    expect(JSON.stringify(view)).not.toContain(PRIVATE_MARKER);
  });

  it("lists a user's live sessions only, each with the four fields and the user agent cut to 256 characters", async () => {
    const { world, admin, target, liveExtra } = fixture;
    const list = await getJson(world, admin, `/admin/user/sessions?userId=${encodeURIComponent(target.userId)}`);
    expect(Object.keys(list).sort()).toEqual(["sessions", "truncated"]);
    const sessions = list.sessions as Record<string, unknown>[];
    expect(sessions.map((session) => session.sessionId).sort()).toEqual([target.sessionId, liveExtra].sort());
    for (const session of sessions) {
      expect(Object.keys(session).sort()).toEqual(["createdAt", "expiresAt", "sessionId", "userAgent"]);
      expect((session.userAgent as string).length).toBeLessThanOrEqual(256);
    }
    expect(list.truncated).toBe(false);
    // A banned user has no live session.
    const banned = await getJson(world, admin, `/admin/user/sessions?userId=${encodeURIComponent((fixture.crowd[1] as Person).userId)}`);
    expect(banned.sessions).toEqual([]);
  });

  it("pages events newest first, 100 at a time, site-wide and per user, naming every user and actor on the page", async () => {
    const { world, admin, crowd } = fixture;
    const allowed = ["actorUserId", "at", "reason", "sessionId", "type", "userId"];
    const first = await getJson(world, admin, "/admin/events");
    expect(Object.keys(first).sort()).toEqual(["events", "nextCursor", "users"]);
    const events = first.events as Record<string, unknown>[];
    expect(events).toHaveLength(100);
    const second = await getJson(world, admin, `/admin/events?cursor=${encodeURIComponent(first.nextCursor as string)}`);
    const all = [...events, ...(second.events as Record<string, unknown>[])];
    for (let i = 1; i < all.length; i += 1) expect((all[i] as { at: number }).at).toBeLessThanOrEqual((all[i - 1] as { at: number }).at);
    const stored = world.adapter.dump("authEvents").sort((a, b) => b.at - a.at || b._creationTime - a._creationTime);
    expect(all.length).toBe(Math.min(200, stored.length));
    for (const event of all) {
      for (const key of Object.keys(event)) expect(allowed).toContain(key);
      expect(typeof event.type).toBe("string");
      expect(typeof event.at).toBe("number");
    }
    for (const page of [first, second]) {
      const names = page.users as Record<string, Record<string, unknown>>;
      const ids = new Set<string>();
      for (const event of page.events as { userId?: string; actorUserId?: string }[]) {
        if (event.userId !== undefined) ids.add(event.userId);
        if (event.actorUserId !== undefined) ids.add(event.actorUserId);
      }
      expect(Object.keys(names).sort()).toEqual([...ids].sort());
      for (const entry of Object.values(names)) {
        for (const key of Object.keys(entry)) expect(["displayName", "login"]).toContain(key);
        expect(typeof entry.displayName).toBe("string");
      }
    }
    expect((first.users as Record<string, { login?: string }>)[admin.userId]?.login).toBe(admin.login);

    const mine = await getJson(world, admin, `/admin/events?userId=${encodeURIComponent((crowd[1] as Person).userId)}`);
    expect((mine.events as { userId: string }[]).every((event) => event.userId === (crowd[1] as Person).userId)).toBe(true);
    expect((mine.events as { type: string }[]).map((event) => event.type)).toEqual(["session_revoked", "user_banned"]);
    expect(mine.nextCursor).toBeNull();
  });

  it("leaves a deleted user out of the users map, and answers their own event list with 404", async () => {
    const { world, admin, crowd } = fixture;
    const gone = crowd[USERS - 1] as Person;
    const before = await getJson(world, admin, "/admin/events");
    expect(Object.keys(before.users as object)).toContain(gone.userId);
    await run(world, (tx) => flows.deleteUserStart(tx, gone.userId, admin.userId));
    const after = await getJson(world, admin, "/admin/events");
    expect((after.events as { userId?: string }[]).some((event) => event.userId === gone.userId)).toBe(true);
    expect(Object.keys(after.users as object)).not.toContain(gone.userId);
    await expectRefusal(await world.send(`/admin/events?userId=${encodeURIComponent(gone.userId)}`, { as: admin }), 404, "not_found");
    await expectRefusal(await world.send(`/admin/user?userId=${encodeURIComponent(gone.userId)}`, { as: admin }), 404, "not_found");
    const list = await getJson(world, admin, `/admin/users?search=${encodeURIComponent(gone.userId)}&searchBy=id`);
    expect(list.users).toEqual([]);
  });

  it("puts nothing on the never-sent list in any admin response", async () => {
    const { world } = fixture;
    const forbiddenNames = [
      "privateMetadata",
      "purgeAt",
      "eventsUntil",
      "currentGeneration",
      "currentNonceHashes",
      "previousNonceHash",
      "nonceHash",
      "providerUserId",
      "revokeReason",
      "lastVerifiedAt",
      "updatedAt",
      "deletedAt",
      "revokedAllAt",
      "addressHash",
      "admins",
      "userIds",
    ];
    const forbiddenValues = [
      PRIVATE_MARKER,
      ...world.adapter.dump("sessions").flatMap((session) => [...session.currentNonceHashes, ...(session.previousNonceHash === undefined ? [] : [session.previousNonceHash])]),
      ...world.adapter.dump("accounts").map((account) => `"${account.providerUserId}"`),
      ...Object.values(world.env).filter((value) => value.length >= 16),
    ];
    expect(world.responses.length).toBeGreaterThan(10);
    for (const response of world.responses) {
      const text = await response.clone().text();
      for (const name of forbiddenNames) expect(text, name).not.toContain(`"${name}"`);
      for (const value of forbiddenValues) expect(text.includes(value)).toBe(false);
    }
  });
});

describe("TST-0093 the admin's event list and the link events", () => {
  it("carries provider and providerUserId on account_linked and account_unlinked, and nothing a row holds beyond the allow-list", async () => {
    const world = await createWorld({ people: ["A", "B"], admins: ["A"] });
    const admin = world.people.A as Person;
    const user = world.people.B as Person;
    await run(world, (tx) => flows.recordEvent(tx, { type: "account_linked", userId: user.userId, provider: "other", providerUserId: "other-501" }));
    world.clock.advance(SECOND);
    await run(world, (tx) => flows.recordEvent(tx, { type: "account_unlinked", userId: user.userId, provider: "other", providerUserId: "other-501" }));
    const page = await getJson(world, admin, `/admin/events?userId=${encodeURIComponent(user.userId)}`);
    const shown = (page.events as Record<string, unknown>[]).filter((event) => event.type === "account_linked" || event.type === "account_unlinked");
    expect(shown.map((event) => Object.keys(event).sort())).toEqual([
      ["at", "provider", "providerUserId", "type", "userId"],
      ["at", "provider", "providerUserId", "type", "userId"],
    ]);
    expect(shown.map((event) => [event.type, event.provider, event.providerUserId])).toEqual([
      ["account_unlinked", "other", "other-501"],
      ["account_linked", "other", "other-501"],
    ]);

    // A private field storage adds to an event row, as a later field might be, still does not leave the route.
    world.replace("adminListEvents", async () => ({
      outcome: "page",
      events: [{ type: "account_linked", at: 1, userId: user.userId, provider: "other", providerUserId: "other-501", privateNote: PRIVATE_MARKER, expiresAt: 2 }],
      users: [],
      nextCursor: null,
    }));
    try {
      const leaky = await getJson(world, admin, "/admin/events");
      expect(Object.keys((leaky.events as object[])[0] as object).sort()).toEqual(["at", "provider", "providerUserId", "type", "userId"]);
      expect(JSON.stringify(leaky)).not.toContain(PRIVATE_MARKER);
      expect(JSON.stringify(leaky)).not.toContain("expiresAt");
    } finally {
      world.replace("adminListEvents", undefined);
    }
  });
});

/** Inserts a user with no account, then each account in turn, a second apart, so linking order is creation order. */
async function userWithAccounts(world: World, label: string, accounts: readonly { provider: string; login: string }[]): Promise<string> {
  const userId = await run(world, (tx) =>
    tx.insert("users", {
      displayName: `${label} name`,
      avatarUrl: null,
      createdAt: tx.now(),
      updatedAt: tx.now(),
      publicMetadata: {},
      privateMetadata: { [PRIVATE_MARKER]: PRIVATE_MARKER },
    }),
  );
  for (const [i, account] of accounts.entries()) {
    world.clock.advance(SECOND);
    await run(world, (tx) =>
      tx.insert("accounts", { userId, provider: account.provider, providerUserId: `${label}-${i}-${PRIVATE_MARKER}`, login: account.login, linkedAt: tx.now() }),
    );
  }
  return userId;
}

/** The entry of `userId` in a list response. */
function entryOf(page: Record<string, unknown>, userId: string): Record<string, unknown> | undefined {
  return (page.users as Record<string, unknown>[]).find((user) => user.id === userId);
}

describe("TST-0088 the admin user list's login, providers and isAdmin", () => {
  it("carries login, providers and isAdmin on a plain page, a banned page and a search result", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    await run(world, (tx) => flows.banUser(tx, C.userId, A.userId));
    const bannedAt = world.adapter.dump("users").find((row) => row._id === C.userId)?.bannedAt;
    const expected = {
      id: C.userId,
      displayName: "C name",
      avatarUrl: "https://avatars.example.com/C.png",
      createdAt: expect.any(Number),
      bannedAt,
      login: C.login,
      providers: ["github"],
      username: null,
      isAdmin: false,
    };
    const plain = await getJson(world, A, "/admin/users");
    const banned = await getJson(world, A, "/admin/users?banned=1");
    const search = await getJson(world, A, `/admin/users?search=${encodeURIComponent(C.userId)}&searchBy=id`);
    const searchBanned = await getJson(world, A, `/admin/users?search=${encodeURIComponent(C.userId)}&searchBy=id&banned=1`);
    for (const page of [plain, banned, search, searchBanned]) expect(entryOf(page, C.userId)).toEqual(expected);
    expect(banned.users).toHaveLength(1);
    expect(search.users).toHaveLength(1);
  });

  it("lists the providers of a user with two accounts at one provider and one at another once each, in linking order, with the first account's login", async () => {
    const world = await createWorld();
    const { A } = world.people;
    const userId = await userWithAccounts(world, "multi", [
      { provider: "gitlab", login: "first-login" },
      { provider: "github", login: "second-login" },
      { provider: "gitlab", login: "third-login" },
    ]);
    const search = await getJson(world, A, `/admin/users?search=${encodeURIComponent(userId)}&searchBy=id`);
    expect(entryOf(search, userId)).toMatchObject({ login: "first-login", providers: ["gitlab", "github"] });
    expect(entryOf(await getJson(world, A, "/admin/users"), userId)).toMatchObject({ login: "first-login", providers: ["gitlab", "github"] });
  });

  it("leaves login out for a user with no account and for one whose account has no login", async () => {
    const world = await createWorld();
    const { A } = world.people;
    const none = await userWithAccounts(world, "none", []);
    const empty = await userWithAccounts(world, "empty", [{ provider: "github", login: "" }]);
    const page = await getJson(world, A, "/admin/users");
    expect(entryOf(page, none)).not.toHaveProperty("login");
    expect(entryOf(page, none)?.providers).toEqual([]);
    expect(entryOf(page, empty)).not.toHaveProperty("login");
    expect(entryOf(page, empty)?.providers).toEqual(["github"]);
  });

  it("sets isAdmin true for a listed admin and false otherwise, and never sends the admins list", async () => {
    const world = await createWorld();
    const { A, B, C, D } = world.people;
    const response = await world.send("/admin/users", { as: A });
    const text = await response.clone().text();
    const page = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(page).sort()).toEqual(["nextCursor", "users"]);
    expect(Object.fromEntries((page.users as { id: string; isAdmin: boolean }[]).map((user) => [user.id, user.isAdmin]))).toEqual({
      [A.userId]: true,
      [B.userId]: false,
      [C.userId]: false,
      [D.userId]: true,
    });
    for (const name of ["admins", "userIds"]) expect(text).not.toContain(`"${name}"`);
    const found = await getJson(world, A, `/admin/users?search=${encodeURIComponent(D.userId)}&searchBy=id`);
    expect(entryOf(found, D.userId)?.isAdmin).toBe(true);
  });

  for (const [name, query] of [
    ["search without searchBy", "search=x"],
    ["searchBy without search", "searchBy=id"],
    ["searchBy=login without search", "searchBy=login"],
    ["searchBy=x", "search=x&searchBy=x"],
    ["searchBy=Email", "search=x%40example.com&searchBy=Email"],
    ["searchBy=all", "search=x&searchBy=all"],
  ] as const) {
    it(`refuses ${name} with 400 invalid_request and no storage read beyond the admin check`, async () => {
      const world = await createWorld();
      const { A } = world.people;
      const before = world.calls.length;
      await expectRefusal(await world.send(`/admin/users?${query}`, { as: A }), 400, "invalid_request");
      expect(world.calls.slice(before).map((call) => call.operation)).toEqual(["checkSession", "hitRateLimit"]);
    });
  }

  for (const [by, text] of [
    ["login", "x"],
    ["email", "x@example.com"],
  ] as const) {
    it(`accepts searchBy=${by} and answers a search with no next page`, async () => {
      const world = await createWorld();
      const { A } = world.people;
      expect(await getJson(world, A, `/admin/users?search=${encodeURIComponent(text)}&searchBy=${by}`)).toEqual({ users: [], nextCursor: null });
    });
  }

  it("finds nobody by searchBy=id with a second spelling of a user's id", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    resolveAliases(world, { "second-spelling-C": C.userId });
    expect(await getJson(world, A, "/admin/users?search=second-spelling-C&searchBy=id")).toEqual({ users: [], nextCursor: null });
    expect(entryOf(await getJson(world, A, `/admin/users?search=${encodeURIComponent(C.userId)}&searchBy=id`), C.userId)?.id).toBe(C.userId);
  });

  it("builds each list entry from an allow-list even when storage adds private fields to the row", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    // email is an allowed field now; the lowercase search forms are not.
    const extra = {
      privateMetadata: { [PRIVATE_MARKER]: PRIVATE_MARKER },
      providerUserId: `leak-${PRIVATE_MARKER}`,
      emailLower: `${PRIVATE_MARKER}@example.com`,
      loginLower: `lower-${PRIVATE_MARKER}`,
      admins: [A.userId],
      updatedAt: 1,
    };
    const entry = { id: C.userId, displayName: "C name", avatarUrl: null, createdAt: 1, bannedAt: null, login: C.login, providers: ["github"], ...extra };
    for (const [outcome, path] of [
      [{ outcome: "page", users: [entry], nextCursor: null }, "/admin/users"],
      [{ outcome: "search", users: [entry], nextCursor: null }, `/admin/users?search=${encodeURIComponent(C.userId)}&searchBy=id`],
    ] as const) {
      world.replace("adminListUsers", async () => outcome);
      const response = await world.send(path, { as: A });
      const text = await response.clone().text();
      const page = (await response.json()) as Record<string, unknown>;
      expect(page.users).toEqual([
        { id: C.userId, displayName: "C name", avatarUrl: null, createdAt: 1, bannedAt: null, login: C.login, providers: ["github"], username: null, isAdmin: false },
      ]);
      expect(text).not.toContain(PRIVATE_MARKER);
      for (const name of Object.keys(extra)) expect(text).not.toContain(`"${name}"`);
    }
    world.replace("adminListUsers", undefined);
  });
});
