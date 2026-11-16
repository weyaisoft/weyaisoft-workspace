// TST-0216 on core's handler and the in-memory adapter (review 18 section 5, section 11 step 2 and section 12 points 7
// and 11; ARC-0137, ARC-0135, REQ-0202): POST /email/sign-up with a username. The first case is the one the task names
// first: a taken name and a free one give the same start answer, the same storage calls and the same work, so nothing
// before the mailbox is proved says whether a name is taken. Then the early refusals before any bucket counts, the body
// while usernames are off, completion's taken case in both completion routes and both answer shapes, and the edges of
// pendingUsername. Peppers, secrets, addresses and passwords are made up here.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthConfigInput } from "../../src/config/index.js";
import { base64urlEncode, randomBytes } from "../../src/crypto/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { Browser, type World, createWorld, operations } from "../handler/support.js";

const PASSWORD = "a long enough passphrase";

interface SignUpWorld {
  readonly world: World;
  readonly mail: MemorySender;
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function signUpWorld(config: Partial<AuthConfigInput> = {}, usernames = true): Promise<SignUpWorld> {
  const mail = memorySender();
  const world = await createWorld({
    config: {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true, code: false, link: false },
      password: { breachCheck: false },
      usernames: { enabled: usernames },
      ...config,
    },
    env: { EVO_AUTH_PASSWORD_PEPPER: base64urlEncode(randomBytes(32)) },
  });
  return { world, mail };
}

/** A POST with a JSON body from the browser, then the jobs the route scheduled. */
async function send(browser: Browser, path: string, body: unknown): Promise<Response> {
  const response = await browser.send(path, { method: "POST", body: JSON.stringify(body) });
  await browser.world.runJobs();
  return response;
}

/** Gives the user a username straight in storage, so these cases do not depend on the profile route. */
async function holds(world: World, userId: string, username: string): Promise<void> {
  await world.adapter.transact((tx) => tx.patch("users", userId, { username }));
}

function userIdOf(world: World, address: string): string {
  return world.adapter.dump("accounts").find((row) => row.provider === "email" && row.providerUserId === address)?.userId as string;
}

describe("TST-0216: a taken name and a free one answer alike before the mailbox is proved", () => {
  it("POST /email/sign-up with a taken name and with a free one gives the same answer, the same storage calls, the same work and the same email", async () => {
    const sw = await signUpWorld();
    const holder = new Browser(sw.world);
    await send(holder, "/email/sign-up", { email: "holder@example.test", password: PASSWORD });
    expect((await send(holder, "/email/verify", { code: sw.mail.lastTo("holder@example.test")?.code })).status).toBe(200);
    await holds(sw.world, userIdOf(sw.world, "holder@example.test"), "taken.name");

    const derive = vi.spyOn(crypto.subtle, "deriveBits");
    const start = async (address: string, username: string) => {
      const before = sw.world.calls.length;
      const derived = derive.mock.calls.length;
      const answer = await send(new Browser(sw.world), "/email/sign-up", { email: address, password: PASSWORD, username });
      const made = sw.world.calls.slice(before);
      return {
        status: answer.status,
        text: await answer.text(),
        cookies: answer.headers.getSetCookie().map((line) => line.split("=")[0]),
        operations: operations(sw.world).slice(before),
        tx: made.map((call) => call.tx),
        derivations: derive.mock.calls.length - derived,
        message: sw.mail.lastTo(address),
      };
    };
    const taken = await start("second@example.test", "taken.name");
    const free = await start("third@example.test", "free.name");

    expect([taken.status, taken.text]).toEqual([200, JSON.stringify({ sent: true })]);
    expect([free.status, free.text]).toEqual([taken.status, taken.text]);
    expect(free.cookies).toEqual(taken.cookies);
    // The route and the email job make the same calls, and the same reads inside them: nothing looks the name up.
    expect(free.operations).toEqual(taken.operations);
    expect(free.tx).toEqual(taken.tx);
    expect(taken.tx.flat().some((entry) => entry.includes("by_username"))).toBe(false);
    expect(free.derivations).toBe(taken.derivations);
    // Both get the sign-up code, and nothing in the message tells the names apart.
    expect(taken.message?.type).toBe("sign_up");
    expect(free.message?.type).toBe(taken.message?.type);
    expect(JSON.stringify(taken.message)).not.toContain("taken.name");
    expect(JSON.stringify(free.message)).not.toContain("free.name");
  });
});

/** The challenge row of an address's sign-up, or undefined. */
function challengeOf(world: World, address: string) {
  return world.adapter.dump("emailChallenges").find((row) => row.emailLower === address && row.purpose === "sign_up");
}

function usernameOf(world: World, address: string): string | undefined {
  return world.adapter.dump("users").find((row) => row._id === userIdOf(world, address))?.username;
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

describe("TST-0216: the early refusals and the body", () => {
  it("answers username_invalid and username_reserved from the body alone, before any bucket counts, with no storage call", async () => {
    const sw = await signUpWorld({ usernames: { enabled: true, reserved: ["acme"] } });
    for (const [username, reason] of [
      ["ab", "username_invalid"],
      ["a..b", "username_invalid"],
      ["12345", "username_invalid"],
      ["", "username_invalid"],
      [" ada", "username_invalid"],
      ["Ad.Min", "username_reserved"],
      ["ac-me", "username_reserved"],
    ] as const) {
      const before = sw.world.calls.length;
      const answer = await send(new Browser(sw.world), "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username });
      expect([answer.status, await bodyOf(answer)], username).toEqual([400, { error: "invalid_request", reason }]);
      expect(operations(sw.world).slice(before), username).toEqual([]);
    }
    expect(sw.world.adapter.dump("rateLimits")).toEqual([]);
    expect(sw.world.adapter.dump("emailChallenges")).toEqual([]);
  });

  it("checks the address before the name: a bad address with a bad name is email_address", async () => {
    const sw = await signUpWorld();
    const answer = await send(new Browser(sw.world), "/email/sign-up", { email: "not an address", password: PASSWORD, username: "ab" });
    expect(await bodyOf(answer)).toEqual({ error: "invalid_request", reason: "email_address" });
  });

  it("refuses a body that carries username while usernames are off with 400 invalid_request, and writes nothing", async () => {
    const sw = await signUpWorld({}, false);
    for (const username of ["ada.free", "", null]) {
      const before = sw.world.calls.length;
      const answer = await send(new Browser(sw.world), "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username });
      expect([answer.status, await answer.text()]).toEqual([400, JSON.stringify({ error: "invalid_request" })]);
      expect(operations(sw.world).slice(before)).toEqual([]);
    }
    expect(sw.world.adapter.dump("emailChallenges")).toEqual([]);
    // The body without it signs up as before.
    expect((await send(new Browser(sw.world), "/email/sign-up", { email: "ada@example.test", password: PASSWORD })).status).toBe(200);
  });

  it("refuses a username that is not a string, or a member it does not know, with 400 invalid_request", async () => {
    const sw = await signUpWorld();
    for (const body of [
      { email: "ada@example.test", password: PASSWORD, username: null },
      { email: "ada@example.test", password: PASSWORD, username: 7 },
      { email: "ada@example.test", password: PASSWORD, username: "ada", extra: "x" },
    ]) {
      const answer = await send(new Browser(sw.world), "/email/sign-up", body);
      expect([answer.status, await answer.text()]).toEqual([400, JSON.stringify({ error: "invalid_request" })]);
    }
  });

  it("holds the lower-cased name on the challenge, and a body without one holds none", async () => {
    const sw = await signUpWorld();
    await send(new Browser(sw.world), "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username: "Ada.Lovelace" });
    await send(new Browser(sw.world), "/email/sign-up", { email: "bob@example.test", password: PASSWORD });
    expect(challengeOf(sw.world, "ada@example.test")?.pendingUsername).toBe("ada.lovelace");
    expect(challengeOf(sw.world, "bob@example.test")).not.toHaveProperty("pendingUsername");
  });
});

describe("TST-0216: completion sets the name when free and says when it was taken", () => {
  it("/email/verify with a free name: the new user holds it, the answer is the usual one, username_changed is recorded and the challenge is gone", async () => {
    const sw = await signUpWorld();
    const browser = new Browser(sw.world);
    await send(browser, "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username: "Ada" });
    const verified = await send(browser, "/email/verify", { code: sw.mail.lastTo("ada@example.test")?.code });
    expect(verified.status).toBe(200);
    expect(Object.keys(await bodyOf(verified)).sort()).toEqual(["accessToken", "expiresAt"]);
    expect(usernameOf(sw.world, "ada@example.test")).toBe("ada");
    expect(challengeOf(sw.world, "ada@example.test")).toBeUndefined();
    const userId = userIdOf(sw.world, "ada@example.test");
    const types = sw.world.adapter.dump("authEvents").filter((row) => row.userId === userId).map((row) => row.type);
    expect(types).toEqual(expect.arrayContaining(["sign_up", "password_set", "username_changed"]));
    // And the name signs in.
    expect((await send(new Browser(sw.world), "/username/sign-in", { username: "ada", password: PASSWORD })).status).toBe(200);
  });

  it("/email/verify with a taken name: the account is made without it, the person is signed in, and the answer carries usernameTaken", async () => {
    const sw = await signUpWorld();
    const holder = new Browser(sw.world);
    await send(holder, "/email/sign-up", { email: "holder@example.test", password: PASSWORD, username: "ada" });
    await send(holder, "/email/verify", { code: sw.mail.lastTo("holder@example.test")?.code });
    const browser = new Browser(sw.world);
    await send(browser, "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username: "ada" });
    const verified = await send(browser, "/email/verify", { code: sw.mail.lastTo("ada@example.test")?.code });
    expect(verified.status).toBe(200);
    const body = await bodyOf(verified);
    expect(Object.keys(body).sort()).toEqual(["accessToken", "expiresAt", "usernameTaken"]);
    expect(body.usernameTaken).toBe(true);
    expect(browser.accessToken().length).toBeGreaterThan(0);
    expect(usernameOf(sw.world, "ada@example.test")).toBeUndefined();
    expect(usernameOf(sw.world, "holder@example.test")).toBe("ada");
    expect(challengeOf(sw.world, "ada@example.test")).toBeUndefined();
    const userId = userIdOf(sw.world, "ada@example.test");
    const types = sw.world.adapter.dump("authEvents").filter((row) => row.userId === userId).map((row) => row.type);
    expect(types).not.toContain("username_changed");
    // The account and its password are there: the address signs in.
    expect((await send(new Browser(sw.world), "/email/sign-in/password", { email: "ada@example.test", password: PASSWORD })).status).toBe(200);
  });

  it("/email/verify-link sets a free name and answers usernameTaken for a taken one, in the browser that asked", async () => {
    const sw = await signUpWorld({ emailAuth: { password: true, signUp: true, code: false, link: true } });
    const tokenOf = (address: string) => new URL(sw.mail.lastTo(address)?.url as string).searchParams.get("evo_email_link") as string;
    const first = new Browser(sw.world);
    await send(first, "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username: "ada" });
    const freeAnswer = await send(first, "/email/verify-link", { token: tokenOf("ada@example.test") });
    expect(freeAnswer.status).toBe(200);
    expect(Object.keys(await bodyOf(freeAnswer)).sort()).toEqual(["accessToken", "expiresAt"]);
    expect(usernameOf(sw.world, "ada@example.test")).toBe("ada");

    const second = new Browser(sw.world);
    await send(second, "/email/sign-up", { email: "bob@example.test", password: PASSWORD, username: "ADA" });
    const takenAnswer = await send(second, "/email/verify-link", { token: tokenOf("bob@example.test") });
    expect(takenAnswer.status).toBe(200);
    expect(Object.keys(await bodyOf(takenAnswer)).sort()).toEqual(["accessToken", "expiresAt", "usernameTaken"]);
    expect(usernameOf(sw.world, "bob@example.test")).toBeUndefined();
  });

  it("two completions racing for one name leave one holder, one usernameTaken and two accounts", async () => {
    const sw = await signUpWorld();
    const a = new Browser(sw.world);
    const b = new Browser(sw.world);
    await send(a, "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username: "same.name" });
    await send(b, "/email/sign-up", { email: "bob@example.test", password: PASSWORD, username: "same.name" });
    const [first, second] = await Promise.all([
      a.send("/email/verify", { method: "POST", body: JSON.stringify({ code: sw.mail.lastTo("ada@example.test")?.code }) }),
      b.send("/email/verify", { method: "POST", body: JSON.stringify({ code: sw.mail.lastTo("bob@example.test")?.code }) }),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    const flags = [(await bodyOf(first)).usernameTaken, (await bodyOf(second)).usernameTaken];
    expect(flags.filter((flag) => flag === true)).toHaveLength(1);
    expect(sw.world.adapter.dump("users").filter((row) => row.username === "same.name")).toHaveLength(1);
    expect(userIdOf(sw.world, "ada@example.test")).toBeDefined();
    expect(userIdOf(sw.world, "bob@example.test")).toBeDefined();
  });

  it("a profile change racing a completion: whichever writes first holds the name, and the other is told", async () => {
    const sw = await signUpWorld();
    const ada = new Browser(sw.world);
    await send(ada, "/email/sign-up", { email: "ada@example.test", password: PASSWORD });
    await send(ada, "/email/verify", { code: sw.mail.lastTo("ada@example.test")?.code });
    const bob = new Browser(sw.world);
    await send(bob, "/email/sign-up", { email: "bob@example.test", password: PASSWORD, username: "wanted" });
    // The profile writes first: the completion is told.
    const set = await ada.send("/account/username", { method: "POST", body: JSON.stringify({ username: "wanted" }), bearer: ada.accessToken() });
    expect(await bodyOf(set)).toEqual({ username: "wanted" });
    const completed = await send(bob, "/email/verify", { code: sw.mail.lastTo("bob@example.test")?.code });
    expect(await bodyOf(completed)).toMatchObject({ usernameTaken: true });
    // The completion writes first: the profile is told.
    const cy = new Browser(sw.world);
    await send(cy, "/email/sign-up", { email: "cy@example.test", password: PASSWORD, username: "other" });
    expect(Object.keys(await bodyOf(await send(cy, "/email/verify", { code: sw.mail.lastTo("cy@example.test")?.code })))).not.toContain("usernameTaken");
    const late = await bob.send("/account/username", { method: "POST", body: JSON.stringify({ username: "other" }), bearer: bob.accessToken() });
    expect(await bodyOf(late)).toEqual({ error: "invalid_request", reason: "username_taken" });
    expect(sw.world.adapter.dump("users").filter((row) => row.username === "other")).toHaveLength(1);
  });
});

describe("TST-0216: the edges of pendingUsername", () => {
  it("an expired challenge sets nothing: its code is refused and no user holds the name", async () => {
    const sw = await signUpWorld();
    const browser = new Browser(sw.world);
    await send(browser, "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username: "ada" });
    sw.world.clock.advance(601_000);
    const answer = await send(browser, "/email/verify", { code: sw.mail.lastTo("ada@example.test")?.code });
    expect(answer.status).toBe(400);
    expect(sw.world.adapter.dump("users").some((row) => row.username === "ada")).toBe(false);
  });

  it("a challenge for an address that already has an account never sets a name", async () => {
    const sw = await signUpWorld();
    const owner = new Browser(sw.world);
    await send(owner, "/email/sign-up", { email: "ada@example.test", password: PASSWORD });
    await send(owner, "/email/verify", { code: sw.mail.lastTo("ada@example.test")?.code });
    const again = new Browser(sw.world);
    expect((await send(again, "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username: "squatter" })).status).toBe(200);
    // The job sent the existing-account notice and deleted the row, so no code completes it.
    expect(sw.mail.lastTo("ada@example.test")?.type).toBe("existing_account_notice");
    expect(challengeOf(sw.world, "ada@example.test")).toBeUndefined();
    expect((await send(again, "/email/verify", { code: "123456" })).status).toBe(400);
    expect(sw.world.adapter.dump("users").some((row) => row.username === "squatter")).toBe(false);
  });

  it("the same address twice: the name goes with whichever challenge completes", async () => {
    const sw = await signUpWorld();
    const first = new Browser(sw.world);
    const second = new Browser(sw.world);
    await send(first, "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username: "first.name" });
    await send(second, "/email/sign-up", { email: "ada@example.test", password: PASSWORD, username: "second.name" });
    expect((await send(second, "/email/verify", { code: sw.mail.lastTo("ada@example.test")?.code })).status).toBe(200);
    expect(usernameOf(sw.world, "ada@example.test")).toBe("second.name");
  });

  it("a code sign-in carries no username: its route refuses the member, and a code sign-up makes a user with no name", async () => {
    const sw = await signUpWorld({ emailAuth: { password: true, signUp: true, code: true, link: false } });
    const answer = await send(new Browser(sw.world), "/email/sign-in/code", { email: "ada@example.test", username: "ada" });
    expect([answer.status, await answer.text()]).toEqual([400, JSON.stringify({ error: "invalid_request" })]);
    const browser = new Browser(sw.world);
    await send(browser, "/email/sign-in/code", { email: "ada@example.test" });
    expect(sw.world.adapter.dump("emailChallenges").every((row) => row.pendingUsername === undefined)).toBe(true);
    expect((await send(browser, "/email/verify", { code: sw.mail.lastTo("ada@example.test")?.code })).status).toBe(200);
    expect(usernameOf(sw.world, "ada@example.test")).toBeUndefined();
  });
});
