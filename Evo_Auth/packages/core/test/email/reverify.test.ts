// Review 15 section 5, the five points found while the screens of gap 1 were drawn, points 1 and 2, and the ruling "a
// change on a turned-off password sets a new one", on core's handler and the in-memory adapter: a person whose only
// sign-in is an email address confirms their identity by their password (POST /email/reverify/password) or by a code
// sent to their address (POST /email/reverify/code, completed at POST /email/reverify/verify); GET /me says
// whether the email account has a password, when it was last set and whether it is off. Peppers, secrets and passwords
// are made up here, every address is under example.test, and the passkey is a software authenticator in memory.

import { describe, expect, it } from "vitest";
import { sha256 } from "../../src/crypto/digest.js";
import { base64urlDecode, base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { base64urlEncode as encode, randomBytes } from "../../src/crypto/index.js";
import type { AuthConfigInput } from "../../src/config/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { Browser, type World, createWorld, operations } from "../handler/support.js";
import { AT, UP, UV, attestationObject, authData, clientData, concat, newEs256Authenticator } from "../passkeys/authenticator.js";

const ADA = "ada@example.test";
const PASSWORD = "a long enough passphrase";
const NEW_PASSWORD = "another long passphrase";
const ORIGIN = "https://app.example.com";
const RP_ID = "app.example.com";
const GENERIC = { error: "invalid_request", reason: "invalid_credentials" };

interface PasswordWorld {
  readonly world: World;
  readonly mail: MemorySender;
}

async function passwordWorld(emailAuth: Record<string, boolean> = {}, config: Partial<AuthConfigInput> = {}, env: Record<string, string> = {}): Promise<PasswordWorld> {
  const mail = memorySender();
  const world = await createWorld({
    config: {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true, code: false, link: false, ...emailAuth },
      password: { breachCheck: false },
      ...config,
    },
    env: { EVO_AUTH_PASSWORD_PEPPER: encode(randomBytes(32)), ...env },
  });
  return { world, mail };
}

/** A POST with a JSON body from the browser, then the jobs the route scheduled, as the host runs them after the answer. */
async function send(browser: Browser, path: string, body: unknown, bearer?: string): Promise<Response> {
  const response = await browser.send(path, { method: "POST", body: JSON.stringify(body), ...(bearer === undefined ? {} : { bearer }) });
  await browser.world.runJobs();
  return response;
}

async function bodyOf(response: Response): Promise<unknown> {
  return response.clone().json();
}

async function signUp(pw: PasswordWorld): Promise<Browser> {
  const browser = new Browser(pw.world);
  expect((await send(browser, "/email/sign-up", { email: ADA, password: PASSWORD })).status).toBe(200);
  expect((await send(browser, "/email/verify", { code: pw.mail.lastTo(ADA)?.code })).status).toBe(200);
  return browser;
}

async function signInByCode(pw: PasswordWorld, address: string): Promise<Browser> {
  const browser = new Browser(pw.world);
  await send(browser, "/email/sign-in/code", { email: address });
  expect((await send(browser, "/email/verify", { code: pw.mail.lastTo(address)?.code })).status).toBe(200);
  return browser;
}

function signInPassword(address: string, password: string, world: World): Promise<Response> {
  return send(new Browser(world), "/email/sign-in/password", { email: address, password });
}

function sessionIdOf(browser: Browser): string {
  const token = browser.accessToken();
  return JSON.parse(atob(token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/") as string)).sid as string;
}

function lastVerifiedAt(world: World, browser: Browser): number | undefined {
  return world.adapter.dump("sessions").find((session) => session.sessionId === sessionIdOf(browser))?.lastVerifiedAt;
}

async function setLastVerifiedAt(world: World, browser: Browser, value: number | undefined): Promise<void> {
  const row = world.adapter.dump("sessions").find((session) => session.sessionId === sessionIdOf(browser));
  await world.adapter.transact((tx) => tx.patch("sessions", row?._id as string, { lastVerifiedAt: value }));
}

/**
 * A confirming route's answer (ARC-0121): 200 { done: true, accessToken, expiresAt }, the token the browser now holds,
 * whose vat is the stamp just written.
 */
async function expectReverified(world: World, browser: Browser, response: Response): Promise<void> {
  expect(response.status).toBe(200);
  const body = (await bodyOf(response)) as { done: boolean; accessToken: string; expiresAt: number };
  expect(Object.keys(body).sort()).toEqual(["accessToken", "done", "expiresAt"]);
  expect(body.done).toBe(true);
  expect(body.accessToken).toBe(browser.accessToken());
  const claims = JSON.parse(atob((body.accessToken.split(".")[1] as string).replace(/-/g, "+").replace(/_/g, "/"))) as { vat?: number };
  expect(claims.vat).toBe(Math.floor((lastVerifiedAt(world, browser) as number) / 1000));
}

/** Sets the password's failure count to 99, then fails once more by sign-in: the hundredth turns it off. */
async function turnOff(pw: PasswordWorld): Promise<void> {
  const row = pw.world.adapter.dump("passwords")[0];
  await pw.world.adapter.transact((tx) => tx.patch("passwords", row?._id as string, { failedCount: 99 }));
  expect(await bodyOf(await signInPassword(ADA, "the hundredth wrong one", pw.world))).toEqual(GENERIC);
  expect(pw.world.adapter.dump("passwords")[0]?.disabledAt).toBeDefined();
}

describe("confirming identity by password (review 15 section 5, the five points, point 1)", () => {
  it("an email-only user confirms by password and changes it; a wrong one is sign-in's one storage call and counts; a turned-off one is refused", async () => {
    const pw = await passwordWorld();
    const browser = await signUp(pw);
    const bearer = (): string => browser.accessToken();
    expect((await send(browser, "/email/password/change", { password: NEW_PASSWORD }, bearer())).status).toBe(403);

    // A wrong password: the same storage call a refused sign-in makes, with the same buckets, and it counts toward the 100.
    const signInCalls = pw.world.calls.length;
    await signInPassword(ADA, "a wrong but long passphrase", pw.world);
    const signInFailure = pw.world.calls.slice(signInCalls).find((call) => call.operation === "recordPasswordFailure");
    const before = pw.world.calls.length;
    const wrong = await send(browser, "/email/reverify/password", { password: "a wrong but long passphrase" }, bearer());
    expect(await bodyOf(wrong)).toEqual(GENERIC);
    expect(operations(pw.world).slice(before)).toEqual(["checkSession", "getSelf", "hitRateLimit", "hitRateLimit", "readPassword", "recordPasswordFailure"]);
    const failure = pw.world.calls.slice(before).find((call) => call.operation === "recordPasswordFailure");
    expect(failure?.args).toEqual(signInFailure?.args);
    expect(pw.world.adapter.dump("passwords")[0]?.failedCount).toBe(2);
    expect(lastVerifiedAt(pw.world, browser)).toBeUndefined();

    // The right one stamps the session and sets the count back to 0; the change then goes through.
    pw.world.clock.advance(1000);
    await expectReverified(pw.world, browser, await send(browser, "/email/reverify/password", { password: PASSWORD }, bearer()));
    expect(lastVerifiedAt(pw.world, browser)).toBe(pw.world.clock.now());
    expect(pw.world.adapter.dump("passwords")[0]?.failedCount).toBe(0);
    expect(await bodyOf(await send(browser, "/email/password/change", { password: NEW_PASSWORD }, bearer()))).toEqual({ done: true });
    expect((await signInPassword(ADA, NEW_PASSWORD, pw.world)).status).toBe(200);
    // The change used up the reverification: a second change needs a fresh one (the third security review, point 4).
    expect(lastVerifiedAt(pw.world, browser)).toBeUndefined();
    const second = await send(browser, "/email/password/change", { password: "yet another long passphrase" }, bearer());
    expect(await bodyOf(second)).toEqual({ error: "reverification_required" });
    await expectReverified(pw.world, browser, await send(browser, "/email/reverify/password", { password: NEW_PASSWORD }, bearer()));
    expect(await bodyOf(await send(browser, "/email/password/change", { password: "yet another long passphrase" }, bearer()))).toEqual({ done: true });
    expect((await signInPassword(ADA, "yet another long passphrase", pw.world)).status).toBe(200);
    const NEWEST = "yet another long passphrase";

    // A turned-off password confirms nobody, with the same refusal as a wrong one.
    const row = pw.world.adapter.dump("passwords")[0];
    await pw.world.adapter.transact((tx) => tx.patch("passwords", row?._id as string, { failedCount: 99 }));
    expect(await bodyOf(await send(browser, "/email/reverify/password", { password: "the hundredth wrong one" }, bearer()))).toEqual(GENERIC);
    expect(pw.world.adapter.dump("passwords")[0]?.disabledAt).toBe(pw.world.clock.now());
    await setLastVerifiedAt(pw.world, browser, undefined);
    expect(await bodyOf(await send(browser, "/email/reverify/password", { password: NEWEST }, bearer()))).toEqual(GENERIC);
    expect(lastVerifiedAt(pw.world, browser)).toBeUndefined();
    // No token: 401, and nothing is read.
    expect((await send(new Browser(pw.world), "/email/reverify/password", { password: NEW_PASSWORD })).status).toBe(401);
  });
});

describe("confirming identity by an emailed code (review 15 section 5, the five points, point 1)", () => {
  it("an email-only user without a password confirms by code and changes their address; a code from another session is refused", async () => {
    const pw = await passwordWorld({ code: true });
    const browser = await signInByCode(pw, ADA);
    const elsewhere = await signInByCode(pw, ADA);
    expect(pw.world.adapter.dump("passwords")).toHaveLength(0);
    expect((await send(browser, "/email/add", { email: "new@example.test" }, browser.accessToken())).status).toBe(403);

    pw.mail.clear();
    const asked = await send(browser, "/email/reverify/code", {}, browser.accessToken());
    expect(await bodyOf(asked)).toEqual({ sent: true });
    const message = pw.mail.lastTo(ADA);
    expect([message?.type, typeof message?.code, message?.url]).toEqual(["reverify", "string", undefined]);
    expect(pw.world.adapter.dump("emailChallenges").map((row) => [row.purpose, row.sessionId])).toEqual([["reverify", sessionIdOf(browser)]]);

    // This browser's cookie and the right code, but another session's token: refused, no try counted, nothing stamped.
    // The refresh cookie names this browser's session, not the token's, so the refusal is invalid_refresh (ARC-0121).
    const foreign = await send(browser, "/email/reverify/verify", { code: message?.code }, elsewhere.accessToken());
    expect(await bodyOf(foreign)).toEqual({ error: "invalid_refresh" });
    expect(pw.world.adapter.dump("emailChallenges")[0]?.attempts).toBe(0);
    expect([lastVerifiedAt(pw.world, browser), lastVerifiedAt(pw.world, elsewhere)]).toEqual([undefined, undefined]);
    // At the sign-in route a reverify code signs nobody in.
    expect(await bodyOf(await send(browser, "/email/verify", { code: message?.code }))).toEqual({ error: "invalid_request" });

    pw.world.clock.advance(1000);
    const confirmed = await send(browser, "/email/reverify/verify", { code: message?.code }, browser.accessToken());
    await expectReverified(pw.world, browser, confirmed);
    expect(lastVerifiedAt(pw.world, browser)).toBe(pw.world.clock.now());
    expect(pw.world.adapter.dump("emailChallenges")).toHaveLength(0);

    expect(await bodyOf(await send(browser, "/email/add", { email: "new@example.test" }, browser.accessToken()))).toEqual({ sent: true });
    expect(await bodyOf(await send(browser, "/email/add/verify", { code: pw.mail.lastTo("new@example.test")?.code }, browser.accessToken()))).toEqual({ done: true });
    expect(pw.world.adapter.dump("accounts").map((row) => row.providerUserId)).toEqual(["new@example.test"]);
    await signInByCode(pw, "new@example.test");
  });

  it("refuses each kind of code at the other route, for a signed-in browser holding a sign-in challenge (the third security review, point 2)", async () => {
    const pw = await passwordWorld({ code: true });
    const browser = await signInByCode(pw, ADA);
    const sessions = (): number => pw.world.adapter.dump("sessions").length;
    const count = sessions();

    // The confirm-identity code at the sign-in route, with the bearer token: refused, nobody signed in, nothing stamped.
    await send(browser, "/email/reverify/code", {}, browser.accessToken());
    const reverifyCode = pw.mail.lastTo(ADA)?.code;
    const atSignIn = await send(browser, "/email/verify", { code: reverifyCode }, browser.accessToken());
    expect(await bodyOf(atSignIn)).toEqual({ error: "invalid_request" });
    expect([sessions(), lastVerifiedAt(pw.world, browser)]).toEqual([count, undefined]);

    // A sign-in challenge in the same signed-in browser: its code at the confirm-identity route is refused, counts no
    // try, and stamps nothing.
    await send(browser, "/email/sign-in/code", { email: ADA });
    const signInCode = pw.mail.lastTo(ADA)?.code;
    const atReverify = await send(browser, "/email/reverify/verify", { code: signInCode }, browser.accessToken());
    expect(await bodyOf(atReverify)).toEqual({ error: "invalid_request" });
    expect([sessions(), lastVerifiedAt(pw.world, browser)]).toEqual([count, undefined]);
    expect(pw.world.adapter.dump("emailChallenges").find((row) => row.purpose === "sign_in")?.attempts).toBe(0);

    // The sign-in route ignores the bearer token: the sign-in code still signs in, and stamps no reverification.
    const signedIn = await send(browser, "/email/verify", { code: signInCode }, browser.accessToken());
    expect(signedIn.status).toBe(200);
    expect(Object.keys((await bodyOf(signedIn)) as object).sort()).toEqual(["accessToken", "expiresAt"]);
    expect(pw.world.adapter.dump("sessions").every((row) => row.lastVerifiedAt === undefined)).toBe(true);
  });

  it("refuses a user with no email account, and a code after five wrong ones", async () => {
    const pw = await passwordWorld({ code: true });
    const browser = await signInByCode(pw, ADA);
    await send(browser, "/email/reverify/code", {}, browser.accessToken());
    const code = pw.mail.lastTo(ADA)?.code as string;
    const wrong = code === "000000" ? "000001" : "000000";
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(await bodyOf(await send(browser, "/email/reverify/verify", { code: wrong }, browser.accessToken()))).toEqual({ error: "invalid_request" });
    }
    expect(await bodyOf(await send(browser, "/email/reverify/verify", { code }, browser.accessToken()))).toEqual({ error: "invalid_request" });
    expect(lastVerifiedAt(pw.world, browser)).toBeUndefined();

    const userId = pw.world.adapter.dump("users")[0]?._id as string;
    await pw.world.adapter.transact(async (tx) => {
      const [account] = await tx.query("accounts", "by_userId", { eq: [userId], limit: 1 });
      await tx.delete("accounts", account?._id as string);
    });
    expect(await bodyOf(await send(browser, "/email/reverify/code", {}, browser.accessToken()))).toEqual({ error: "invalid_request", reason: "no_email_account" });
  });
});

describe("a change on a turned-off password sets a new one (review 15 section 5, the last ruling)", () => {
  /** Registers a passkey for the browser's user through the two register routes, after a reverification. */
  async function registerPasskey(pw: PasswordWorld, browser: Browser) {
    const auth = await newEs256Authenticator();
    await setLastVerifiedAt(pw.world, browser, pw.world.clock.now());
    const options = await browser.send("/passkeys/register/options", { method: "POST", bearer: browser.accessToken() });
    const challenge = base64urlDecode(((await options.json()) as { challenge: string }).challenge) as Uint8Array;
    const data = clientData({ type: "webauthn.create", challenge, origin: ORIGIN });
    const authenticatorData = await authData({ rpId: RP_ID, flags: UP | UV | AT, attested: { credentialId: auth.credentialId, cose: auth.cose } });
    const id = base64urlEncode(auth.credentialId);
    const credential = {
      id,
      rawId: id,
      type: "public-key",
      response: { clientDataJSON: base64urlEncode(data), attestationObject: base64urlEncode(attestationObject(authenticatorData)), transports: ["internal"] },
      clientExtensionResults: {},
      authenticatorAttachment: "platform",
    };
    const verified = await browser.send("/passkeys/register/verify", { method: "POST", bearer: browser.accessToken(), body: JSON.stringify({ name: "Laptop", credential }) });
    expect(verified.status).toBe(200);
    return auth;
  }

  it("a turned-off password, identity confirmed by passkey, the password changed, then a sign-in with the new password", async () => {
    const pw = await passwordWorld({}, { passkeys: { enabled: true } });
    const browser = await signUp(pw);
    const auth = await registerPasskey(pw, browser);
    await turnOff(pw);
    expect(lastVerifiedAt(pw.world, browser)).toBeUndefined();

    const options = await browser.send("/passkeys/reverify/options", { method: "POST", bearer: browser.accessToken() });
    const challenge = base64urlDecode(((await options.json()) as { challenge: string }).challenge) as Uint8Array;
    const data = clientData({ type: "webauthn.get", challenge, origin: ORIGIN });
    const authenticatorData = await authData({ rpId: RP_ID, flags: UP | UV, signCount: 0 });
    const signature = await auth.sign(concat(authenticatorData, await sha256(data)));
    const userId = pw.world.adapter.dump("users")[0]?._id as string;
    const credential = {
      id: base64urlEncode(auth.credentialId),
      rawId: base64urlEncode(auth.credentialId),
      type: "public-key",
      response: {
        clientDataJSON: base64urlEncode(data),
        authenticatorData: base64urlEncode(authenticatorData),
        signature: base64urlEncode(signature),
        userHandle: base64urlEncode(utf8(userId)),
      },
      clientExtensionResults: {},
    };
    const reverified = await browser.send("/passkeys/reverify/verify", { method: "POST", bearer: browser.accessToken(), body: JSON.stringify({ credential }) });
    await expectReverified(pw.world, browser, reverified);

    expect(await bodyOf(await send(browser, "/email/password/change", { password: NEW_PASSWORD }, browser.accessToken()))).toEqual({ done: true });
    expect(pw.world.adapter.dump("passwords")[0]?.disabledAt).toBeUndefined();
    expect((await signInPassword(ADA, NEW_PASSWORD, pw.world)).status).toBe(200);
  });
});

describe("GET /me's password state (review 15 section 5, the five points, point 2)", () => {
  it("carries passwordSet, passwordChangedAt and passwordDisabled on the email account only, and nothing of the hash", async () => {
    const pw = await passwordWorld({ code: true });
    const browser = await signUp(pw);
    const setAt = pw.world.adapter.dump("passwords")[0]?.updatedAt;
    const userId = pw.world.adapter.dump("users")[0]?._id as string;
    await pw.world.adapter.transact((tx) => tx.insert("accounts", { userId, provider: "github", providerUserId: "7", login: "ada", linkedAt: tx.now() }));
    const me = async (who: Browser) => (await bodyOf(await who.send("/me", { bearer: who.accessToken() }))) as { accounts: Record<string, unknown>[] };

    const first = await me(browser);
    expect(first.accounts.map((account) => [account.provider, account.passwordSet, account.passwordChangedAt, account.passwordDisabled])).toEqual([
      ["email", true, setAt, false],
      ["github", undefined, undefined, undefined],
    ]);
    expect(Object.keys(first.accounts[1] as object).sort()).toEqual(["linkedAt", "login", "provider", "providerUserId"]);
    expect(JSON.stringify(first)).not.toContain("evo-pbkdf2");

    // A failure leaves the change time alone; the hundredth turns it off.
    pw.world.clock.advance(5000);
    await turnOff(pw);
    expect((await me(browser)).accounts[0]).toMatchObject({ passwordSet: true, passwordChangedAt: setAt, passwordDisabled: true });

    const codeOnly = await signInByCode(pw, "code@example.test");
    expect((await me(codeOnly)).accounts[0]).toMatchObject({ provider: "email", passwordSet: false, passwordChangedAt: null, passwordDisabled: false });
  });
});

describe("a reverification is used up when a change starts (review 15 section 5, the last ruling)", () => {
  it("of two password changes sent at once on one reverification exactly one succeeds", async () => {
    const pw = await passwordWorld();
    const browser = await signUp(pw);
    await setLastVerifiedAt(pw.world, browser, pw.world.clock.now());
    const change = (password: string) => browser.send("/email/password/change", { method: "POST", body: JSON.stringify({ password }), bearer: browser.accessToken() });
    const answers = await Promise.all([change(NEW_PASSWORD), change("yet another long passphrase")]);
    await pw.world.runJobs();
    const bodies = await Promise.all(answers.map(bodyOf));
    expect(bodies.filter((body) => JSON.stringify(body) === JSON.stringify({ done: true }))).toHaveLength(1);
    expect(bodies.filter((body) => JSON.stringify(body) === JSON.stringify({ error: "reverification_required" }))).toHaveLength(1);
    expect(pw.world.adapter.dump("authEvents").filter((event) => event.type === "password_changed")).toHaveLength(1);
  });

  it("one reverification, two /email/add calls: the second is refused, a password change after the first is refused, and only one change completes", async () => {
    const pw = await passwordWorld({ code: true });
    const browser = await signUp(pw);
    await setLastVerifiedAt(pw.world, browser, pw.world.clock.now());
    expect(await bodyOf(await send(browser, "/email/add", { email: "one@example.test" }, browser.accessToken()))).toEqual({ sent: true });
    const firstCode = pw.mail.lastTo("one@example.test")?.code;
    expect(lastVerifiedAt(pw.world, browser)).toBeUndefined();
    expect(await bodyOf(await send(browser, "/email/add", { email: "two@example.test" }, browser.accessToken()))).toEqual({ error: "reverification_required" });
    expect(pw.mail.lastTo("two@example.test")).toBeUndefined();
    expect(await bodyOf(await send(browser, "/email/password/change", { password: NEW_PASSWORD }, browser.accessToken()))).toEqual({ error: "reverification_required" });
    expect((await signInPassword(ADA, PASSWORD, pw.world)).status).toBe(200);
    expect(await bodyOf(await send(browser, "/email/add/verify", { code: firstCode }, browser.accessToken()))).toEqual({ done: true });
    expect(pw.world.adapter.dump("accounts").map((row) => row.providerUserId)).toEqual(["one@example.test"]);
    expect(pw.world.adapter.dump("emailChallenges").filter((row) => row.purpose === "verify_address")).toHaveLength(0);
  });
});

describe("TST-0190: while secondFactor.enabled is on, a person with a second factor confirms identity by neither password nor emailed code", () => {
  it("refuses the right password with the generic answer and sends no code, stamping nothing and counting nothing", async () => {
    // A fixed, obviously fake second-factor key: the setting needs one.
    const pw = await passwordWorld({ code: true }, { secondFactor: { enabled: true } }, { EVO_AUTH_SECOND_FACTOR_KEY: encode(new Uint8Array(32).fill(0x5f)) });
    const browser = await signUp(pw);
    const userId = pw.world.adapter.dump("users")[0]?._id as string;
    // A confirmed authenticator, as POST /second-factor/totp/confirm leaves one; storage never opens the secret.
    await pw.world.adapter.transact((tx) =>
      tx.insert("secondFactors", { userId, kind: "totp", secretSealed: "sealed-secret-stand-in", lastUsedStep: 1, backupCodeHashes: [], createdAt: tx.now(), confirmedAt: tx.now() }),
    );
    pw.mail.clear();
    const failures = pw.world.adapter.dump("passwords")[0]?.failedCount;
    expect(await bodyOf(await send(browser, "/email/reverify/password", { password: PASSWORD }, browser.accessToken()))).toEqual(GENERIC);
    expect(pw.world.adapter.dump("passwords")[0]?.failedCount).toBe(failures);
    const asked = await send(browser, "/email/reverify/code", {}, browser.accessToken());
    expect(asked.status).toBe(400);
    expect(await bodyOf(asked)).toEqual({ error: "invalid_request", reason: "no_email_account" });
    expect(pw.mail.lastTo(ADA)).toBeUndefined();
    expect(pw.world.adapter.dump("emailChallenges").filter((row) => row.purpose === "reverify")).toHaveLength(0);
    expect(lastVerifiedAt(pw.world, browser)).toBeUndefined();
  });
});
