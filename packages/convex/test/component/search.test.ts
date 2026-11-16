// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0100 ARC-0045 TST-0097
// TST-0097 on the component under convex-test with transaction limits on: one fixed set of users (sign-ins through
// completeSignIn, a banned one, a deleted one, a user with two matching accounts, an account row written without the
// lowercase forms, a login that looks like an email, more than 100 users on one email) is made on the component and on
// the in-memory adapter, and each search runs as the component's adminListUsers query. Each case checks what the
// search finds and that the component gives the same answer as the in-memory adapter once ids are named by role. Since
// review 14 section 15.2 a search by login or email is a prefix match that pages with a cursor. TST-0220 adds the search
// by username (ARC-0139): a prefix of the stored name in any letter case, read through users.by_username.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { StorageContractAdapter } from "@evo-auth/core/testing";
import { DEFAULT_CLOCK_START, createMemoryAdapter, createMemoryClock } from "@evo-auth/core/testing";
import type { AdminListUsersInput, SignInProfile } from "@evo-auth/core/storage";
import schema from "../../src/component/schema.js";
import { createComponentAdapter } from "./harness.js";
import { hashOf, randomNonce, randomSessionId, subjectOf } from "./helpers.js";

// oxlint-disable-next-line typescript/no-explicit-any
type Any = any;

const SECOND = 1000;
const CROWD = 102;

interface Built {
  readonly adapter: StorageContractAdapter;
  /** Each user id by the role it plays, and the reverse. */
  readonly ids: Readonly<Record<string, string>>;
  readonly roles: ReadonlyMap<string, string>;
}

/** Makes the fixed set of users on `adapter`. */
async function build(adapter: StorageContractAdapter): Promise<Built> {
  const ids: Record<string, string> = {};
  let n = 0;
  const signIn = async (role: string, fields: Partial<SignInProfile> & { readonly login: string }) => {
    n += 1;
    adapter.clock.advance(SECOND);
    const profile: SignInProfile = { provider: "github", providerUserId: `search-${n}`, displayName: `${role} name`, avatarUrl: null, ...fields };
    const result = await adapter.completeSignIn(profile, await subjectOf(profile), "search-agent", null, randomSessionId(), await hashOf(randomNonce()));
    if (result.outcome !== "signed_in") throw new Error(`test setup: sign-in gave ${result.outcome}`);
    ids[role] = result.userId;
    return result.userId;
  };

  const admin = await signIn("admin", { login: "admin" });
  await signIn("ada", { login: "Ada-Lovelace", email: "Ada.Lovelace@Example.COM", emailVerified: true });
  await signIn("shared-1", { login: "shared-login" });
  await signIn("shared-2", { provider: "gitlab", login: "Shared-Login" });
  await signIn("team-1", { login: "team-1", email: "team@example.com" });
  const banned = await signIn("team-2", { login: "team-2", email: "Team@Example.com" });
  await signIn("team-3", { provider: "gitlab", login: "team-3", email: "TEAM@EXAMPLE.COM" });
  await adapter.banUser(banned, admin);
  // Usernames (TST-0220): ada and two team members hold one, the banned one included; the deleted user's is cleared.
  const holds = async (role: string, username: string) => adapter.transact((tx) => tx.patch("users", ids[role] as string, { username }));
  await holds("ada", "ada.l");
  await holds("team-1", "team.one");
  await holds("team-2", "team.two");
  const twin = await signIn("twin", { login: "Twin", email: "twin@example.com" });
  adapter.clock.advance(SECOND);
  await adapter.transact((tx) =>
    tx.insert("accounts", {
      userId: twin,
      provider: "gitlab",
      providerUserId: "twin-2",
      login: "twin",
      linkedAt: tx.now(),
      loginLower: "twin",
      email: "TWIN@example.com",
      emailLower: "twin@example.com",
      emailVerified: true,
    }),
  );
  const gone = await signIn("gone", { login: "gone-user", email: "team@example.com" });
  await holds("gone", "team.gone");
  await adapter.deleteUserStart(gone, admin);
  ids.old = await adapter.transact(async (tx) => {
    const userId = await tx.insert("users", { displayName: "old name", avatarUrl: null, email: "old@example.com", createdAt: tx.now(), updatedAt: tx.now(), publicMetadata: {}, privateMetadata: {} });
    await tx.insert("accounts", { userId, provider: "github", providerUserId: "old-1", login: "old-timer", email: "old@example.com", linkedAt: tx.now() });
    return userId;
  });
  await signIn("login-like-email", { login: "dual@example.com" });
  await signIn("email-holder", { login: "holder", email: "Dual@Example.com" });
  for (let i = 0; i < CROWD; i += 1) await signIn(`crowd-${i}`, { login: `crowd-${i}`, email: "Crowd@Example.com" });
  return { adapter, ids, roles: new Map(Object.entries(ids).map(([role, id]) => [id, role])) };
}

/** A value with every user id replaced by its role and every time made relative to the clock's start. */
function named(built: Built, value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (key, inner: unknown) => {
      if (key === "createdAt" || key === "bannedAt" || key === "linkedAt") return typeof inner === "number" ? inner - DEFAULT_CLOCK_START : inner;
      return typeof inner === "string" ? (built.roles.get(inner) ?? inner) : inner;
    }),
  );
}

let component: Built;
let memory: Built;

beforeAll(async () => {
  component = await build(createComponentAdapter());
  memory = await build(createMemoryAdapter({ clock: createMemoryClock(DEFAULT_CLOCK_START) }) as unknown as StorageContractAdapter);
}, 120_000);

afterAll(() => {
  vi.useRealTimers();
});

type Search = NonNullable<AdminListUsersInput["search"]>;

interface Found {
  users: Record<string, unknown>[];
  /** Whether a next page exists; each adapter's own cursor is in `cursors`, since it names that adapter's row. */
  next: boolean;
  cursors: { component: string | null; memory: string | null };
}

/**
 * Runs one search on both adapters, each from its own cursor; expects the same users and the same next-page answer,
 * and returns them with ids named by role.
 */
async function both(search: Search, banned = false, cursors: Found["cursors"] = { component: null, memory: null }): Promise<Found> {
  const onComponent = (await component.adapter.adminListUsers({ search, banned, cursor: cursors.component })) as Any;
  const inMemory = (await memory.adapter.adminListUsers({ search, banned, cursor: cursors.memory })) as Any;
  expect(onComponent.outcome).toBe("search");
  expect(inMemory.outcome).toBe("search");
  expect(named(component, onComponent.users)).toEqual(named(memory, inMemory.users));
  expect(onComponent.nextCursor === null).toBe(inMemory.nextCursor === null);
  return { users: named(component, onComponent.users) as Record<string, unknown>[], next: onComponent.nextCursor !== null, cursors: { component: onComponent.nextCursor, memory: inMemory.nextCursor } };
}

const none = { users: [], next: false, cursors: { component: null, memory: null } };

const roles = (result: { users: Record<string, unknown>[] }) => result.users.map((user) => user.id);

describe("TST-0097 the admin search by login and by email on the component", () => {
  it("has the indexes accounts.by_loginLower and accounts.by_emailLower in the component's schema", () => {
    const indexes = (schema as Any).tables.accounts.export().indexes as { indexDescriptor: string; fields: string[] }[];
    expect(indexes).toEqual(
      expect.arrayContaining([
        { indexDescriptor: "by_loginLower", fields: ["loginLower"] },
        { indexDescriptor: "by_emailLower", fields: ["emailLower"] },
      ]),
    );
  });

  it("finds a user by exact login and by exact email", async () => {
    expect(roles(await both({ by: "login", text: "Ada-Lovelace" }))).toEqual(["ada"]);
    expect(roles(await both({ by: "email", text: "Ada.Lovelace@Example.COM" }))).toEqual(["ada"]);
  });

  it("finds a login and an email in other letter case", async () => {
    expect(roles(await both({ by: "login", text: "ADA-lovelace" }))).toEqual(["ada"]);
    expect(roles(await both({ by: "email", text: "ada.lovelace@example.com" }))).toEqual(["ada"]);
  });

  it("finds a user by the start of a login or an email, in any letter case", async () => {
    expect(roles(await both({ by: "login", text: "Ada-Love" }))).toEqual(["ada"]);
    expect(roles(await both({ by: "login", text: "aDA" }))).toEqual(["ada"]);
    expect(roles(await both({ by: "email", text: "Ada.Lovelace@Example" }))).toEqual(["ada"]);
    expect(await both({ by: "login", text: "Lovelace" })).toEqual(none);
    expect(await both({ by: "email", text: "Ada.Lovelace@Example.COM.uk" })).toEqual(none);
  });

  it("lists what a prefix finds in the order of the lowercase forms", async () => {
    expect(roles(await both({ by: "login", text: "T" }))).toEqual(["team-1", "team-2", "team-3", "twin"]);
    expect(roles(await both({ by: "login", text: "crowd-1" }))).toEqual(["crowd-1", "crowd-10", "crowd-100", "crowd-101", ...Array.from({ length: 9 }, (_, i) => `crowd-1${i + 1}`)]);
  });

  it("finds every user who shares a login or an email, once each, in the order their accounts were made", async () => {
    expect(roles(await both({ by: "login", text: "shared-login" }))).toEqual(["shared-1", "shared-2"]);
    expect(roles(await both({ by: "email", text: "team@example.com" }))).toEqual(["team-1", "team-2", "team-3"]);
  });

  it("lists a user with two matching accounts once", async () => {
    expect(roles(await both({ by: "login", text: "twin" }))).toEqual(["twin"]);
    expect(roles(await both({ by: "email", text: "TWIN@EXAMPLE.COM" }))).toEqual(["twin"]);
  });

  it("leaves a deleted user out", async () => {
    expect(roles(await both({ by: "login", text: "gone-user" }))).toEqual([]);
    expect(roles(await both({ by: "email", text: "team@example.com" }))).not.toContain("gone");
  });

  it("combines a search with the banned filter by AND", async () => {
    expect(roles(await both({ by: "email", text: "team@example.com" }, true))).toEqual(["team-2"]);
    expect(roles(await both({ by: "login", text: "Ada-Lovelace" }, true))).toEqual([]);
  });

  it("pages more than 100 matches with each adapter's cursor", async () => {
    const first = await both({ by: "email", text: "crowd@example.com" });
    expect(first.next).toBe(true);
    expect(roles(first)).toEqual(Array.from({ length: 100 }, (_, i) => `crowd-${i}`));
    const second = await both({ by: "email", text: "crowd@" }, false, first.cursors);
    expect(second).toEqual({ users: [expect.objectContaining({ id: "crowd-100" }), expect.objectContaining({ id: "crowd-101" })], next: false, cursors: { component: null, memory: null } });
    // A cursor whose account the other search's text does not start is refused, on both.
    for (const built of [component, memory]) {
      const cursor = built === component ? first.cursors.component : first.cursors.memory;
      expect(await built.adapter.adminListUsers({ search: { by: "email", text: "holder" }, banned: false, cursor })).toEqual({ outcome: "invalid_cursor" });
    }
  });

  it("does not find an account row written without the lowercase forms", async () => {
    expect(await both({ by: "login", text: "old-timer" })).toEqual(none);
    expect(await both({ by: "email", text: "old@example.com" })).toEqual(none);
  });

  it("finds by login only what logins hold, and by email only what emails hold", async () => {
    expect(roles(await both({ by: "login", text: "dual@example.com" }))).toEqual(["login-like-email"]);
    expect(roles(await both({ by: "email", text: "dual@example.com" }))).toEqual(["email-holder"]);
    expect(roles(await both({ by: "login", text: "Ada.Lovelace@Example.COM" }))).toEqual([]);
    expect(roles(await both({ by: "email", text: "Ada-Lovelace" }))).toEqual([]);
  });

  it("carries email on the list entry and the detail, absent for a user without one, the same as in memory", async () => {
    const [ada] = (await both({ by: "login", text: "Ada-Lovelace" })).users;
    expect(ada).toEqual({
      id: "ada",
      displayName: "ada name",
      avatarUrl: null,
      email: "Ada.Lovelace@Example.COM",
      createdAt: expect.any(Number),
      bannedAt: null,
      login: "Ada-Lovelace",
      providers: ["github"],
      username: "ada.l",
    });
    const [shared] = (await both({ by: "login", text: "shared-login" })).users;
    expect(shared).not.toHaveProperty("email");
    for (const role of ["ada", "twin", "shared-1"]) {
      const onComponent = named(component, await component.adapter.adminGetUser(component.ids[role] as string));
      expect(onComponent).toEqual(named(memory, await memory.adapter.adminGetUser(memory.ids[role] as string)));
    }
    const twin = named(component, await component.adapter.adminGetUser(component.ids.twin as string)) as Record<string, Any>;
    expect(twin.user.email).toBe("twin@example.com");
    expect(twin.accounts).toEqual([
      { provider: "github", login: "Twin", email: "twin@example.com", emailVerified: false, linkedAt: expect.any(Number) },
      { provider: "gitlab", login: "twin", email: "TWIN@example.com", emailVerified: true, linkedAt: expect.any(Number) },
    ]);
    const none = named(component, await component.adapter.adminGetUser(component.ids["shared-1"] as string)) as Record<string, Any>;
    expect(none.user).not.toHaveProperty("email");
    expect(none.accounts).toEqual([{ provider: "github", login: "shared-login", emailVerified: false, linkedAt: expect.any(Number) }]);
  });

  it("refuses a search by a field the routes do not send, in the component's validator", async () => {
    for (const by of ["all", "Email", "displayName"]) {
      // The validator's own refusal, before the flow's argument check could run.
      await expect(component.adapter.adminListUsers({ search: { by, text: "x" } as Any, banned: false, cursor: null })).rejects.toThrow(/validator/i);
    }
  });
});

describe("TST-0220 the admin search by username on the component", () => {
  it("has the index users.by_username in the component's schema", () => {
    const indexes = (schema as Any).tables.users.export().indexes as { indexDescriptor: string; fields: string[] }[];
    expect(indexes).toEqual(expect.arrayContaining([{ indexDescriptor: "by_username", fields: ["username"] }]));
  });

  it("finds a user by the start of a username in any letter case, in name order, the same as in memory", async () => {
    expect(roles(await both({ by: "username", text: "ada.l" }))).toEqual(["ada"]);
    expect(roles(await both({ by: "username", text: "ADA" }))).toEqual(["ada"]);
    expect(roles(await both({ by: "username", text: "Team." }))).toEqual(["team-1", "team-2"]);
    expect(await both({ by: "username", text: "lovelace" })).toEqual(none);
    expect(await both({ by: "username", text: "Ada-Lovelace" })).toEqual(none);
  });

  it("leaves out a deleted user, whose name deletion cleared, and keeps to the banned filter", async () => {
    expect(await both({ by: "username", text: "team.gone" })).toEqual(none);
    expect(roles(await both({ by: "username", text: "team" }, true))).toEqual(["team-2"]);
  });

  it("carries the username on the list entry and the detail, null for a user without one", async () => {
    const [ada] = (await both({ by: "username", text: "ada" })).users;
    expect(ada?.username).toBe("ada.l");
    const [shared] = (await both({ by: "login", text: "shared-login" })).users;
    expect(shared?.username).toBeNull();
    const detail = named(component, await component.adapter.adminGetUser(component.ids.ada as string)) as Record<string, Any>;
    expect(detail.user.username).toBe("ada.l");
  });
});
