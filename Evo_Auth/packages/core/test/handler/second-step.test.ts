// TST-0186 to TST-0189 through auth.handler on the in-memory adapter and its clock: the second step at sign-in (ARC-0116
// to ARC-0118). Each first factor (password, emailed code, a provider) answers the pending state and no session; the
// step's read, verify with an authenticator code, a backup code or a passkey, cancel, the five attempts, the ten minutes
// and the two buckets; the pending cookie opening nothing else; secondFactor.enabled off; and set-up during sign-in
// under secondFactor.required, with the otpauth label falling back to "account". Codes are computed from the secret the
// start answer gave, as an authenticator app would; passkey responses come from a software authenticator made here. The
// keys and the pepper are obviously fake fixed bytes.

import { describe, expect, it } from "vitest";
import { sha256 } from "../../src/crypto/digest.js";
import { base64urlDecode, base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { credentialIdHash } from "../../src/passkeys/ceremony.js";
import { bucketKey } from "../../src/ratelimit/index.js";
import { computeTotp, stepAt } from "../../src/second-factor/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { UP, UV, type Authenticator, authData, clientData, concat, newEs256Authenticator } from "../passkeys/authenticator.js";
import { Browser, type World, cookieLine, createWorld, operations, signInThrough } from "./support.js";

const SECOND_FACTOR_KEY = base64urlEncode(new Uint8Array(32).fill(0x5f));
const PEPPER = base64urlEncode(new Uint8Array(32).fill(0x3c));
const ADA = "ada@example.test";
const PASSWORD = "a long enough passphrase";
const ORIGIN = "https://app.example.com";
const RP_ID = "app.example.com";
const TEN_MINUTES = 600_000;

interface StepWorld {
  readonly world: World;
  readonly mail: MemorySender;
}

async function stepWorld(options: { readonly enabled?: boolean; readonly required?: boolean } = {}): Promise<StepWorld> {
  const mail = memorySender();
  const world = await createWorld({
    config: {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true, code: true, link: false },
      password: { breachCheck: false },
      passkeys: { enabled: true },
      secondFactor: { enabled: options.enabled ?? true, required: options.required ?? false },
    },
    env: { EVO_AUTH_PASSWORD_PEPPER: PEPPER, EVO_AUTH_SECOND_FACTOR_KEY: SECOND_FACTOR_KEY },
  });
  return { world, mail };
}

/** A POST with a JSON body from the browser, then the jobs it scheduled, as the host runs them after the answer. */
async function send(browser: Browser, path: string, body?: unknown, bearer?: string): Promise<Response> {
  const response = await browser.send(path, {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(bearer === undefined ? {} : { bearer }),
  });
  await browser.world.runJobs();
  return response;
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

async function reasonOf(response: Response): Promise<unknown> {
  expect(response.status).toBe(400);
  return (await bodyOf(response)).reason;
}

/** Signs up through the routes and the emailed code; the verify answer. */
async function signUp(t: StepWorld, browser: Browser, address = ADA): Promise<Response> {
  expect((await send(browser, "/email/sign-up", { email: address, password: PASSWORD })).status).toBe(200);
  const code = t.mail.lastTo(address)?.code;
  expect(code).toMatch(/^[0-9]{6}$/);
  return send(browser, "/email/verify", { code });
}

function sessionIdOf(browser: Browser): string {
  const token = browser.accessToken();
  return JSON.parse(atob(token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/") as string)).sid as string;
}

function userIdOf(world: World, address = ADA): string {
  const account = world.adapter.dump("accounts").find((row) => row.provider === "email" && row.login === address);
  if (account === undefined) throw new Error("test: no email account has that address");
  return account.userId;
}

/** RFC 4648 base32 without padding, decoded: the secret as an authenticator app reads it. */
function fromBase32(text: string): Uint8Array {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const character of text) {
    acc = (acc << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >>> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

async function codeFor(world: World, secret: string, offset = 0): Promise<string> {
  return computeTotp(fromBase32(secret), stepAt(Math.floor(world.clock.now() / 1000)) + offset);
}

async function wrongCode(world: World, secret: string): Promise<string> {
  const window = await Promise.all([-1, 0, 1].map((offset) => codeFor(world, secret, offset)));
  for (let n = 0; ; n++) {
    const candidate = String(n).padStart(6, "0");
    if (!window.includes(candidate)) return candidate;
  }
}

/** Turns two-step sign-in on for the signed-in browser: a fresh verification, start and a right code. */
async function turnOn(world: World, browser: Browser): Promise<{ readonly secret: string; readonly codes: string[] }> {
  const sessionId = sessionIdOf(browser);
  const row = world.adapter.dump("sessions").find((session) => session.sessionId === sessionId);
  await world.adapter.transact((tx) => tx.patch("sessions", row?._id as string, { lastVerifiedAt: tx.now() }));
  const token = browser.accessToken();
  const started = await send(browser, "/second-factor/totp/start", undefined, token);
  expect(started.status).toBe(200);
  const { secret } = (await bodyOf(started)) as { secret: string };
  const confirmed = await send(browser, "/second-factor/totp/confirm", { code: await codeFor(world, secret) }, token);
  expect(confirmed.status).toBe(200);
  return { secret, codes: (await bodyOf(confirmed)).backupCodes as string[] };
}

/** Ada signed up, with an authenticator turned on. */
async function adaWithAuthenticator(t: StepWorld): Promise<{ readonly secret: string; readonly codes: string[]; readonly userId: string }> {
  const browser = new Browser(t.world);
  expect((await signUp(t, browser)).status).toBe(200);
  const factor = await turnOn(t.world, browser);
  // The confirm used this step's code; an authenticator shows the next one at the next sign-in.
  t.world.clock.advance(30_000);
  return { ...factor, userId: userIdOf(t.world) };
}

/** A password sign-in in a new browser that stops at the second step; the browser and the answer's secondFactor. */
async function pendingByPassword(world: World): Promise<{ readonly browser: Browser; readonly answer: Record<string, unknown> }> {
  const browser = new Browser(world);
  const response = await send(browser, "/email/sign-in/password", { email: ADA, password: PASSWORD });
  expect(response.status).toBe(200);
  const body = await bodyOf(response);
  expect(Object.keys(body)).toEqual(["secondFactor"]);
  expectPendingOnly(world, response);
  return { browser, answer: body.secondFactor as Record<string, unknown> };
}

/** The response set the pending cookie, for ten minutes, and no session cookie. */
function expectPendingOnly(world: World, response: Response): void {
  const names = response.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")));
  expect(names).not.toContain(world.cookies.names.session);
  expect(names).not.toContain(world.cookies.names.refresh);
  const pending = cookieLine(response, world.cookies.names.signin);
  expect(pending?.maxAge).toBe(600);
  expect(pending?.line).toMatch(/HttpOnly/);
}

function verify(browser: Browser, body: unknown): Promise<Response> {
  return send(browser, "/signin/second-factor/verify", body);
}

/** A right verify: the passkey sign-in's answer, the session cookies, and the pending cookie cleared. */
async function expectSignedInByStep(world: World, response: Response): Promise<void> {
  expect(response.status).toBe(200);
  expect(Object.keys(await bodyOf(response)).sort()).toEqual(["accessToken", "expiresAt", "redirect"]);
  expect(cookieLine(response, world.cookies.names.session)?.value.length).toBeGreaterThan(0);
  expect(cookieLine(response, world.cookies.names.refresh)?.value.length).toBeGreaterThan(0);
  expect(cookieLine(response, world.cookies.names.signin)?.maxAge).toBe(0);
}

const challenges = (world: World): number => world.adapter.dump("signInChallenges").length;
const liveSessions = (world: World): number => world.adapter.dump("sessions").filter((row) => row.endedAt === undefined).length;
const passwordFailures = (world: World): number[] => world.adapter.dump("passwords").map((row) => row.failedCount);

async function assertion(auth: Authenticator, challenge: Uint8Array, userId: string): Promise<Record<string, unknown>> {
  const data = clientData({ type: "webauthn.get", challenge, origin: ORIGIN });
  const authenticatorData = await authData({ rpId: RP_ID, flags: UP | UV, signCount: 0 });
  const signature = await auth.sign(concat(authenticatorData, await sha256(data)));
  const id = base64urlEncode(auth.credentialId);
  return {
    id,
    rawId: id,
    type: "public-key",
    response: {
      clientDataJSON: base64urlEncode(data),
      authenticatorData: base64urlEncode(authenticatorData),
      signature: base64urlEncode(signature),
      userHandle: base64urlEncode(utf8(userId)),
    },
    clientExtensionResults: {},
    authenticatorAttachment: "platform",
  };
}

/** Stores the authenticator's passkey for the user, as a registration would. */
async function withPasskey(world: World, userId: string, auth: Authenticator): Promise<void> {
  const hash = await credentialIdHash(auth.credentialId);
  await world.adapter.transact((tx) =>
    tx.insert("passkeys", {
      userId,
      credentialId: base64urlEncode(auth.credentialId),
      credentialIdHash: hash,
      publicKey: base64urlEncode(auth.cose),
      algorithm: -7,
      signCount: 0,
      transports: ["internal"],
      backupEligible: false,
      backedUp: false,
      name: "Test key",
      createdAt: tx.now(),
    }),
  );
}

describe("TST-0186: every first factor stops at the second step for a user with an authenticator", () => {
  it("password: answers secondFactor and the pending cookie, makes no session, and the read answers the same", async () => {
    const t = await stepWorld();
    await adaWithAuthenticator(t);
    const sessionsBefore = liveSessions(t.world);
    const { browser, answer } = await pendingByPassword(t.world);
    expect(answer).toEqual({ step: "verify", methods: ["authenticator", "backup_code"], expiresAt: t.world.clock.now() + TEN_MINUTES, account: "a•••@example.test" });
    expect(liveSessions(t.world)).toBe(sessionsBefore);
    expect(challenges(t.world)).toBe(1);

    const read = await browser.send("/signin/second-factor");
    expect(read.status).toBe(200);
    expect(await bodyOf(read)).toEqual(answer);
  });

  it("emailed code: the verify answer carries the same secondFactor member and sets no session", async () => {
    const t = await stepWorld();
    await adaWithAuthenticator(t);
    const browser = new Browser(t.world);
    expect((await send(browser, "/email/sign-in/code", { email: ADA })).status).toBe(200);
    const response = await send(browser, "/email/verify", { code: t.mail.lastTo(ADA)?.code });
    expect(response.status).toBe(200);
    const body = await bodyOf(response);
    expect(Object.keys(body)).toEqual(["secondFactor"]);
    expectPendingOnly(t.world, response);
    expect(await bodyOf(await browser.send("/signin/second-factor"))).toEqual(body.secondFactor);
  });

  it("provider: the callback redirects to signInUrl with ?evo_step=second_factor and no method names", async () => {
    const t = await stepWorld();
    const first = await signInThrough(t.world);
    expect(first.response.status).toBe(303);
    await turnOn(t.world, first.browser);

    const { browser, response } = await signInThrough(t.world);
    expect(response.status).toBe(303);
    const location = new URL(response.headers.get("location") as string);
    expect(location.searchParams.get("evo_step")).toBe("second_factor");
    expect(location.search).not.toMatch(/authenticator|backup|passkey/);
    expectPendingOnly(t.world, response);
    const read = await bodyOf(await browser.send("/signin/second-factor"));
    expect([read.step, read.methods]).toEqual(["verify", ["authenticator", "backup_code"]]);
  });

  it("a user with no second factor signs in as before while the setting is on", async () => {
    const t = await stepWorld();
    const response = await signUp(t, new Browser(t.world));
    expect(Object.keys(await bodyOf(response)).sort()).toEqual(["accessToken", "expiresAt"]);
    expect(cookieLine(response, t.world.cookies.names.signin)).toBeUndefined();
    expect(challenges(t.world)).toBe(0);
  });
});

describe("TST-0187: verify, cancel, the five attempts and the ten minutes", () => {
  it("a wrong authenticator code keeps the step; a right one makes the session and clears the cookie; the password's count is untouched", async () => {
    const t = await stepWorld();
    const { secret } = await adaWithAuthenticator(t);
    const { browser } = await pendingByPassword(t.world);
    const sessionsBefore = liveSessions(t.world);

    const wrong = await verify(browser, { method: "authenticator", code: await wrongCode(t.world, secret) });
    expect(await reasonOf(wrong)).toBe("wrong_code");
    expect(cookieLine(wrong, t.world.cookies.names.signin)).toBeUndefined();
    expect(passwordFailures(t.world)).toEqual([0]);

    await expectSignedInByStep(t.world, await verify(browser, { method: "authenticator", code: await codeFor(t.world, secret) }));
    expect(liveSessions(t.world)).toBe(sessionsBefore + 1);
    expect(challenges(t.world)).toBe(0);
    expect((await browser.send("/signin/second-factor")).status).toBe(404);
    expect((await browser.send("/me", { bearer: browser.accessToken() })).status).toBe(200);
  });

  it("a backup code works once; a method the user is not offered and a malformed body are invalid_request", async () => {
    const t = await stepWorld();
    const { codes } = await adaWithAuthenticator(t);
    const first = await pendingByPassword(t.world);
    for (const body of [{ method: "passkey", credential: {} }, { method: "authenticator" }, { method: "backup_code", code: "x", extra: 1 }]) {
      const refused = await verify(first.browser, body);
      expect(refused.status).toBe(400);
      expect(await refused.text()).toBe(JSON.stringify({ error: "invalid_request" }));
    }
    await expectSignedInByStep(t.world, await verify(first.browser, { method: "backup_code", code: codes[0] }));

    const second = await pendingByPassword(t.world);
    expect(await reasonOf(await verify(second.browser, { method: "backup_code", code: codes[0] }))).toBe("wrong_code");
  });

  it("no cookie, a tampered cookie and a cancelled step are the generic 404 to the read and verify; cancel deletes the challenge and clears the cookie", async () => {
    const t = await stepWorld();
    await adaWithAuthenticator(t);
    const stranger = new Browser(t.world);
    for (const [path, method] of [["/signin/second-factor", "GET"], ["/signin/second-factor/verify", "POST"]] as const) {
      const response = await stranger.send(path, { method, ...(method === "POST" ? { body: JSON.stringify({ method: "authenticator", code: "000000" }) } : {}) });
      expect(response.status).toBe(404);
    }

    const { browser } = await pendingByPassword(t.world);
    const name = t.world.cookies.names.signin;
    const sealed = browser.jar.get(name) as string;
    const tampered = new Browser(t.world);
    tampered.jar.set(name, `${sealed.slice(0, -2)}${sealed.endsWith("AA") ? "BB" : "AA"}`);
    expect((await tampered.send("/signin/second-factor")).status).toBe(404);

    const cancelled = await send(browser, "/signin/second-factor/cancel");
    expect(cancelled.status).toBe(200);
    expect(await bodyOf(cancelled)).toEqual({ done: true });
    expect(cookieLine(cancelled, name)?.maxAge).toBe(0);
    expect(challenges(t.world)).toBe(0);
    const replay = new Browser(t.world);
    replay.jar.set(name, sealed);
    expect((await replay.send("/signin/second-factor")).status).toBe(404);
  });

  it("cancel with no cookie, or one that does not open, is 200 { done: true }, clears the cookie and calls no storage", async () => {
    const t = await stepWorld();
    await adaWithAuthenticator(t);
    const name = t.world.cookies.names.signin;
    const { browser } = await pendingByPassword(t.world);
    const sealed = browser.jar.get(name) as string;
    const tampered = new Browser(t.world);
    tampered.jar.set(name, `${sealed.slice(0, -2)}${sealed.endsWith("AA") ? "BB" : "AA"}`);
    for (const someone of [new Browser(t.world), tampered]) {
      const before = operations(t.world).length;
      const answer = await send(someone, "/signin/second-factor/cancel");
      expect(answer.status).toBe(200);
      expect(await bodyOf(answer)).toEqual({ done: true });
      expect(cookieLine(answer, name)?.maxAge).toBe(0);
      expect(operations(t.world).slice(before)).toEqual([]);
    }
    expect(challenges(t.world)).toBe(1);
    expect((await browser.send("/signin/second-factor")).status).toBe(200);
  });

  it("the fifth wrong code ends the step with too_many_attempts; a step past ten minutes is challenge_expired", async () => {
    const t = await stepWorld();
    const { secret } = await adaWithAuthenticator(t);
    const { browser } = await pendingByPassword(t.world);
    const wrong = await wrongCode(t.world, secret);
    for (let attempt = 1; attempt <= 4; attempt++) expect(await reasonOf(await verify(browser, { method: "authenticator", code: wrong }))).toBe("wrong_code");
    const fifth = await verify(browser, { method: "authenticator", code: wrong });
    expect(await reasonOf(fifth)).toBe("too_many_attempts");
    expect(cookieLine(fifth, t.world.cookies.names.signin)?.maxAge).toBe(0);
    expect(challenges(t.world)).toBe(0);
    expect(passwordFailures(t.world)).toEqual([0]);

    const late = await pendingByPassword(t.world);
    t.world.clock.advance(TEN_MINUTES + 1);
    expect(await reasonOf(await verify(late.browser, { method: "authenticator", code: await codeFor(t.world, secret) }))).toBe("challenge_expired");
  });
});

describe("TST-0188: the passkey as the second step", () => {
  it("options for the challenge's user only, and their assertion completes the sign-in; another user's passkey is a wrong code", async () => {
    const t = await stepWorld();
    const { userId } = await adaWithAuthenticator(t);
    const own = await newEs256Authenticator();
    await withPasskey(t.world, userId, own);
    const bob = new Browser(t.world);
    expect((await signUp(t, bob, "bob@example.test")).status).toBe(200);
    const bobId = userIdOf(t.world, "bob@example.test");
    const other = await newEs256Authenticator();
    await withPasskey(t.world, bobId, other);

    const { browser, answer } = await pendingByPassword(t.world);
    expect(answer.methods).toEqual(["authenticator", "backup_code", "passkey"]);
    const options = async (): Promise<Record<string, unknown>> => {
      const response = await send(browser, "/passkeys/signin/options");
      expect(response.status).toBe(200);
      return bodyOf(response);
    };

    const first = await options();
    expect(first.allowCredentials).toEqual([{ type: "public-key", id: base64urlEncode(own.credentialId), transports: ["internal"] }]);
    const foreign = await assertion(other, base64urlDecode(first.challenge) as Uint8Array, bobId);
    expect(await reasonOf(await verify(browser, { method: "passkey", credential: foreign }))).toBe("wrong_code");

    const second = await options();
    const credential = await assertion(own, base64urlDecode(second.challenge) as Uint8Array, userId);
    await expectSignedInByStep(t.world, await verify(browser, { method: "passkey", credential }));
  });

  it("a passkey's options outside a pending step are the ordinary sign-in's", async () => {
    const t = await stepWorld();
    const response = await send(new Browser(t.world), "/passkeys/signin/options");
    expect(response.status).toBe(200);
    expect((await bodyOf(response)).allowCredentials).toEqual([]);
  });
});

describe("TST-0206: signin/options with { conditional: true }, {} and no body beside a pending second step", () => {
  /** Ada with an authenticator and a passkey, a browser stopped at her second step, and the step's challenge row. */
  async function pendingWithPasskey(t: StepWorld): Promise<{ readonly browser: Browser; readonly own: Authenticator; readonly userId: string; readonly rowId: string }> {
    const { userId } = await adaWithAuthenticator(t);
    const own = await newEs256Authenticator();
    await withPasskey(t.world, userId, own);
    const { browser } = await pendingByPassword(t.world);
    const rows = t.world.adapter.dump("signInChallenges");
    expect(rows).toHaveLength(1);
    return { browser, own, userId, rowId: rows[0]?._id as string };
  }

  const options = (browser: Browser, body?: string): Promise<Response> =>
    browser.send("/passkeys/signin/options", { method: "POST", ...(body === undefined ? {} : { body }) });

  it("{ conditional: true } beside a live pending cookie: ordinary options, the cookie and its row untouched, and the step still completes", async () => {
    const t = await stepWorld();
    const { browser, own, userId } = await pendingWithPasskey(t);
    const pendingCookie = browser.jar.get(t.world.cookies.names.signin);

    const autofill = await options(browser, JSON.stringify({ conditional: true }));
    expect(autofill.status).toBe(200);
    expect((await bodyOf(autofill)).allowCredentials).toEqual([]);
    expect(cookieLine(autofill, t.world.cookies.names.signin)).toBeUndefined();
    expect(browser.jar.get(t.world.cookies.names.signin)).toBe(pendingCookie);
    expect(challenges(t.world)).toBe(1);

    // The step's own options, then its passkey, still finish the sign-in.
    const step = await options(browser);
    expect((await bodyOf(step)).allowCredentials).toEqual([{ type: "public-key", id: base64urlEncode(own.credentialId), transports: ["internal"] }]);
    const credential = await assertion(own, base64urlDecode((await bodyOf(step)).challenge as string) as Uint8Array, userId);
    await expectSignedInByStep(t.world, await verify(browser, { method: "passkey", credential }));
  });

  it("{ conditional: true } beside a stale pending cookie (its row gone, or expired): ordinary options and the cookie left alone", async () => {
    const t = await stepWorld();
    const { browser, rowId } = await pendingWithPasskey(t);
    await t.world.adapter.transact((tx) => tx.delete("signInChallenges", rowId));
    const gone = await options(browser, JSON.stringify({ conditional: true }));
    expect(gone.status).toBe(200);
    expect((await bodyOf(gone)).allowCredentials).toEqual([]);
    expect(cookieLine(gone, t.world.cookies.names.signin)).toBeUndefined();

    const late = await pendingByPassword(t.world);
    t.world.clock.advance(TEN_MINUTES + 1);
    const expired = await options(late.browser, JSON.stringify({ conditional: true }));
    expect(expired.status).toBe(200);
    expect((await bodyOf(expired)).allowCredentials).toEqual([]);
    expect(cookieLine(expired, t.world.cookies.names.signin)).toBeUndefined();
    expect(late.browser.jar.has(t.world.cookies.names.signin)).toBe(true);
  });

  it("{} and no body beside a live pending cookie: the second step's options for the challenge's user", async () => {
    const t = await stepWorld();
    const { browser, own } = await pendingWithPasskey(t);
    for (const body of ["{}", " { } ", undefined, ""]) {
      const response = await options(browser, body);
      expect(response.status).toBe(200);
      expect((await bodyOf(response)).allowCredentials).toEqual([{ type: "public-key", id: base64urlEncode(own.credentialId), transports: ["internal"] }]);
      expect(cookieLine(response, t.world.cookies.names.signin)).toBeUndefined();
    }
    expect(challenges(t.world)).toBe(1);
  });

  it("{} when the pending row's read gives an outcome storage does not name: 503, and the cookie and its row are kept", async () => {
    const t = await stepWorld();
    const { browser } = await pendingWithPasskey(t);
    const pendingCookie = browser.jar.get(t.world.cookies.names.signin);
    Object.assign(t.world.storage, { readSignInChallenge: async () => ({ outcome: "unknown" }) });
    const response = await options(browser, "{}");
    expect(response.status).toBe(503);
    expect(cookieLine(response, t.world.cookies.names.signin)).toBeUndefined();
    expect(browser.jar.get(t.world.cookies.names.signin)).toBe(pendingCookie);
    expect(challenges(t.world)).toBe(1);
  });

  it("{} beside a stale pending cookie (its row gone, or expired): the cookie cleared and the ordinary options", async () => {
    const t = await stepWorld();
    const { browser, rowId } = await pendingWithPasskey(t);
    await t.world.adapter.transact((tx) => tx.delete("signInChallenges", rowId));
    const gone = await options(browser, "{}");
    expect(gone.status).toBe(200);
    expect((await bodyOf(gone)).allowCredentials).toEqual([]);
    expect(cookieLine(gone, t.world.cookies.names.signin)?.maxAge).toBe(0);
    expect(browser.jar.has(t.world.cookies.names.signin)).toBe(false);

    const late = await pendingByPassword(t.world);
    t.world.clock.advance(TEN_MINUTES + 1);
    const expired = await options(late.browser);
    expect(expired.status).toBe(200);
    expect((await bodyOf(expired)).allowCredentials).toEqual([]);
    expect(cookieLine(expired, t.world.cookies.names.signin)?.maxAge).toBe(0);
  });

  it("any other body is the generic refusal, with no passkey cookie set and the pending cookie and its row untouched", async () => {
    const t = await stepWorld();
    const { browser } = await pendingWithPasskey(t);
    const bodies = [
      '{"conditional":false}',
      '{"conditional":"true"}',
      '{"conditional":1}',
      '{"conditional":true,"email":"ada@example.test"}',
      '{"other":true}',
      '{"conditional":true,"conditional":true}',
      "[]",
      "true",
      "null",
      "not json",
      `{"conditional":true${" ".repeat(300)}}`,
    ];
    for (const body of bodies) {
      const response = await options(browser, body);
      expect(response.status, body).toBe(400);
      expect(await bodyOf(response)).toEqual({ error: "invalid_request" });
      expect(cookieLine(response, t.world.cookies.names.passkey)).toBeUndefined();
      expect(cookieLine(response, t.world.cookies.names.signin)).toBeUndefined();
    }
    expect(browser.jar.has(t.world.cookies.names.signin)).toBe(true);
    expect(challenges(t.world)).toBe(1);
  });
});

describe("TST-0189: the two buckets, the pending cookie elsewhere, and the setting off", () => {
  it("ten wrong codes for one user fill second_factor_user: a right code and the passkey options are then 429 with Retry-After", async () => {
    const t = await stepWorld();
    const { secret, userId } = await adaWithAuthenticator(t);
    await withPasskey(t.world, userId, await newEs256Authenticator());
    for (let round = 0; round < 2; round++) {
      const { browser } = await pendingByPassword(t.world);
      const wrong = await wrongCode(t.world, secret);
      for (let attempt = 0; attempt < 5; attempt++) expect((await verify(browser, { method: "authenticator", code: wrong })).status).toBe(400);
    }
    const { browser } = await pendingByPassword(t.world);
    const limited = await verify(browser, { method: "authenticator", code: await codeFor(t.world, secret) });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await send(browser, "/passkeys/signin/options")).status).toBe(429);
    expect(passwordFailures(t.world)).toEqual([0]);
    expect(t.world.adapter.dump("rateLimits").map((row) => row.key).filter((key) => key.startsWith("second_factor_user:"))).toEqual([bucketKey("second_factor_user", userId)]);
  });

  it("the pending cookie opens no route that needs a session", async () => {
    const t = await stepWorld();
    await adaWithAuthenticator(t);
    const { browser } = await pendingByPassword(t.world);
    for (const path of ["/me", "/sessions"]) expect((await browser.send(path)).status).toBe(401);
    expect((await send(browser, "/account/name", { displayName: "Not Ada" })).status).toBe(401);
    expect((await send(browser, "/second-factor/totp/start")).status).toBe(404);
  });

  it("with secondFactor.enabled off the step's routes are 404 and a password sign-in makes the session as before", async () => {
    const t = await stepWorld({ enabled: false });
    expect((await signUp(t, new Browser(t.world))).status).toBe(200);
    const browser = new Browser(t.world);
    const response = await send(browser, "/email/sign-in/password", { email: ADA, password: PASSWORD });
    expect(Object.keys(await bodyOf(response)).sort()).toEqual(["accessToken", "expiresAt"]);
    expect(cookieLine(response, t.world.cookies.names.signin)).toBeUndefined();
    for (const [path, method] of [["/signin/second-factor", "GET"], ["/signin/second-factor/verify", "POST"], ["/signin/second-factor/cancel", "POST"]] as const) {
      expect((await browser.send(path, { method })).status).toBe(404);
    }
  });
});

describe("set-up during sign-in under secondFactor.required (ARC-0117; review 16 section 16 point 1)", () => {
  it("a user with no way to pass a step sets up an authenticator with the pending cookie; with no address, name or login the label is account", async () => {
    const t = await stepWorld({ required: true });
    const browser = new Browser(t.world);
    const signedUp = await signUp(t, browser);
    expect(signedUp.status).toBe(200);
    const answer = (await bodyOf(signedUp)).secondFactor as Record<string, unknown>;
    expect([answer.step, answer.methods]).toEqual(["set_up", ["authenticator"]]);
    expectPendingOnly(t.world, signedUp);
    expect(liveSessions(t.world)).toBe(0);
    expect(await bodyOf(await browser.send("/signin/second-factor"))).toEqual(answer);
    expect((await verify(browser, { method: "authenticator", code: "000000" })).status).toBe(400);

    const withAddress = await send(browser, "/second-factor/totp/start");
    expect(withAddress.status).toBe(200);
    expect((await bodyOf(withAddress)).uri).toMatch(new RegExp(`^otpauth://totp/app\\.example\\.com:${encodeURIComponent(ADA)}\\?`));

    // Strip the user to nothing that names them: no email account, no display name, no provider account.
    const userId = userIdOf(t.world);
    await t.world.adapter.transact(async (tx) => {
      for (const account of await tx.query("accounts", "by_userId", { userId })) await tx.delete("accounts", account._id);
      await tx.patch("users", userId, { displayName: "" });
    });
    const started = await send(browser, "/second-factor/totp/start");
    expect(started.status).toBe(200);
    const { secret, uri } = (await bodyOf(started)) as { secret: string; uri: string };
    expect(uri.startsWith("otpauth://totp/app.example.com:account?")).toBe(true);

    expect(await reasonOf(await send(browser, "/second-factor/totp/confirm", { code: await wrongCode(t.world, secret) }))).toBe("wrong_code");
    const confirmed = await send(browser, "/second-factor/totp/confirm", { code: await codeFor(t.world, secret) });
    expect(confirmed.status).toBe(200);
    const body = await bodyOf(confirmed);
    expect(Object.keys(body).sort()).toEqual(["accessToken", "backupCodes", "enabled", "expiresAt", "redirect"]);
    expect(body.backupCodes).toHaveLength(10);
    expect(cookieLine(confirmed, t.world.cookies.names.session)?.value.length).toBeGreaterThan(0);
    expect(cookieLine(confirmed, t.world.cookies.names.signin)?.maxAge).toBe(0);
    expect(t.world.adapter.dump("secondFactors")[0]?.confirmedAt).toBe(t.world.clock.now());
    expect([liveSessions(t.world), challenges(t.world)]).toEqual([1, 0]);
  });

  it("start and confirm each count self_service keyed on the challenge's user, a wrong code nothing more; past the limit both are 429", async () => {
    const t = await stepWorld({ required: true });
    const browser = new Browser(t.world);
    expect((await signUp(t, browser)).status).toBe(200);
    const key = bucketKey("self_service", userIdOf(t.world));
    const count = () => t.world.adapter.dump("rateLimits").find((row) => row.key === key)?.count;
    const { secret } = (await bodyOf(await send(browser, "/second-factor/totp/start"))) as { secret: string };
    expect(count()).toBe(1);
    expect(await reasonOf(await send(browser, "/second-factor/totp/confirm", { code: await wrongCode(t.world, secret) }))).toBe("wrong_code");
    expect(count()).toBe(2);
    // Fill the rest of the bucket (30 in 600 seconds): the next start and a right code are refused, nothing stored.
    for (let hit = 2; hit < 30; hit += 1) await t.world.adapter.hitRateLimit(key, 30, 600);
    const started = await send(browser, "/second-factor/totp/start");
    expect([started.status, (await bodyOf(started)).error, started.headers.get("Retry-After") !== null]).toEqual([429, "rate_limited", true]);
    const confirmed = await send(browser, "/second-factor/totp/confirm", { code: await codeFor(t.world, secret) });
    expect([confirmed.status, (await bodyOf(confirmed)).error]).toEqual([429, "rate_limited"]);
    expect([t.world.adapter.dump("secondFactors")[0]?.confirmedAt, liveSessions(t.world), challenges(t.world)]).toEqual([undefined, 0, 1]);
  });

  it("a verify step's pending cookie does not open set-up", async () => {
    const t = await stepWorld({ required: true });
    const browser = new Browser(t.world);
    expect((await signUp(t, browser)).status).toBe(200);
    const { secret } = (await bodyOf(await send(browser, "/second-factor/totp/start"))) as { secret: string };
    expect((await send(browser, "/second-factor/totp/confirm", { code: await codeFor(t.world, secret) })).status).toBe(200);

    const { browser: next, answer } = await pendingByPassword(t.world);
    expect(answer.step).toBe("verify");
    expect((await send(next, "/second-factor/totp/start")).status).toBe(404);
  });
});
