// TST-0212 on core's handler and the in-memory adapter (review 18 sections 5, 6 and 8, section 12 points 3, 5 and 6;
// ARC-0138): POST /account/username and GET /me's username. The first name needs no reverification; a change and a
// removal need a recent one and leave it as it was; a held name is released by a user with no email account; each
// refusal's reason; the old name free at once; the username_change bucket counting every attempt; the body; and
// username_changed once per change, never for a no-op and never with a name. Peppers and passwords are made up here.

import { describe, expect, it } from "vitest";
import type { AuthConfigInput } from "../../src/config/index.js";
import { base64urlEncode, randomBytes } from "../../src/crypto/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { Browser, type World, createWorld, signInThrough } from "../handler/support.js";

const PASSWORD = "a long enough passphrase";

async function usernameWorld(config: Partial<AuthConfigInput> = {}): Promise<{ world: World; mail: MemorySender }> {
  const mail = memorySender();
  const world = await createWorld({
    config: {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true, code: false, link: false },
      password: { breachCheck: false },
      usernames: { enabled: true, reserved: ["fernhill"] },
      ...config,
    },
    env: { EVO_AUTH_PASSWORD_PEPPER: base64urlEncode(randomBytes(32)) },
  });
  return { world, mail };
}

async function send(browser: Browser, path: string, body: unknown, bearer?: string): Promise<Response> {
  const response = await browser.send(path, { method: "POST", body: JSON.stringify(body), ...(bearer === undefined ? {} : { bearer }) });
  await browser.world.runJobs();
  return response;
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

async function signUp(world: World, mail: MemorySender, address: string): Promise<{ browser: Browser; userId: string }> {
  const browser = new Browser(world);
  expect((await send(browser, "/email/sign-up", { email: address, password: PASSWORD })).status).toBe(200);
  expect((await send(browser, "/email/verify", { code: mail.lastTo(address)?.code })).status).toBe(200);
  return { browser, userId: world.adapter.dump("accounts").find((row) => row.providerUserId === address)?.userId as string };
}

function sessionIdOf(browser: Browser): string {
  return JSON.parse(atob(browser.accessToken().split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/") as string)).sid as string;
}

/** Marks the browser's session as just reverified, as any confirm-identity route would. */
async function reverified(world: World, browser: Browser): Promise<void> {
  const row = world.adapter.dump("sessions").find((session) => session.sessionId === sessionIdOf(browser));
  await world.adapter.transact((tx) => tx.patch("sessions", row?._id as string, { lastVerifiedAt: tx.now() }));
}

const setName = (browser: Browser, username: unknown) => send(browser, "/account/username", { username }, browser.accessToken());
const usernameOf = (world: World, userId: string) => world.adapter.dump("users").find((row) => row._id === userId)?.username;
const changedEvents = (world: World, userId: string) => world.adapter.dump("authEvents").filter((event) => event.type === "username_changed" && event.userId === userId);

async function me(browser: Browser): Promise<Record<string, unknown>> {
  const answer = await browser.send("/me", { bearer: browser.accessToken() });
  expect(answer.status).toBe(200);
  return (await bodyOf(answer)).user as Record<string, unknown>;
}

describe("TST-0212: POST /account/username", () => {
  it("sets a first name with no reverification, and GET /me carries it, or null", async () => {
    const { world, mail } = await usernameWorld();
    const ada = await signUp(world, mail, "ada@example.test");
    expect((await me(ada.browser)).username).toBeNull();
    const set = await setName(ada.browser, "Ada.Lovelace");
    expect([set.status, await bodyOf(set)]).toEqual([200, { username: "ada.lovelace" }]);
    expect(usernameOf(world, ada.userId)).toBe("ada.lovelace");
    expect((await me(ada.browser)).username).toBe("ada.lovelace");
    // The name already held: nothing to do, no reverification asked, the same answer.
    expect(await bodyOf(await setName(ada.browser, "ada.lovelace"))).toEqual({ username: "ada.lovelace" });
    expect(changedEvents(world, ada.userId)).toHaveLength(1);
  });

  it("refuses a change and a removal without a recent reverification, writing nothing; with one each succeeds and uses it up, so the next asks again", async () => {
    const { world, mail } = await usernameWorld();
    const ada = await signUp(world, mail, "ada@example.test");
    const stampOf = () => world.adapter.dump("sessions").find((row) => row.sessionId === sessionIdOf(ada.browser))?.lastVerifiedAt;
    const expectAsked = async (username: string | null) => {
      const refused = await setName(ada.browser, username);
      expect([refused.status, (await bodyOf(refused)).error]).toEqual([403, "reverification_required"]);
    };
    await setName(ada.browser, "ada");
    await expectAsked("ada.l");
    await expectAsked(null);
    expect(usernameOf(world, ada.userId)).toBe("ada");
    await reverified(world, ada.browser);
    const stamp = stampOf();
    // A set to the name already held leaves the confirmation as it is.
    await setName(ada.browser, "ada");
    expect(stampOf()).toBe(stamp);
    expect(await bodyOf(await setName(ada.browser, "ada.l"))).toEqual({ username: "ada.l" });
    expect(stampOf()).toBeUndefined();
    // A second change straight after the first asks again, and so does a removal.
    await expectAsked("ada.lovelace");
    await expectAsked(null);
    expect(usernameOf(world, ada.userId)).toBe("ada.l");
    await reverified(world, ada.browser);
    expect(await bodyOf(await setName(ada.browser, "ada.lovelace"))).toEqual({ username: "ada.lovelace" });
    await reverified(world, ada.browser);
    expect(await bodyOf(await setName(ada.browser, null))).toEqual({ username: null });
    expect(stampOf()).toBeUndefined();
    expect(usernameOf(world, ada.userId)).toBeUndefined();
    expect((await me(ada.browser)).username).toBeNull();
    // A removal with no name is a no-op: the same 200 and no event.
    expect(await bodyOf(await setName(ada.browser, null))).toEqual({ username: null });
    const events = changedEvents(world, ada.userId);
    expect(events).toHaveLength(4);
    for (const event of events) expect(Object.keys(event).sort()).toEqual(["_creationTime", "_id", "at", "expiresAt", "type", "userId"]);
  });

  it("answers each refusal with its reason, and frees an old name at once", async () => {
    const { world, mail } = await usernameWorld();
    const ada = await signUp(world, mail, "ada@example.test");
    const bob = await signUp(world, mail, "bob@example.test");
    const reasonOf = async (browser: Browser, username: unknown) => {
      const answer = await setName(browser, username);
      expect(answer.status).toBe(400);
      return (await bodyOf(answer)).reason;
    };
    expect(await reasonOf(ada.browser, "ad")).toBe("username_invalid");
    expect(await reasonOf(ada.browser, "ada@example.test")).toBe("username_invalid");
    expect(await reasonOf(ada.browser, "12345")).toBe("username_invalid");
    expect(await reasonOf(ada.browser, " ada")).toBe("username_invalid");
    expect(await reasonOf(ada.browser, "Ad.Min")).toBe("username_reserved");
    expect(await reasonOf(ada.browser, "fern-hill")).toBe("username_reserved");
    await setName(ada.browser, "ada");
    expect(await reasonOf(bob.browser, "ADA")).toBe("username_taken");
    expect(usernameOf(world, bob.userId)).toBeUndefined();
    await reverified(world, ada.browser);
    await setName(ada.browser, "ada.l");
    expect(await bodyOf(await setName(bob.browser, "ada"))).toEqual({ username: "ada" });
  });

  it("refuses a set from a user with no email account, and lets them release a name they hold after a reverification", async () => {
    const { world } = await usernameWorld();
    const { browser } = await signInThrough(world);
    const userId = world.adapter.dump("users")[0]?._id as string;
    const set = await setName(browser, "octo");
    expect([set.status, await bodyOf(set)]).toEqual([400, { error: "invalid_request", reason: "no_email_account" }]);
    await world.adapter.transact((tx) => tx.patch("users", userId, { username: "octo" }));
    expect((await setName(browser, null)).status).toBe(403);
    await reverified(world, browser);
    expect(await bodyOf(await setName(browser, null))).toEqual({ username: null });
    expect(usernameOf(world, userId)).toBeUndefined();
  });

  it("counts every attempt in username_change, refused ones included: the 11th in a day answers 429 with Retry-After", async () => {
    const { world, mail } = await usernameWorld();
    const ada = await signUp(world, mail, "ada@example.test");
    for (let attempt = 1; attempt <= 5; attempt += 1) expect((await setName(ada.browser, "ad")).status).toBe(400);
    for (let attempt = 1; attempt <= 5; attempt += 1) expect((await setName(ada.browser, `ada${attempt}`)).status).toBe(attempt === 1 ? 200 : 403);
    const limited = await setName(ada.browser, "ada");
    expect([limited.status, (await bodyOf(limited)).error]).toEqual([429, "rate_limited"]);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(80_000);
    // The bucket is per user: another user is not held back.
    const bob = await signUp(world, mail, "bob@example.test");
    expect((await setName(bob.browser, "bob")).status).toBe(200);
  });

  it("refuses a body that is not exactly { username } with a string or null, and a request with no session", async () => {
    const { world, mail } = await usernameWorld();
    const ada = await signUp(world, mail, "ada@example.test");
    for (const body of [{}, { username: 7 }, { username: ["ada"] }, { username: "ada", email: "ada@example.test" }, { name: "ada" }]) {
      const answer = await send(ada.browser, "/account/username", body, ada.browser.accessToken());
      expect([answer.status, await bodyOf(answer)], JSON.stringify(body)).toEqual([400, { error: "invalid_request" }]);
    }
    expect((await send(new Browser(world), "/account/username", { username: "ada" })).status).toBe(401);
    expect(usernameOf(world, ada.userId)).toBeUndefined();
  });
});
