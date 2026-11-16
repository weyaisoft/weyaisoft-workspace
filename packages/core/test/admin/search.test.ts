// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0100 REQ-0102 ARC-0045 ARC-0046 TST-0097
// TST-0097 on the in-memory adapter, through the admin routes: the search by login and by email, a prefix match since
// review 14 section 15.2. Users sign in through completeSignIn, so the lowercase forms are the ones sign-in writes. A
// search finds a login or email by its start in any letter case, in the order of the lowercase forms; a value several
// users share finds each of them once, in the order of their first matching account; a deleted user is left out; the
// banned filter combines by AND; more than 100 matches page with the cursor, and a cursor from another search is
// refused; an account row written without the lowercase forms is not found; each field finds only what it holds. email is on the list entry and the user detail, absent when there is none, built from the allow-lists, and no
// route that acts on a user takes one from a search.

import { beforeAll, describe, expect, it } from "vitest";
import { newNonce, newSessionId, nonceHash } from "../../src/crypto/index.js";
import { accountSubject } from "../../src/ratelimit/index.js";
import { flows, type SignInProfile } from "../../src/storage/index.js";
import { prefixRange, searchForm } from "../../src/storage/records.js";
import { PRIVATE_MARKER, SECOND, type Person, type World, body, createWorld, expectRefusal, records, reverified, run } from "./support.js";

async function getJson(world: World, admin: Person, path: string): Promise<Record<string, unknown>> {
  const response = await world.send(path, { as: admin });
  expect(response.status, path).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

let profiles = 0;

/** Signs a new account in through completeSignIn, a second after the last; returns the user id. */
async function signIn(world: World, fields: Partial<SignInProfile> & { readonly login: string }): Promise<string> {
  profiles += 1;
  world.clock.advance(SECOND);
  const profile: SignInProfile = {
    provider: "github",
    providerUserId: `search-${profiles}`,
    displayName: `${fields.login} name`,
    avatarUrl: null,
    ...fields,
  };
  const subject = await accountSubject(profile.provider, profile.providerUserId);
  const hash = await nonceHash(newNonce());
  const result = await run(world, (tx) => flows.completeSignIn(tx, profile, subject, "search-agent", null, newSessionId(), hash));
  if (result.outcome !== "signed_in") throw new Error(`test setup: sign-in gave ${result.outcome}`);
  return result.userId;
}

/** Adds an account to an existing user, with the lowercase forms sign-in writes, as linking a second account would. */
async function addAccount(world: World, userId: string, provider: string, login: string, email?: string): Promise<void> {
  world.clock.advance(SECOND);
  profiles += 1;
  await run(world, (tx) =>
    tx.insert("accounts", {
      userId,
      provider,
      providerUserId: `linked-${profiles}`,
      login,
      linkedAt: tx.now(),
      loginLower: searchForm(login),
      ...(email === undefined ? {} : { email, emailLower: searchForm(email), emailVerified: true }),
    }),
  );
}

interface Fixture {
  readonly world: World;
  readonly admin: Person;
  readonly ada: string;
  readonly sharedLogin: readonly string[];
  readonly sharedEmail: readonly string[];
  readonly twin: string;
  readonly gone: string;
  readonly old: string;
  readonly loginLikeEmail: string;
  readonly emailHolder: string;
}

let fixture: Fixture;

const search = (by: string, text: string, banned = false) => `/admin/users?search=${encodeURIComponent(text)}&searchBy=${by}${banned ? "&banned=1" : ""}`;
const ids = (page: Record<string, unknown>) => (page.users as { id: string }[]).map((user) => user.id);

beforeAll(async () => {
  const world = await createWorld();
  const admin = world.people.A as Person;
  const ada = await signIn(world, { login: "Ada-Lovelace", email: "Ada.Lovelace@Example.COM", emailVerified: true });
  // One login at two providers, so two accounts and two users.
  const sharedLogin = [await signIn(world, { login: "shared-login" }), await signIn(world, { provider: "gitlab", login: "Shared-Login" })];
  // One email on three users, one of whom is banned.
  const sharedEmail = [
    await signIn(world, { login: "team-1", email: "team@example.com" }),
    await signIn(world, { login: "team-2", email: "Team@Example.com" }),
    await signIn(world, { provider: "gitlab", login: "team-3", email: "TEAM@EXAMPLE.COM" }),
  ];
  await run(world, (tx) => flows.banUser(tx, sharedEmail[1] as string, admin.userId));
  // A user with two accounts that both carry the same login and email.
  const twin = await signIn(world, { login: "Twin", email: "twin@example.com" });
  await addAccount(world, twin, "gitlab", "twin", "TWIN@example.com");
  // A deleted user whose account still holds the shared email.
  const gone = await signIn(world, { login: "gone-user", email: "team@example.com" });
  await run(world, (tx) => flows.deleteUserStart(tx, gone, admin.userId));
  // An account row written before the lowercase forms existed.
  const old = await run(world, async (tx) => {
    const userId = await tx.insert("users", {
      displayName: "Old name",
      avatarUrl: null,
      email: "old@example.com",
      createdAt: tx.now(),
      updatedAt: tx.now(),
      publicMetadata: {},
      privateMetadata: {},
    });
    await tx.insert("accounts", { userId, provider: "github", providerUserId: "old-1", login: "old-timer", email: "old@example.com", linkedAt: tx.now() });
    return userId;
  });
  // A login that looks like an email, and that email on someone else.
  const loginLikeEmail = await signIn(world, { login: "dual@example.com" });
  const emailHolder = await signIn(world, { login: "holder", email: "Dual@Example.com" });
  fixture = { world, admin, ada, sharedLogin, sharedEmail, twin, gone, old, loginLikeEmail, emailHolder };
}, 60_000);

describe("TST-0097 the admin search by login and by email, in memory", () => {
  it("finds a user by their exact login", async () => {
    const { world, admin, ada } = fixture;
    const page = await getJson(world, admin, search("login", "Ada-Lovelace"));
    expect(page).toEqual({ users: [expect.objectContaining({ id: ada, login: "Ada-Lovelace" })], nextCursor: null });
  });

  it("finds a user by their exact email", async () => {
    const { world, admin, ada } = fixture;
    expect(ids(await getJson(world, admin, search("email", "Ada.Lovelace@Example.COM")))).toEqual([ada]);
  });

  it("finds a login in another letter case", async () => {
    const { world, admin, ada } = fixture;
    expect(ids(await getJson(world, admin, search("login", "ada-lovelace")))).toEqual([ada]);
    expect(ids(await getJson(world, admin, search("login", "ADA-LOVELACE")))).toEqual([ada]);
  });

  it("finds an email in another letter case", async () => {
    const { world, admin, ada } = fixture;
    expect(ids(await getJson(world, admin, search("email", "ada.lovelace@example.com")))).toEqual([ada]);
    expect(ids(await getJson(world, admin, search("email", "ADA.LOVELACE@EXAMPLE.COM")))).toEqual([ada]);
  });

  it("finds a user by the start of their login or email, in any letter case", async () => {
    const { world, admin, ada } = fixture;
    for (const [by, text] of [
      ["login", "Ada-Love"],
      ["login", "ada"],
      ["login", "aDA-l"],
      ["email", "Ada.Lovelace@Example"],
      ["email", "ada.lovelace@"],
      ["email", "ADA"],
    ] as const) {
      expect(ids(await getJson(world, admin, search(by, text))), `${by} ${text}`).toEqual([ada]);
    }
  });

  it("finds nobody by text from the middle of a login or email, or text that runs past its end", async () => {
    const { world, admin } = fixture;
    for (const [by, text] of [
      ["login", "Lovelace"],
      ["login", "Ada-Lovelace-II"],
      ["email", "example.com"],
      ["email", "Ada.Lovelace@Example.COM.uk"],
    ] as const) {
      expect(await getJson(world, admin, search(by, text)), `${by} ${text}`).toEqual({ users: [], nextCursor: null });
    }
  });

  it("lists what a short prefix finds in the order of the lowercase logins", async () => {
    const { world, admin, sharedEmail, twin } = fixture;
    // team-1, team-2 (banned, still listed without the filter), team-3, then Twin and twin, one user.
    expect(ids(await getJson(world, admin, search("login", "T")))).toEqual([...sharedEmail, twin]);
    expect(ids(await getJson(world, admin, search("login", "te")))).toEqual(sharedEmail);
  });

  it("finds every user who shares a login, once each, in the order their accounts were made", async () => {
    const { world, admin, sharedLogin } = fixture;
    expect(ids(await getJson(world, admin, search("login", "SHARED-login")))).toEqual(sharedLogin);
  });

  it("finds every user who shares an email, once each, in the order their accounts were made", async () => {
    const { world, admin, sharedEmail } = fixture;
    expect(ids(await getJson(world, admin, search("email", "team@example.com")))).toEqual(sharedEmail);
  });

  it("lists a user with two matching accounts once", async () => {
    const { world, admin, twin } = fixture;
    expect(ids(await getJson(world, admin, search("login", "twin")))).toEqual([twin]);
    expect(ids(await getJson(world, admin, search("email", "twin@EXAMPLE.com")))).toEqual([twin]);
  });

  it("leaves a deleted user out", async () => {
    const { world, admin, gone, sharedEmail } = fixture;
    const found = ids(await getJson(world, admin, search("email", "team@example.com")));
    expect(found).not.toContain(gone);
    expect(found).toEqual(sharedEmail);
    expect(await getJson(world, admin, search("login", "gone-user"))).toEqual({ users: [], nextCursor: null });
  });

  it("combines a search with banned=1 by AND", async () => {
    const { world, admin, sharedEmail, ada } = fixture;
    expect(ids(await getJson(world, admin, search("email", "team@example.com", true)))).toEqual([sharedEmail[1]]);
    expect(ids(await getJson(world, admin, search("login", "team-2", true)))).toEqual([sharedEmail[1]]);
    expect(ids(await getJson(world, admin, search("login", "Ada-Lovelace", true)))).toEqual([]);
    expect(ids(await getJson(world, admin, search("email", "ada.lovelace@example.com", true)))).not.toContain(ada);
  });

  it("does not find an account row written without the lowercase forms", async () => {
    const { world, admin, old } = fixture;
    expect(await getJson(world, admin, search("login", "old-timer"))).toEqual({ users: [], nextCursor: null });
    expect(await getJson(world, admin, search("email", "old@example.com"))).toEqual({ users: [], nextCursor: null });
    // The user is still there, by id.
    expect(ids(await getJson(world, admin, search("id", old)))).toEqual([old]);
  });

  it("finds by searchBy=login only what logins hold, and by searchBy=email only what emails hold", async () => {
    const { world, admin, loginLikeEmail, emailHolder, ada } = fixture;
    expect(ids(await getJson(world, admin, search("login", "dual@example.com")))).toEqual([loginLikeEmail]);
    expect(ids(await getJson(world, admin, search("email", "dual@example.com")))).toEqual([emailHolder]);
    // An email given to searchBy=login, and a login given to searchBy=email, find nobody.
    expect(ids(await getJson(world, admin, search("login", "Ada.Lovelace@Example.COM")))).toEqual([]);
    expect(ids(await getJson(world, admin, search("email", "Ada-Lovelace")))).toEqual([]);
    expect(ids(await getJson(world, admin, search("id", "Ada-Lovelace")))).toEqual([]);
    expect(ids(await getJson(world, admin, search("login", ada)))).toEqual([]);
  });

  it("carries email on the list entry, and leaves it out for a user without one", async () => {
    const { world, admin, ada, sharedLogin } = fixture;
    const [withEmail] = (await getJson(world, admin, search("login", "Ada-Lovelace"))).users as Record<string, unknown>[];
    expect(withEmail).toEqual({
      id: ada,
      displayName: "Ada-Lovelace name",
      avatarUrl: null,
      email: "Ada.Lovelace@Example.COM",
      createdAt: expect.any(Number),
      bannedAt: null,
      login: "Ada-Lovelace",
      providers: ["github"],
      username: null,
      isAdmin: false,
    });
    const [without] = (await getJson(world, admin, search("id", sharedLogin[0] as string))).users as Record<string, unknown>[];
    expect(without).not.toHaveProperty("email");
    // The plain page carries it too.
    const plain = (await getJson(world, admin, "/admin/users")).users as Record<string, unknown>[];
    expect(plain.find((user) => user.id === ada)?.email).toBe("Ada.Lovelace@Example.COM");
    expect(plain.find((user) => user.id === sharedLogin[0])).not.toHaveProperty("email");
  });

  it("carries the user's email and each account's email and emailVerified on user detail, and leaves email out when there is none", async () => {
    const { world, admin, ada, twin, sharedLogin } = fixture;
    const detail = await getJson(world, admin, `/admin/user?userId=${encodeURIComponent(ada)}`);
    expect((detail.user as Record<string, unknown>).email).toBe("Ada.Lovelace@Example.COM");
    expect(detail.accounts).toEqual([{ provider: "github", login: "Ada-Lovelace", email: "Ada.Lovelace@Example.COM", emailVerified: true, linkedAt: expect.any(Number) }]);
    const twins = await getJson(world, admin, `/admin/user?userId=${encodeURIComponent(twin)}`);
    expect(twins.accounts).toEqual([
      { provider: "github", login: "Twin", email: "twin@example.com", emailVerified: false, linkedAt: expect.any(Number) },
      { provider: "gitlab", login: "twin", email: "TWIN@example.com", emailVerified: true, linkedAt: expect.any(Number) },
    ]);
    const none = await getJson(world, admin, `/admin/user?userId=${encodeURIComponent(sharedLogin[0] as string)}`);
    expect(none.user).not.toHaveProperty("email");
    expect(none.accounts).toEqual([{ provider: "github", login: "shared-login", emailVerified: false, linkedAt: expect.any(Number) }]);
  });

  it("sends no lowercase form and no provider user id in any search, list or detail response", async () => {
    const { world } = fixture;
    const providerUserIds = world.adapter.dump("accounts").map((account) => `"${account.providerUserId}"`);
    expect(world.responses.length).toBeGreaterThan(10);
    for (const response of world.responses) {
      const text = await response.clone().text();
      for (const name of ["loginLower", "emailLower", "providerUserId", "privateMetadata"]) expect(text, name).not.toContain(`"${name}"`);
      for (const value of providerUserIds) expect(text.includes(value)).toBe(false);
    }
  });
});

describe("prefixRange, the one bound every adapter is handed", () => {
  it("runs from the lowercase term to the term with its last character moved on by one code point", () => {
    expect(prefixRange("Mar")).toEqual({ gte: "mar", lt: "mas" });
    expect(prefixRange("ZOË")).toEqual({ gte: "zoë", lt: "zoì" });
    expect(prefixRange("a@")).toEqual({ gte: "a@", lt: "aA" });
    // A character outside the BMP moves on as one code point, never as half of a surrogate pair.
    expect(prefixRange("a\u{1F600}")).toEqual({ gte: "a\u{1F600}", lt: "a\u{1F601}" });
    expect(prefixRange("a\uFFFF")).toEqual({ gte: "a\uFFFF", lt: "a\u{10000}" });
    expect(prefixRange("a\uD7FF")).toEqual({ gte: "a\uD7FF", lt: "a\uE000" });
  });

  it("drops a last character that has no next one, and gives no upper bound when none is left", () => {
    expect(prefixRange("ab\u{10FFFF}")).toEqual({ gte: "ab\u{10FFFF}", lt: "ac" });
    expect(prefixRange("\u{10FFFF}\u{10FFFF}")).toEqual({ gte: "\u{10FFFF}\u{10FFFF}" });
  });
});

describe("TST-0097 the allow-lists hold whatever storage hands back", () => {
  it("copies email into a list entry and keeps loginLower, emailLower and a private field out", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    const extra = { loginLower: `lower-${PRIVATE_MARKER}`, emailLower: `${PRIVATE_MARKER}@lower.example`, providerUserId: `leak-${PRIVATE_MARKER}`, secretField: PRIVATE_MARKER };
    const entry = { id: C.userId, displayName: "C name", avatarUrl: null, email: "C@Example.com", createdAt: 1, bannedAt: null, login: C.login, providers: ["github"], ...extra };
    world.replace("adminListUsers", async () => ({ outcome: "search", users: [entry], nextCursor: null }));
    for (const path of [search("login", C.login), search("email", "c@example.com")]) {
      const response = await world.send(path, { as: A });
      const text = await response.clone().text();
      expect(((await response.json()) as { users: unknown[] }).users).toEqual([
        { id: C.userId, displayName: "C name", avatarUrl: null, email: "C@Example.com", createdAt: 1, bannedAt: null, login: C.login, providers: ["github"], username: null, isAdmin: false },
      ]);
      expect(text).not.toContain(PRIVATE_MARKER);
      for (const name of Object.keys(extra)) expect(text).not.toContain(`"${name}"`);
    }
  });

  it("copies the user's and the accounts' email fields into user detail and keeps loginLower, emailLower and a private field out", async () => {
    const world = await createWorld();
    const { A, C } = world.people;
    world.replace("adminGetUser", async () => ({
      user: { id: C.userId, displayName: "C name", avatarUrl: null, email: "C@Example.com", emailLower: `${PRIVATE_MARKER}@x`, createdAt: 1, bannedAt: null, publicMetadata: {}, secretField: PRIVATE_MARKER },
      accounts: [
        {
          provider: "github",
          login: C.login,
          email: "C@Example.com",
          emailVerified: "yes",
          linkedAt: 1,
          loginLower: `lower-${PRIVATE_MARKER}`,
          emailLower: `${PRIVATE_MARKER}@lower.example`,
          providerUserId: `leak-${PRIVATE_MARKER}`,
          userId: C.userId,
        },
      ],
      secondFactor: { authenticator: false, backupCodesRemaining: 0 },
    }));
    const response = await world.send(`/admin/user?userId=${encodeURIComponent(C.userId)}`, { as: A });
    const text = await response.clone().text();
    const detail = (await response.json()) as Record<string, unknown>;
    expect(detail.user).toEqual({ id: C.userId, displayName: "C name", avatarUrl: null, email: "C@Example.com", createdAt: 1, bannedAt: null, publicMetadata: {}, username: null });
    // emailVerified is true only for the boolean true, whatever storage gave.
    expect(detail.accounts).toEqual([{ provider: "github", login: C.login, email: "C@Example.com", emailVerified: false, linkedAt: 1 }]);
    expect(text).not.toContain(PRIVATE_MARKER);
    for (const name of ["loginLower", "emailLower", "providerUserId", "secretField", "userId"]) expect(text).not.toContain(`"${name}"`);
  });
});

describe("TST-0097 a search's result is shown and never acted on", () => {
  it("pages more than 100 matches with the cursor, and refuses a cursor from another search", async () => {
    const world = await createWorld({ people: ["A"], admins: ["A"] });
    const { A } = world.people;
    const made: string[] = [];
    for (let i = 0; i < 102; i += 1) made.push(await signIn(world, { login: `crowd-${i}`, email: "Crowd@Example.com" }));
    const first = await getJson(world, A, search("email", "crowd@"));
    expect(ids(first)).toEqual(made.slice(0, 100));
    expect(first.nextCursor).toEqual(expect.any(String));
    const cursor = encodeURIComponent(first.nextCursor as string);
    const second = await getJson(world, A, `${search("email", "crowd@")}&cursor=${cursor}`);
    expect(second).toEqual({ users: [expect.objectContaining({ id: made[100] }), expect.objectContaining({ id: made[101] })], nextCursor: null });
    // The cursor's account is not one "holder" starts; the plain list and a search by id take no search cursor.
    await expectRefusal(await world.send(`${search("email", "holder")}&cursor=${cursor}`, { as: A }), 400, "invalid_request");
    await expectRefusal(await world.send(`/admin/users?cursor=${cursor}`, { as: A }), 400, "invalid_request");
    await expectRefusal(await world.send(`${search("id", made[0] as string)}&cursor=${cursor}`, { as: A }), 400, "invalid_request");
    // Exactly 100 is one page.
    const exact = await createWorld({ people: ["A"], admins: ["A"] });
    for (let i = 0; i < 100; i += 1) await signIn(exact, { login: "same-login", provider: `p${i}` });
    const full = await getJson(exact, exact.people.A as Person, search("login", "same"));
    expect(full.nextCursor).toBeNull();
    expect(ids(full)).toHaveLength(100);
  }, 60_000);

  it("acts on a user named by their stored id only: an email or a login in userId is 404 and changes nothing", async () => {
    const world = await createWorld();
    const { A } = world.people;
    const target = await signIn(world, { login: "Target-Login", email: "target@example.com" });
    await reverified(world, A);
    const before = records(world);
    for (const name of ["target@example.com", "Target-Login", "target-login"]) {
      for (const path of ["/admin/user/ban", "/admin/user/delete", "/admin/sessions/revoke-all"]) {
        await expectRefusal(await world.send(path, { method: "POST", as: A, body: body(name) }), 404, "not_found");
      }
      await expectRefusal(await world.send(`/admin/user?userId=${encodeURIComponent(name)}`, { as: A }), 404, "not_found");
    }
    expect(records(world)).toBe(before);
    // By the stored id it works.
    const response = await world.send("/admin/user/ban", { method: "POST", as: A, body: body(target) });
    expect(response.status).toBe(200);
  });
});
