// TST-0210 on core's handler and the in-memory adapter (review 18 sections 5 and 8, section 12 points 1, 2 and 4;
// ARC-0136): POST /username/sign-in. The first case is point 1's: a full username bucket leaves the address route's
// answers as they were, and the reverse. Then: one answer and the same storage calls for an unknown name, a wrong
// password, a turned-off password and a name with no password; the quick answer for a name that fails the rule, with no
// storage call and no hash; both peeks before the read; the shared 100-failure count; the success bucket counted once;
// the second step; a banned user; the body; and the route's absence while usernames are off. Peppers, secrets and
// passwords are made up here.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthConfigInput } from "../../src/config/index.js";
import { base64urlEncode, randomBytes } from "../../src/crypto/index.js";
import { accountSubject, bucketKey } from "../../src/ratelimit/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { Browser, type World, createWorld, operations } from "../handler/support.js";

const ADA = "ada@example.test";
const PASSWORD = "a long enough passphrase";
const WRONG = "a wrong but long passphrase";

interface UsernameWorld {
  readonly world: World;
  readonly mail: MemorySender;
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function usernameWorld(config: Partial<AuthConfigInput> = {}, usernames = true): Promise<UsernameWorld> {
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
async function send(browser: Browser, path: string, body: unknown, bearer?: string): Promise<Response> {
  const response = await browser.send(path, { method: "POST", body: JSON.stringify(body), ...(bearer === undefined ? {} : { bearer }) });
  await browser.world.runJobs();
  return response;
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

/** Signs up through the routes and verifies the emailed code: the browser is then signed in. Returns the user's id. */
async function signUp(uw: UsernameWorld, address = ADA, password = PASSWORD): Promise<{ browser: Browser; userId: string }> {
  const browser = new Browser(uw.world);
  expect((await send(browser, "/email/sign-up", { email: address, password })).status).toBe(200);
  expect((await send(browser, "/email/verify", { code: uw.mail.lastTo(address)?.code })).status).toBe(200);
  const account = uw.world.adapter.dump("accounts").find((row) => row.provider === "email" && row.providerUserId === address);
  return { browser, userId: account?.userId as string };
}

/** Gives the user a username straight in storage, so these cases do not depend on the profile route. */
async function holds(world: World, userId: string, username: string): Promise<void> {
  await world.adapter.transact((tx) => tx.patch("users", userId, { username }));
}

const byName = (browser: Browser, username: string, password: string) => send(browser, "/username/sign-in", { username, password });
const byAddress = (browser: Browser, email: string, password: string) => send(browser, "/email/sign-in/password", { email, password });

describe("TST-0210 point 1: password_sign_in_account is keyed by the identifier typed", () => {
  it("a full username bucket leaves the address route's answers as they were: a wrong password is still invalid_credentials and the right one signs in", async () => {
    const uw = await usernameWorld();
    const { userId } = await signUp(uw);
    await holds(uw.world, userId, "ada");
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      expect(await bodyOf(await byName(new Browser(uw.world), "ada", WRONG)), `username attempt ${attempt}`).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
    }
    const full = await byName(new Browser(uw.world), "ada", PASSWORD);
    expect([full.status, (await bodyOf(full)).error]).toEqual([429, "rate_limited"]);
    // The address route answers that account's address exactly as it answers any other: its own bucket is empty.
    const wrongAddress = await byAddress(new Browser(uw.world), ADA, WRONG);
    const otherAddress = await byAddress(new Browser(uw.world), "nobody@example.test", WRONG);
    expect(await bodyOf(wrongAddress)).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
    expect(await wrongAddress.text()).toBe(await otherAddress.text());
    const right = await byAddress(new Browser(uw.world), ADA, PASSWORD);
    expect(right.status).toBe(200);
    const accountKey = bucketKey("password_sign_in_account", await accountSubject("email", ADA));
    expect(uw.world.adapter.dump("rateLimits").find((row) => row.key === accountKey)?.count).toBe(1);
  });

  it("the reverse: a full address bucket leaves the username route signing in", async () => {
    const uw = await usernameWorld();
    const { userId } = await signUp(uw);
    await holds(uw.world, userId, "ada");
    for (let attempt = 1; attempt <= 10; attempt += 1) await byAddress(new Browser(uw.world), ADA, WRONG);
    expect((await byAddress(new Browser(uw.world), ADA, PASSWORD)).status).toBe(429);
    expect(await bodyOf(await byName(new Browser(uw.world), "ada", WRONG))).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
    const right = await byName(new Browser(uw.world), "ada", PASSWORD);
    expect(right.status).toBe(200);
    expect(Object.keys(await bodyOf(right)).sort()).toEqual(["accessToken", "expiresAt"]);
  });
});

describe("TST-0210: POST /username/sign-in", () => {
  it("answers an unknown name, a wrong password, a turned-off password and a name with no password alike, with the same storage calls and one derivation each", async () => {
    const uw = await usernameWorld({ emailAuth: { password: true, signUp: true, code: true, link: false } });
    const ada = await signUp(uw);
    await holds(uw.world, ada.userId, "ada");
    const off = await signUp(uw, "off@example.test");
    await holds(uw.world, off.userId, "off.user");
    await uw.world.adapter.transact(async (tx) => {
      const [row] = (await tx.query("passwords", "by_creationTime")).filter((password) => password.userId === off.userId);
      await tx.patch("passwords", row?._id as string, { disabledAt: tx.now() });
    });
    // An email account with no password: made by a code sign-in with sign-up on.
    const coder = new Browser(uw.world);
    await send(coder, "/email/sign-in/code", { email: "code@example.test" });
    expect((await send(coder, "/email/verify", { code: uw.mail.lastTo("code@example.test")?.code })).status).toBe(200);
    const codeUser = uw.world.adapter.dump("accounts").find((row) => row.providerUserId === "code@example.test")?.userId as string;
    await holds(uw.world, codeUser, "coder");

    const derive = vi.spyOn(crypto.subtle, "deriveBits");
    const callsOf = async (username: string, password: string) => {
      const before = uw.world.calls.length;
      const derived = derive.mock.calls.length;
      const answer = await new Browser(uw.world).send("/username/sign-in", { method: "POST", body: JSON.stringify({ username, password }) });
      return { calls: operations(uw.world).slice(before), derivations: derive.mock.calls.length - derived, status: answer.status, text: await answer.text() };
    };
    const unknown = await callsOf("nobody", PASSWORD);
    const wrong = await callsOf("ada", WRONG);
    const turnedOff = await callsOf("off.user", PASSWORD);
    const none = await callsOf("coder", PASSWORD);
    // Both peeks run before the read, then the one failure operation.
    expect(unknown.calls).toEqual(["hitRateLimit", "hitRateLimit", "readUsernameSignIn", "recordPasswordFailure"]);
    for (const other of [wrong, turnedOff, none]) {
      expect(other.calls).toEqual(unknown.calls);
      expect(other.derivations).toBe(unknown.derivations);
    }
    expect(unknown.derivations).toBe(1);
    expect(new Set([unknown.text, wrong.text, turnedOff.text, none.text]).size).toBe(1);
    expect([unknown.status, JSON.parse(unknown.text)]).toEqual([400, { error: "invalid_request", reason: "invalid_credentials" }]);
  });

  it("answers a name that fails the rule at once, with the same refusal and no storage call and no hash", async () => {
    const uw = await usernameWorld();
    const derive = vi.spyOn(crypto.subtle, "deriveBits");
    const reference = await new Browser(uw.world).send("/username/sign-in", { method: "POST", body: JSON.stringify({ username: "nobody", password: PASSWORD }) });
    const expected = await reference.text();
    for (const username of ["ad", "ada@example.test", "@", "12345", "ada lovelace", "adé", "a".repeat(31), ""]) {
      const before = uw.world.calls.length;
      const derived = derive.mock.calls.length;
      const answer = await new Browser(uw.world).send("/username/sign-in", { method: "POST", body: JSON.stringify({ username, password: PASSWORD }) });
      expect([answer.status, await answer.text()], JSON.stringify(username)).toEqual([400, expected]);
      expect(uw.world.calls.length - before, JSON.stringify(username)).toBe(0);
      expect(derive.mock.calls.length - derived, JSON.stringify(username)).toBe(0);
    }
  });

  it("reads a name in any ASCII case, answers 429 with Retry-After before the read when the client's bucket is full, and shares the failure count with the address route", async () => {
    const uw = await usernameWorld();
    const ada = await signUp(uw);
    await holds(uw.world, ada.userId, "ada");
    expect((await byName(new Browser(uw.world), "ADA", PASSWORD)).status).toBe(200);
    const failedCount = () => uw.world.adapter.dump("passwords").find((row) => row.userId === ada.userId)?.failedCount;
    for (let attempt = 0; attempt < 3; attempt += 1) await byName(new Browser(uw.world), "ada", WRONG);
    expect(failedCount()).toBe(3);
    await byAddress(new Browser(uw.world), ADA, WRONG);
    expect(failedCount()).toBe(4);
    // Fill the client's bucket, which counts failures across every identifier.
    const [clientBucket] = uw.world.adapter.dump("rateLimits").filter((row) => row.key.startsWith("password_sign_in_address:"));
    await uw.world.adapter.transact((tx) => tx.patch("rateLimits", clientBucket?._id as string, { count: 30 }));
    const before = uw.world.calls.length;
    const limited = await byName(new Browser(uw.world), "ada", PASSWORD);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^[1-9][0-9]*$/);
    expect(operations(uw.world).slice(before)).toEqual(["hitRateLimit"]);
  });

  it("turns the password off at the 100th failure in a row across both ways in, and a right password sets the count back to 0 and counts sign_in_account once", async () => {
    const uw = await usernameWorld();
    const ada = await signUp(uw);
    await holds(uw.world, ada.userId, "ada");
    const row = () => uw.world.adapter.dump("passwords").find((password) => password.userId === ada.userId);
    const signInKey = bucketKey("sign_in_account", await accountSubject("email", ADA));
    const signIns = () => uw.world.adapter.dump("rateLimits").find((bucket) => bucket.key === signInKey)?.count ?? 0;
    const signedInBefore = signIns();
    for (let attempt = 0; attempt < 5; attempt += 1) await byName(new Browser(uw.world), "ada", WRONG);
    expect(row()?.failedCount).toBe(5);
    expect((await byName(new Browser(uw.world), "ada", PASSWORD)).status).toBe(200);
    expect(row()?.failedCount).toBe(0);
    expect(signIns()).toBe(signedInBefore + 1);
    // 98 failures in a row are set in storage (each real one costs a full derivation); the last two come one each way.
    await uw.world.adapter.transact((tx) => tx.patch("passwords", row()?._id as string, { failedCount: 98 }));
    await byAddress(new Browser(uw.world), ADA, WRONG);
    expect([row()?.failedCount, row()?.disabledAt]).toEqual([99, undefined]);
    await byName(new Browser(uw.world), "ada", WRONG);
    expect(typeof row()?.disabledAt).toBe("number");
    expect(await bodyOf(await byName(new Browser(uw.world), "ada", PASSWORD))).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
    expect(await bodyOf(await byAddress(new Browser(uw.world), ADA, PASSWORD))).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
  });

  it("refuses a banned user with the same answer, and a body that is not exactly { username, password }", async () => {
    const uw = await usernameWorld();
    const ada = await signUp(uw);
    await holds(uw.world, ada.userId, "ada");
    await uw.world.storage.banUser(ada.userId);
    expect(await bodyOf(await byName(new Browser(uw.world), "ada", PASSWORD))).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
    for (const body of [{ username: "ada" }, { username: "ada", password: PASSWORD, email: ADA }, { username: 7, password: PASSWORD }, { email: ADA, password: PASSWORD }]) {
      const answer = await send(new Browser(uw.world), "/username/sign-in", body);
      expect([answer.status, await bodyOf(answer)], JSON.stringify(body)).toEqual([400, { error: "invalid_request" }]);
    }
  });

  it("is a path the table does not list while usernames are off, for every method", async () => {
    const uw = await usernameWorld({}, false);
    for (const path of ["/username/sign-in", "/account/username"]) {
      const post = await send(new Browser(uw.world), path, { username: "ada", password: PASSWORD });
      expect([post.status, await bodyOf(post)]).toEqual([404, { error: "not_found" }]);
      expect((await new Browser(uw.world).send(path, { method: "GET" })).status).toBe(404);
    }
  });
});
