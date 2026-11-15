// TST-0163 (the route half), TST-0164 and TST-0166 on core's handler and the in-memory adapter: the email and password
// routes driven with memorySender. Sign-up creates nothing until its code; password sign-in answers an unknown address
// and a wrong password alike after the same derivation; the buckets and the 100-failure disable; reset and change end
// the other sessions as credential_changed; adding an address says another user holds it only after the code; the name
// route; which routes the table lists; and the messages these routes send. The routes that send only schedule the email
// job: `send` runs the jobs after the answer, as a host does. Peppers, secrets and passwords are made up here; the fetch
// guard keeps every request on this machine.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthConfigInput } from "../../src/config/index.js";
import { base64urlEncode, randomBytes } from "../../src/crypto/index.js";
import { SecretsError } from "../../src/secrets/index.js";
import { hashPasswordWithIterations } from "../../src/passwords/hash.js";
import { publicConfig } from "../../src/public-config/index.js";
import { TABLE_NAMES, flows } from "../../src/storage/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { createTestConfig } from "../../test-support/index.js";
import { createAuth } from "../../src/create-auth.js";
import { Browser, type World, createWorld, operations } from "../handler/support.js";

const ADA = "ada@example.test";
const PASSWORD = "a long enough passphrase";
const NEW_PASSWORD = "another long passphrase";

interface PasswordWorld {
  readonly world: World;
  readonly mail: MemorySender;
  readonly pepper: Uint8Array;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function passwordWorld(emailAuth: Record<string, boolean> = {}, config: Partial<AuthConfigInput> = {}): Promise<PasswordWorld> {
  const mail = memorySender();
  const pepperText = base64urlEncode(randomBytes(32));
  const world = await createWorld({
    config: {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true, code: false, link: false, ...emailAuth },
      password: { breachCheck: false },
      ...config,
    },
    env: { EVO_AUTH_PASSWORD_PEPPER: pepperText },
  });
  return { world, mail, pepper: world.secrets.passwordPepper() as Uint8Array };
}

/** A POST with a JSON body from the browser, then the jobs the route scheduled, as the host runs them after the answer. */
async function send(browser: Browser, path: string, body: unknown, bearer?: string): Promise<Response> {
  const response = await browser.send(path, { method: "POST", body: JSON.stringify(body), ...(bearer === undefined ? {} : { bearer }) });
  await browser.world.runJobs();
  return response;
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

/** Signs up through the routes and verifies the emailed code: the browser is then signed in. */
async function signUp(pw: PasswordWorld, address = ADA, password = PASSWORD): Promise<Browser> {
  const browser = new Browser(pw.world);
  expect((await send(browser, "/email/sign-up", { email: address, password })).status).toBe(200);
  const code = pw.mail.lastTo(address.trim().toLowerCase())?.code;
  expect(code).toMatch(/^[0-9]{6}$/);
  expect((await send(browser, "/email/verify", { code })).status).toBe(200);
  return browser;
}

async function signInPassword(browser: Browser, address: string, password: string): Promise<Response> {
  return send(browser, "/email/sign-in/password", { email: address, password });
}

/** Marks the browser's session as just reverified, as a provider or passkey reverification would. */
async function reverified(world: World, browser: Browser): Promise<void> {
  const token = browser.accessToken();
  const sessionId = JSON.parse(atob(token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/") as string)).sid as string;
  const row = world.adapter.dump("sessions").find((session) => session.sessionId === sessionId);
  await world.adapter.transact((tx) => tx.patch("sessions", row?._id as string, { lastVerifiedAt: tx.now() }));
}

function sessionIdOf(browser: Browser): string {
  const token = browser.accessToken();
  return JSON.parse(atob(token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/") as string)).sid as string;
}

async function isLive(world: World, browser: Browser): Promise<boolean> {
  return (await world.storage.checkSession(sessionIdOf(browser))).outcome === "live";
}

function events(world: World): string[] {
  return world.adapter.dump("authEvents").map((event) => (event.reason === undefined ? event.type : `${event.type}:${event.reason}`));
}

describe("TST-0164: sign-up, sign-in, reset, change and adding an address through the handler", () => {
  it("sign-up answers before any message and creates nothing until the code; then the user, the account, the password and the session", async () => {
    const pw = await passwordWorld();
    const browser = new Browser(pw.world);
    const answer = await browser.send("/email/sign-up", { method: "POST", body: JSON.stringify({ email: "  Ada@Example.test ", password: PASSWORD }) });
    expect(answer.status).toBe(200);
    expect(await bodyOf(answer)).toEqual({ sent: true });
    expect(pw.mail.messages).toHaveLength(0);
    for (const table of ["users", "accounts", "passwords", "sessions"] as const) expect(pw.world.adapter.dump(table)).toHaveLength(0);
    const job = pw.world.adapter.jobs.list().find((pending) => pending.job.operation === "sendEmailChallenge");
    expect(Object.keys(job?.job ?? {}).sort()).toEqual(["challengeId", "operation"]);
    await pw.world.runJobs();
    const message = pw.mail.lastTo(ADA);
    expect(message?.type).toBe("sign_up");
    expect(message?.code).toMatch(/^[0-9]{6}$/);
    expect(message?.url).toBeUndefined();

    const verified = await send(browser, "/email/verify", { code: message?.code });
    expect(verified.status).toBe(200);
    expect(Object.keys(await bodyOf(verified)).sort()).toEqual(["accessToken", "expiresAt"]);
    for (const table of ["users", "accounts", "passwords", "sessions"] as const) expect(pw.world.adapter.dump(table)).toHaveLength(1);
    expect(pw.world.adapter.dump("users")[0]?.displayName).toBe("ada");
    expect(pw.world.adapter.dump("passwords")[0]?.hash).toMatch(/^\$evo-pbkdf2-sha256\$i=600000\$/);
    expect(events(pw.world).sort()).toEqual(["password_set", "sign_in", "sign_up"]);
    expect((await signInPassword(new Browser(pw.world), "ADA@example.test", PASSWORD)).status).toBe(200);
  });

  it("gives an address that has an account the existing_account_notice and the same answer, and runs the hash for both", async () => {
    const pw = await passwordWorld();
    await signUp(pw);
    pw.mail.clear();
    const derive = vi.spyOn(crypto.subtle, "deriveBits");
    const known = await new Browser(pw.world).send("/email/sign-up", { method: "POST", body: JSON.stringify({ email: ADA, password: PASSWORD }) });
    const knownDerivations = derive.mock.calls.length;
    const unknown = await new Browser(pw.world).send("/email/sign-up", { method: "POST", body: JSON.stringify({ email: "new@example.test", password: PASSWORD }) });
    expect([knownDerivations, derive.mock.calls.length - knownDerivations]).toEqual([1, 1]);
    expect(pw.mail.messages).toHaveLength(0);
    expect(await known.text()).toBe(await unknown.text());
    expect(known.status).toBe(unknown.status);
    await pw.world.runJobs();
    expect(pw.mail.lastTo(ADA)?.type).toBe("existing_account_notice");
    expect(pw.mail.lastTo(ADA)?.code).toBeUndefined();
    expect(pw.mail.lastTo("new@example.test")?.type).toBe("sign_up");
    expect(pw.world.adapter.dump("users")).toHaveLength(1);
  });

  it("answers an unknown address and a wrong password alike, after one derivation each against the dummy hash or the stored one", async () => {
    const pw = await passwordWorld();
    await signUp(pw);
    const derive = vi.spyOn(crypto.subtle, "deriveBits");
    const reads = (): number => operations(pw.world).filter((name) => name === "readPassword").length;
    const unknown = await signInPassword(new Browser(pw.world), "nobody@example.test", PASSWORD);
    expect([derive.mock.calls.length, reads()]).toEqual([1, 1]);
    const wrong = await signInPassword(new Browser(pw.world), ADA, "a wrong but long passphrase");
    expect([derive.mock.calls.length, reads()]).toEqual([2, 2]);
    for (const call of derive.mock.calls) expect((call[0] as Pbkdf2Params).iterations).toBe(600_000);
    expect(unknown.status).toBe(400);
    expect(await bodyOf(wrong)).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
    expect(await unknown.text()).toBe(await wrong.text());
    const right = await signInPassword(new Browser(pw.world), ADA, PASSWORD);
    expect(right.status).toBe(200);
    expect(right.headers.getSetCookie()).toHaveLength(3);
  });

  it("makes the same storage calls, one operation after the reads, for an unknown address, an address with no password and a wrong password", async () => {
    const pw = await passwordWorld({ code: true });
    await signUp(pw);
    // An email account with no password: made by a code sign-in with sign-up on.
    const coder = new Browser(pw.world);
    await send(coder, "/email/sign-in/code", { email: "code@example.test" });
    expect((await send(coder, "/email/verify", { code: pw.mail.lastTo("code@example.test")?.code })).status).toBe(200);
    expect([pw.world.adapter.dump("accounts").length, pw.world.adapter.dump("passwords").length]).toEqual([2, 1]);
    const callsOf = async (address: string, password: string) => {
      const before = pw.world.calls.length;
      const answer = await new Browser(pw.world).send("/email/sign-in/password", { method: "POST", body: JSON.stringify({ email: address, password }) });
      return { calls: operations(pw.world).slice(before), text: await answer.text() };
    };
    const unknown = await callsOf("nobody@example.test", PASSWORD);
    const none = await callsOf("code@example.test", PASSWORD);
    const wrong = await callsOf(ADA, "a wrong but long passphrase");
    expect(unknown.calls).toEqual(["hitRateLimit", "hitRateLimit", "readPassword", "recordPasswordFailure"]);
    expect(none.calls).toEqual(unknown.calls);
    expect(wrong.calls).toEqual(unknown.calls);
    expect(new Set([unknown.text, none.text, wrong.text]).size).toBe(1);
    expect(pw.world.adapter.dump("passwords")[0]?.failedCount).toBe(1);
  });

  it("checks a reset code before the password rules and the hash: a wrong code runs neither, a refused password uses up an attempt, and the fifth ends the challenge", async () => {
    const pw = await passwordWorld({}, { password: { breachCheck: true } });
    const breached = "a breached but long passphrase";
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(breached)));
    const hex = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
    const guarded = globalThis.fetch;
    let lookups = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith("https://api.pwnedpasswords.com/range/")) return guarded(input, init);
      lookups += 1;
      // The fake lists only the breached passphrase's suffix: any other password is not breached.
      return new Response(`${hex.slice(5)}:3\r\n`, { status: 200 });
    });
    await signUp(pw);
    const browser = new Browser(pw.world);
    await send(browser, "/email/reset/request", { email: ADA });
    const code = pw.mail.lastTo(ADA)?.code as string;
    const wrongCode = code === "000000" ? "000001" : "000000";
    const attempts = () => pw.world.adapter.dump("emailChallenges").find((row) => row.purpose === "reset_password")?.attempts;
    const complete = (given: string, password: string) => send(browser, "/email/reset/complete", { code: given, password });
    lookups = 0;
    const derive = vi.spyOn(crypto.subtle, "deriveBits");

    expect(await bodyOf(await complete(wrongCode, NEW_PASSWORD))).toEqual({ error: "invalid_request" });
    expect([lookups, derive.mock.calls.length, attempts()]).toEqual([0, 0, 1]);
    expect(await bodyOf(await complete(code, breached))).toEqual({ error: "invalid_request", reason: "password_breached" });
    expect([lookups, derive.mock.calls.length, attempts()]).toEqual([1, 0, 2]);
    expect(await bodyOf(await complete(code, "short"))).toEqual({ error: "invalid_request", reason: "password_too_short" });
    expect([lookups, derive.mock.calls.length, attempts()]).toEqual([1, 0, 3]);
    for (let attempt = 4; attempt <= 5; attempt += 1) await complete(wrongCode, NEW_PASSWORD);
    expect([lookups, derive.mock.calls.length, attempts()]).toEqual([1, 0, undefined]);
    // After the fifth the challenge is gone: a wrong code and the right one alike run nothing and are refused.
    expect(await bodyOf(await complete(wrongCode, NEW_PASSWORD))).toEqual({ error: "invalid_request" });
    expect(await bodyOf(await complete(code, NEW_PASSWORD))).toEqual({ error: "invalid_request" });
    expect([lookups, derive.mock.calls.length]).toEqual([1, 0]);
    expect((await signInPassword(new Browser(pw.world), ADA, PASSWORD)).status).toBe(200);
  });

  it("keeps the passwords, the pepper and the codes out of every stored row, event and log line, and the address out of events and log lines", async () => {
    const pw = await passwordWorld();
    await signUp(pw);
    const codes = [pw.mail.lastTo(ADA)?.code as string];
    await signInPassword(new Browser(pw.world), ADA, `${PASSWORD}!`);
    await signInPassword(new Browser(pw.world), "nobody@example.test", PASSWORD);
    expect((await signInPassword(new Browser(pw.world), ADA, PASSWORD)).status).toBe(200);
    const resetter = new Browser(pw.world);
    await send(resetter, "/email/reset/request", { email: ADA });
    codes.push(pw.mail.lastTo(ADA)?.code as string);
    expect((await send(resetter, "/email/reset/complete", { code: codes[1], password: NEW_PASSWORD })).status).toBe(200);

    // Only the text of the rows is searched: a six-digit code could turn up inside a time by chance.
    const texts = (value: unknown): string[] =>
      typeof value === "string" ? [value] : value !== null && typeof value === "object" ? Object.values(value).flatMap(texts) : [];
    const stored = TABLE_NAMES.flatMap((table) => pw.world.adapter.dump(table).flatMap(texts));
    const secrets = [PASSWORD, NEW_PASSWORD, base64urlEncode(pw.pepper), ...codes];
    for (const secret of secrets) expect(stored.some((text) => text.includes(secret))).toBe(false);
    const said = [...pw.world.logLines.flatMap(texts), ...pw.world.adapter.dump("authEvents").flatMap(texts)];
    for (const secret of [...secrets, ADA, "nobody@example.test"]) expect(said.some((text) => text.includes(secret))).toBe(false);
  });

  it("rehashes a password stored with older parameters at the next sign-in", async () => {
    const pw = await passwordWorld();
    await signUp(pw);
    const older = await hashPasswordWithIterations(PASSWORD, pw.pepper, 1_000);
    const row = pw.world.adapter.dump("passwords")[0];
    await pw.world.adapter.transact((tx) => tx.patch("passwords", row?._id as string, { hash: older }));
    expect((await signInPassword(new Browser(pw.world), ADA, PASSWORD)).status).toBe(200);
    const after = pw.world.adapter.dump("passwords")[0]?.hash as string;
    expect(after).toMatch(/^\$evo-pbkdf2-sha256\$i=600000\$/);
    expect(after).not.toBe(older);
    expect((await signInPassword(new Browser(pw.world), ADA, PASSWORD)).status).toBe(200);
  });

  it("a reset answers before any message, the same for a known and an unknown address, ends the other sessions and signs the completing browser in", async () => {
    const pw = await passwordWorld();
    const first = await signUp(pw);
    const second = new Browser(pw.world);
    expect((await signInPassword(second, ADA, PASSWORD)).status).toBe(200);
    pw.mail.clear();
    const resetting = new Browser(pw.world);
    const known = await resetting.send("/email/reset/request", { method: "POST", body: JSON.stringify({ email: ADA }) });
    const unknown = await new Browser(pw.world).send("/email/reset/request", { method: "POST", body: JSON.stringify({ email: "nobody@example.test" }) });
    expect(pw.mail.messages).toHaveLength(0);
    expect(await known.text()).toBe(await unknown.text());
    const jobs = pw.world.adapter.jobs.list().filter((pending) => pending.job.operation === "sendEmailChallenge");
    expect(jobs.map((pending) => Object.keys(pending.job).sort())).toEqual([["challengeId", "operation"], ["challengeId", "operation"]]);
    await pw.world.runJobs();
    expect(pw.mail.messages.map((message) => [message.to, message.type])).toEqual([[ADA, "reset_password"]]);
    const code = pw.mail.lastTo(ADA)?.code;
    expect(code).toMatch(/^[0-9]{6}$/);
    expect(pw.mail.lastTo(ADA)?.url).toBeUndefined();

    pw.world.clock.advance(1000);
    const sent = pw.mail.messages.length;
    const reset = await send(resetting, "/email/reset/complete", { code, password: NEW_PASSWORD });
    expect(reset.status).toBe(200);
    expect(pw.mail.messages).toHaveLength(sent);
    expect([await isLive(pw.world, first), await isLive(pw.world, second), await isLive(pw.world, resetting)]).toEqual([false, false, true]);
    expect(events(pw.world)).toContain("session_revoked:credential_changed");
    expect(events(pw.world)).toContain("password_reset");
    expect(events(pw.world)).not.toContain("session_revoked:credential_removed");
    expect((await signInPassword(new Browser(pw.world), ADA, PASSWORD)).status).toBe(400);
    expect((await signInPassword(new Browser(pw.world), ADA, NEW_PASSWORD)).status).toBe(200);
  });

  it("a password change needs a recent reverification, keeps the caller's session and ends the others as credential_changed", async () => {
    const pw = await passwordWorld();
    const caller = await signUp(pw);
    const other = new Browser(pw.world);
    expect((await signInPassword(other, ADA, PASSWORD)).status).toBe(200);
    expect((await send(caller, "/email/password/change", { password: NEW_PASSWORD }, caller.accessToken())).status).toBe(403);
    await reverified(pw.world, caller);
    pw.world.clock.advance(1000);
    const changed = await send(caller, "/email/password/change", { password: NEW_PASSWORD }, caller.accessToken());
    expect(changed.status).toBe(200);
    expect(await bodyOf(changed)).toEqual({ done: true });
    expect([await isLive(pw.world, caller), await isLive(pw.world, other)]).toEqual([true, false]);
    expect(events(pw.world).filter((event) => event === "session_revoked:credential_changed")).toHaveLength(1);
    expect(events(pw.world)).toContain("password_changed");
    // The change used up the reverification (review 15 section 5, the third security review, point 4).
    await reverified(pw.world, caller);
    const short = await send(caller, "/email/password/change", { password: "short" }, caller.accessToken());
    expect(await bodyOf(short)).toEqual({ error: "invalid_request", reason: "password_too_short" });
  });

  it("adds an address only with reverification, changes the one a user has, says another user holds one only after its code, and removing it deletes its password", async () => {
    const pw = await passwordWorld({ code: true });
    await signUp(pw, "taken@example.test");
    // The caller signs up with an address and changes it; below, a second account is linked and the email account
    // unlinked, so the caller has no email account and adds one.
    const github = await signUp(pw, "first@example.test");
    const bearer = (): string => github.accessToken();
    expect((await send(github, "/email/add", { email: "more@example.test" }, bearer())).status).toBe(403);
    await reverified(pw.world, github);

    // A change of address (the twelve readings, point 1), completed only by the session that asked for it (point 8).
    const elsewhere = new Browser(pw.world);
    expect((await signInPassword(elsewhere, "first@example.test", PASSWORD)).status).toBe(200);
    pw.world.clock.advance(1000);
    expect(await bodyOf(await send(github, "/email/add", { email: "more@example.test" }, bearer()))).toEqual({ sent: true });
    const moreCode = pw.mail.lastTo("more@example.test")?.code;
    expect(await bodyOf(await send(github, "/email/add/verify", { code: moreCode }, elsewhere.accessToken()))).toEqual({ error: "invalid_request" });
    expect(await bodyOf(await send(github, "/email/add/verify", { code: moreCode }, bearer()))).toEqual({ done: true });
    expect([await isLive(pw.world, github), await isLive(pw.world, elsewhere)]).toEqual([true, false]);
    expect(events(pw.world)).toContain("session_revoked:credential_changed");
    expect((await signInPassword(new Browser(pw.world), "more@example.test", PASSWORD)).status).toBe(200);
    expect((await signInPassword(new Browser(pw.world), "first@example.test", PASSWORD)).status).toBe(400);
    // One reverification covers one address change (review 15 section 5, the five points, point 1): the next asks again.
    expect((await send(github, "/email/add", { email: "again@example.test" }, bearer())).status).toBe(403);
    await reverified(pw.world, github);

    // Unlink the email account after linking a second one directly, so the user has no email account left.
    const userId = pw.world.adapter.dump("accounts").find((row) => row.providerUserId === "more@example.test")?.userId as string;
    await pw.world.adapter.transact((tx) => tx.insert("accounts", { userId, provider: "github", providerUserId: "77", login: "first", linkedAt: tx.now() }));
    const unlinked = await send(github, "/account/unlink", { provider: "email", providerUserId: "more@example.test" }, bearer());
    expect(unlinked.status).toBe(200);
    expect(pw.world.adapter.dump("passwords").map((row) => row.userId)).not.toContain(userId);
    expect(pw.world.adapter.dump("authEvents").filter((event) => event.type === "account_unlinked").map((event) => [event.provider, event.providerUserId])).toEqual([
      ["email", "first@example.test"],
      ["email", "more@example.test"],
    ]);

    pw.mail.clear();
    const taken = await send(github, "/email/add", { email: "taken@example.test" }, bearer());
    expect(await bodyOf(taken)).toEqual({ sent: true });
    const takenCode = pw.mail.lastTo("taken@example.test");
    expect(takenCode?.type).toBe("verify_address");
    expect(takenCode?.code).toMatch(/^[0-9]{6}$/);
    expect((await bodyOf(await send(github, "/email/add/verify", { code: takenCode?.code === "000000" ? "000001" : "000000" }, bearer())))).toEqual({ error: "invalid_request" });
    expect(await bodyOf(await send(github, "/email/add/verify", { code: takenCode?.code }, bearer()))).toEqual({ error: "invalid_request", reason: "email_taken" });

    // The add of the taken address used the reverification up when it started (review 15 section 5, the last ruling).
    expect((await send(github, "/email/add", { email: "Free@Example.test" }, bearer())).status).toBe(403);
    await reverified(pw.world, github);
    const free = await send(github, "/email/add", { email: "Free@Example.test" }, bearer());
    expect(free.status).toBe(200);
    const freeCode = pw.mail.lastTo("free@example.test")?.code;
    const added = await send(github, "/email/add/verify", { code: freeCode }, bearer());
    expect(await bodyOf(added)).toEqual({ done: true });
    expect(pw.world.adapter.dump("accounts").filter((row) => row.userId === userId).map((row) => [row.provider, row.providerUserId]).sort()).toEqual([
      ["email", "free@example.test"],
      ["github", "77"],
    ]);
    expect(pw.world.adapter.dump("authEvents").filter((event) => event.type === "account_linked").map((event) => [event.provider, event.providerUserId])).toEqual([
      ["email", "more@example.test"],
      ["email", "free@example.test"],
    ]);
  });

  it("normalises the address: Ada@Example.test and ada@example.test are one address, a.da@example.test another", async () => {
    const pw = await passwordWorld();
    await signUp(pw, "Ada@Example.test");
    expect((await signInPassword(new Browser(pw.world), "ada@example.test", PASSWORD)).status).toBe(200);
    expect((await signInPassword(new Browser(pw.world), "a.da@example.test", PASSWORD)).status).toBe(400);
  });

  it("keeps a GitHub user and an email account with the same address apart", async () => {
    const pw = await passwordWorld();
    await pw.world.adapter.transact(async (tx) => {
      const now = tx.now();
      const userId = await tx.insert("users", { displayName: "Ada", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {}, email: ADA });
      await tx.insert("accounts", { userId, provider: "github", providerUserId: "1", login: "ada", linkedAt: now, email: ADA, emailLower: ADA, emailVerified: true });
    });
    await signUp(pw);
    expect(pw.world.adapter.dump("users")).toHaveLength(2);
    const owners = new Set(pw.world.adapter.dump("accounts").map((row) => row.userId));
    expect(owners.size).toBe(2);
  });
});

describe("TST-0164: which routes the table lists, and the messages they send", () => {
  it("answers /email/sign-up with the generic 404 and sends nothing unless both password and signUp are on", async () => {
    for (const emailAuth of [{ password: true, signUp: false }, { password: false, signUp: true, code: true }]) {
      const pw = await passwordWorld(emailAuth);
      const browser = new Browser(pw.world);
      const response = await send(browser, "/email/sign-up", { email: ADA, password: PASSWORD });
      expect(response.status).toBe(404);
      expect(await bodyOf(response)).toEqual({ error: "not_found" });
      expect(pw.mail.messages).toHaveLength(0);
      expect(pw.world.adapter.dump("emailChallenges")).toHaveLength(0);
    }
    // With password off, a code for an unknown address is the sign-up.
    const pw = await passwordWorld({ password: false, signUp: true, code: true });
    const browser = new Browser(pw.world);
    await send(browser, "/email/sign-in/code", { email: ADA });
    expect((await send(browser, "/email/verify", { code: pw.mail.lastTo(ADA)?.code })).status).toBe(200);
    expect([pw.world.adapter.dump("users").length, pw.world.adapter.dump("passwords").length]).toEqual([1, 0]);
  });

  it("lists the password routes only while emailAuth.password is on, and adding an address while any email sign-in setting is", async () => {
    const off = await passwordWorld({ password: false, code: true });
    for (const path of ["/email/sign-in/password", "/email/reset/request", "/email/reset/complete", "/email/password/change", "/email/reverify/password"]) {
      expect((await send(new Browser(off.world), path, {})).status).toBe(404);
    }
    for (const path of ["/email/add", "/email/add/verify", "/email/reverify/code", "/email/reverify/verify"]) expect((await send(new Browser(off.world), path, {})).status).toBe(401);
    const link = await passwordWorld({ password: false, link: true });
    for (const path of ["/email/add", "/email/add/verify", "/email/reverify/code", "/email/reverify/verify"]) expect((await send(new Browser(link.world), path, {})).status).toBe(401);
    // /email/verify takes sign-in codes only, so with links alone it is not listed (the third security review, point 2).
    expect((await send(new Browser(link.world), "/email/verify", { code: "123456" })).status).toBe(404);
    const none = await passwordWorld({ password: false, signUp: false });
    for (const path of ["/email/add", "/email/add/verify", "/email/reverify/code", "/email/reverify/verify", "/email/verify"]) expect((await send(new Browser(none.world), path, {})).status).toBe(404);
  });

  it("lets a provider-only user add an address with passwords off, then sign in by a code sent to it", async () => {
    const pw = await passwordWorld({ password: false, code: true });
    // A provider-only user: signed up by a code, given a GitHub account, and the email account removed.
    const browser = new Browser(pw.world);
    await send(browser, "/email/sign-in/code", { email: "first@example.test" });
    expect((await send(browser, "/email/verify", { code: pw.mail.lastTo("first@example.test")?.code })).status).toBe(200);
    const userId = pw.world.adapter.dump("accounts").find((row) => row.providerUserId === "first@example.test")?.userId as string;
    await pw.world.adapter.transact((tx) => tx.insert("accounts", { userId, provider: "github", providerUserId: "78", login: "first", linkedAt: tx.now() }));
    await reverified(pw.world, browser);
    expect((await send(browser, "/account/unlink", { provider: "email", providerUserId: "first@example.test" }, browser.accessToken())).status).toBe(200);

    expect(await bodyOf(await send(browser, "/email/add", { email: "added@example.test" }, browser.accessToken()))).toEqual({ sent: true });
    const message = pw.mail.lastTo("added@example.test");
    expect([message?.type, typeof message?.code, message?.url]).toEqual(["verify_address", "string", undefined]);
    expect(await bodyOf(await send(browser, "/email/add/verify", { code: message?.code }, browser.accessToken()))).toEqual({ done: true });
    const later = new Browser(pw.world);
    await send(later, "/email/sign-in/code", { email: "added@example.test" });
    expect((await send(later, "/email/verify", { code: pw.mail.lastTo("added@example.test")?.code })).status).toBe(200);
    expect(pw.world.adapter.dump("users")).toHaveLength(1);
  });

  it("puts a code in every sign_up, verify_address and reset_password message whichever of code and link is on, and a link in sign_up only with link on", async () => {
    for (const emailAuth of [{ code: false, link: false }, { code: true, link: false }, { code: false, link: true }, { code: true, link: true }]) {
      const pw = await passwordWorld(emailAuth);
      const browser = await signUp(pw, "known@example.test");
      const signedUp = pw.mail.messages.find((message) => message.type === "sign_up");
      expect(signedUp?.code).toMatch(/^[0-9]{6}$/);
      expect(signedUp?.url !== undefined).toBe(emailAuth.link);
      await send(new Browser(pw.world), "/email/reset/request", { email: "known@example.test" });
      const reset = pw.mail.lastTo("known@example.test");
      expect([reset?.type, typeof reset?.code, reset?.url]).toEqual(["reset_password", "string", undefined]);
      // A second user adds an address: the verify_address message.
      const userId = pw.world.adapter.dump("users")[0]?._id as string;
      await pw.world.adapter.transact((tx) => tx.insert("accounts", { userId, provider: "github", providerUserId: "9", login: "k", linkedAt: tx.now() }));
      await reverified(pw.world, browser);
      await send(browser, "/account/unlink", { provider: "email", providerUserId: "known@example.test" }, browser.accessToken());
      await send(browser, "/email/add", { email: "added@example.test" }, browser.accessToken());
      const verify = pw.mail.lastTo("added@example.test");
      expect([verify?.type, typeof verify?.code, verify?.url]).toEqual(["verify_address", "string", undefined]);
    }
  });

  it("publicConfig carries the emailAuth booleans, emailDelivery and password { minLength, breachCheck } while passwords are on, and no password key while they are off", async () => {
    const pw = await passwordWorld({}, { password: { minLength: 9, breachCheck: false } });
    const config = publicConfig(pw.world.config);
    expect(config.emailAuth).toEqual({ password: true, code: false, link: false, signUp: true });
    expect(config.emailDelivery).toBe(true);
    expect(config.password).toEqual({ minLength: 9, breachCheck: false });
    const plain = publicConfig((await createTestConfig()).config);
    expect(plain.emailAuth).toEqual({ password: false, code: false, link: false, signUp: false });
    expect("password" in plain).toBe(false);
  });
});

describe("TST-0166: throttling, the 100-failure disable and the sign-up bucket", () => {
  it("the tenth failure for one address trips password_sign_in_account; a success after 5 failures sets the count back to 0", async () => {
    const pw = await passwordWorld();
    await signUp(pw);
    for (let failure = 1; failure <= 5; failure += 1) expect((await signInPassword(new Browser(pw.world), ADA, `wrong passphrase ${failure}`)).status).toBe(400);
    expect(pw.world.adapter.dump("passwords")[0]?.failedCount).toBe(5);
    expect((await signInPassword(new Browser(pw.world), ADA, PASSWORD)).status).toBe(200);
    expect(pw.world.adapter.dump("passwords")[0]?.failedCount).toBe(0);
    for (let failure = 6; failure <= 10; failure += 1) expect((await signInPassword(new Browser(pw.world), ADA, `wrong passphrase ${failure}`)).status).toBe(400);
    const limited = await signInPassword(new Browser(pw.world), ADA, PASSWORD);
    expect(limited.status).toBe(429);
    expect(await bodyOf(limited)).toEqual({ error: "rate_limited" });
    pw.world.clock.advance(900_000);
    expect((await signInPassword(new Browser(pw.world), ADA, PASSWORD)).status).toBe(200);
  });

  it("the thirtieth failure from one client address trips password_sign_in_address, across addresses", async () => {
    const pw = await passwordWorld();
    for (let failure = 1; failure <= 30; failure += 1) expect((await signInPassword(new Browser(pw.world), `nobody${failure}@example.test`, PASSWORD)).status).toBe(400);
    expect((await signInPassword(new Browser(pw.world), "nobody31@example.test", PASSWORD)).status).toBe(429);
    pw.world.connectionAddress = { source: "connection", address: "198.51.100.9" };
    expect((await signInPassword(new Browser(pw.world), "nobody31@example.test", PASSWORD)).status).toBe(400);
  });

  it("the hundredth failure in a row turns the password off, so even the right one is refused alike, until a reset by email", async () => {
    const pw = await passwordWorld();
    await signUp(pw);
    const row = pw.world.adapter.dump("passwords")[0];
    await pw.world.adapter.transact((tx) => tx.patch("passwords", row?._id as string, { failedCount: 99 }));
    const hundredth = await signInPassword(new Browser(pw.world), ADA, "the hundredth wrong one");
    expect(await bodyOf(hundredth)).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
    expect(pw.world.adapter.dump("passwords")[0]?.disabledAt).toBe(pw.world.clock.now());
    expect(events(pw.world)).toContain("password_disabled");
    // The person is told, through the job, with how to reset it, and no code (the twelve readings, point 9).
    const notice = pw.mail.lastTo(ADA);
    expect([notice?.type, notice?.code, notice?.expiresAt]).toEqual(["password_disabled", undefined, undefined]);
    expect(notice?.subject).toMatch(/^Your .+ password was turned off$/);
    expect(notice?.subject).toBe("Your app.example.com password was turned off");
    expect(notice?.text).toContain(
      "We turned off your app.example.com password after 100 failed attempts in a row to sign in with it. None of those attempts signed in.",
    );
    expect(notice?.text).toContain("To use a password again, reset it from the sign-in page.");
    expect(notice?.text).toContain("Resetting it also signs out your other devices.");
    pw.world.clock.advance(900_000);
    const right = await signInPassword(new Browser(pw.world), ADA, PASSWORD);
    expect(await bodyOf(right)).toEqual({ error: "invalid_request", reason: "invalid_credentials" });

    const browser = new Browser(pw.world);
    await send(browser, "/email/reset/request", { email: ADA });
    expect((await send(browser, "/email/reset/complete", { code: pw.mail.lastTo(ADA)?.code, password: NEW_PASSWORD })).status).toBe(200);
    expect(pw.world.adapter.dump("passwords")[0]?.disabledAt).toBeUndefined();
    expect((await signInPassword(new Browser(pw.world), ADA, NEW_PASSWORD)).status).toBe(200);
  });

  it("refuses the eleventh sign-up from one client address in an hour", async () => {
    const pw = await passwordWorld();
    for (let attempt = 1; attempt <= 10; attempt += 1) expect((await send(new Browser(pw.world), "/email/sign-up", { email: `user${attempt}@example.test`, password: PASSWORD })).status).toBe(200);
    expect((await send(new Browser(pw.world), "/email/sign-up", { email: "user11@example.test", password: PASSWORD })).status).toBe(429);
  });

  it("refuses a breached password at sign-up through the range check, reached here through a fake on 127.0.0.1", async () => {
    const pw = await passwordWorld({}, { password: { breachCheck: true } });
    const guarded = globalThis.fetch;
    const seen: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.startsWith("https://api.pwnedpasswords.com/range/")) return guarded(input, init);
      seen.push(url.slice(url.lastIndexOf("/") + 1));
      // Every suffix of the asked prefix is listed: the fake answers that the password is breached.
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(PASSWORD)));
      const hex = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
      return new Response(`${hex.slice(5)}:3\r\n`, { status: 200 });
    });
    const refused = await send(new Browser(pw.world), "/email/sign-up", { email: ADA, password: PASSWORD });
    expect(await bodyOf(refused)).toEqual({ error: "invalid_request", reason: "password_breached" });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/^[0-9A-F]{5}$/);
    expect(pw.mail.messages).toHaveLength(0);
  });
});

describe("TST-0163: start-up refuses passwords without the pepper", () => {
  it("refuses createAuth with emailAuth.password on and no EVO_AUTH_PASSWORD_PEPPER, naming the variable", async () => {
    const { config, secrets } = await createTestConfig({ config: { email: { sender: memorySender() }, emailAuth: { password: true } } });
    let thrown: unknown;
    try {
      createAuth(config, secrets);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(SecretsError);
    expect((thrown as SecretsError).issues.map((issue) => issue.variable)).toEqual(["EVO_AUTH_PASSWORD_PEPPER"]);
    // minLength and breachCheck change nothing while passwords are off.
    const off = await createTestConfig({ config: { password: { minLength: 8, breachCheck: false } } });
    expect(() => createAuth(off.config, off.secrets)).not.toThrow();
  });
});

describe("TST-0164: the name route", () => {
  it("changes the signed-in user's name, trimmed, with no auth event and no confirm-identity step, and refuses what a person may not set", async () => {
    const pw = await passwordWorld();
    const browser = await signUp(pw);
    const before = pw.world.adapter.dump("authEvents").length;
    const renamed = await send(browser, "/account/name", { name: "  Ada Lovelace  " }, browser.accessToken());
    expect(renamed.status).toBe(200);
    expect(await bodyOf(renamed)).toEqual({ done: true });
    const me = await browser.send("/me", { bearer: browser.accessToken() });
    expect(((await bodyOf(me)).user as { displayName: string }).displayName).toBe("Ada Lovelace");
    expect(pw.world.adapter.dump("authEvents")).toHaveLength(before);
    for (const [name, reason] of [
      ["   ", "name_length"],
      ["x".repeat(129), "name_length"],
      ["Ada\u0007", "name_characters"],
      ["Ada \ud800", "name_characters"],
    ] as const) {
      expect(await bodyOf(await send(browser, "/account/name", { name }, browser.accessToken()))).toEqual({ error: "invalid_request", reason });
    }
    expect(pw.world.adapter.dump("users")[0]?.displayName).toBe("Ada Lovelace");
    const bucket = pw.world.adapter.dump("rateLimits").find((row) => row.key.startsWith("self_service:"));
    expect(bucket?.count).toBe(1);
  });

  it("hands user.updated to the webhook slot, and a password change hands it nothing", async () => {
    const pw = await passwordWorld();
    await signUp(pw);
    const slots: string[] = [];
    const withSlot = <R>(run: (tx: Parameters<Parameters<World["adapter"]["transact"]>[0]>[0]) => Promise<R>) =>
      pw.world.adapter.transact((tx) =>
        run(
          new Proxy(tx, {
            get: (target, name) => (name === "webhookSlot" ? async (event: { type: string }) => void slots.push(event.type) : Reflect.get(target, name, target)),
          }),
        ),
      );
    const user = pw.world.adapter.dump("users")[0]?._id as string;
    await withSlot((tx) => flows.setDisplayName(tx, user, "Ada"));
    expect(slots).toEqual(["user.updated"]);
    const session = pw.world.adapter.dump("sessions")[0]?.sessionId as string;
    const changed = await withSlot(async (tx) => {
      const [row] = await tx.query("sessions", "by_sessionId", { eq: [session], limit: 1 });
      await tx.patch("sessions", row?._id as string, { lastVerifiedAt: tx.now() });
      return flows.changePassword(tx, session, pw.world.adapter.dump("passwords")[0]?.hash as string, 600);
    });
    expect(changed).toEqual({ outcome: "changed" });
    expect(slots).toEqual(["user.updated"]);
  });
});
