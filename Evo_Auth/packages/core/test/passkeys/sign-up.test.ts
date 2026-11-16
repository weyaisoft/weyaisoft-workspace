// TST-0199 on core's handler and the in-memory adapter: passkey sign-up's three routes (ARC-0128) and the email job's
// message for them (ARC-0129), driven with memorySender and a software authenticator. The first case is review 17
// section 12 point 1's: a known and an unknown address answer alike at start and at five wrong codes, with the same
// storage calls, and no row is left behind.

import { describe, expect, it } from "vitest";
import type { AuthConfigInput } from "../../src/config/index.js";
import { type MemorySender, memorySender } from "../../src/testing/index.js";
import { sha256 } from "../../src/crypto/digest.js";
import { flows } from "../../src/storage/index.js";
import { base64urlDecode, base64urlEncode, utf8 } from "../../src/crypto/encoding.js";
import { Browser, type World, createWorld } from "../handler/support.js";
import { AT, type Authenticator, UP, UV, attestationObject, authData, clientData, concat, newEs256Authenticator } from "./authenticator.js";

const ADA = "ada@example.test";

interface SignUpWorld {
  readonly world: World;
  readonly mail: MemorySender;
}

async function signUpWorld(config: Partial<AuthConfigInput> = {}, emailAuth: Record<string, boolean> = {}): Promise<SignUpWorld> {
  const mail = memorySender();
  const world = await createWorld({
    config: {
      email: { sender: mail },
      emailAuth: { code: true, link: true, signUp: true, ...emailAuth },
      passkeys: { enabled: true, signUp: true },
      ...config,
    },
    // A fixed key for worlds that turn the second factor on; nothing here reads it.
    env: { EVO_AUTH_SECOND_FACTOR_KEY: base64urlEncode(new Uint8Array(32).fill(0x5f)) },
  });
  return { world, mail };
}

function post(browser: Browser, path: string, body: unknown): Promise<Response> {
  return browser.send(path, { method: "POST", body: JSON.stringify(body) });
}

/** A user with an email account for the address, as an earlier sign-up made one. */
async function emailAccount(world: World, address: string): Promise<string> {
  return world.adapter.transact(async (tx) => {
    const now = tx.now();
    const userId = await tx.insert("users", { displayName: "Ada", avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} });
    await tx.insert("accounts", { userId, provider: "email", providerUserId: address, login: address, linkedAt: now, email: address, emailLower: address, emailVerified: true });
    return userId;
  });
}

describe("TST-0199: passkey sign-up's routes", () => {
  it("answers a known and an unknown address alike at start and at five wrong codes, with the same storage calls, and leaves no row (point 1)", async () => {
    const run = async (known: boolean) => {
      const { world, mail } = await signUpWorld();
      if (known) await emailAccount(world, ADA);
      const browser = new Browser(world);
      const trace: unknown[] = [];
      const step = async (path: string, body: unknown) => {
        const before = world.calls.length;
        const response = await post(browser, path, body);
        const names = response.headers.getSetCookie().map((line) => line.slice(0, line.indexOf("=")));
        trace.push({
          status: response.status,
          body: await response.clone().json(),
          cookies: names,
          calls: world.calls.slice(before).map((call) => [call.operation, ...call.tx]),
        });
      };
      await step("/passkeys/sign-up/start", { email: ADA });
      await world.runJobs();
      const sent = mail.lastTo(ADA)?.code;
      const wrong = sent === "000000" ? "111111" : "000000";
      for (let n = 0; n < 5; n += 1) await step("/passkeys/sign-up/options", { code: wrong });
      return { trace, rows: world.adapter.dump("emailChallenges").length, users: world.adapter.dump("users").length, mail: mail.messages.map((message) => message.type) };
    };
    const known = await run(true);
    const unknown = await run(false);
    expect(known.trace).toEqual(unknown.trace);
    expect(known.trace.map((entry) => (entry as { body: unknown }).body)).toEqual([
      { sent: true },
      { error: "invalid_request", reason: "wrong_code" },
      { error: "invalid_request", reason: "wrong_code" },
      { error: "invalid_request", reason: "wrong_code" },
      { error: "invalid_request", reason: "wrong_code" },
      { error: "invalid_request", reason: "too_many_attempts" },
    ]);
    expect([known.rows, unknown.rows]).toEqual([0, 0]);
    expect([known.users, unknown.users]).toEqual([1, 0]);
    expect(known.mail).toEqual(["existing_account_notice"]);
    expect(unknown.mail).toEqual(["sign_up"]);
  });
});

const ORIGIN = "https://app.example.com";
const RP_ID = "app.example.com";

/** The address's code, from the last message memorySender kept for it. */
function codeOf(mail: MemorySender, address = ADA): string {
  const code = mail.lastTo(address)?.code;
  if (code === undefined) throw new Error("test: no code was sent");
  return code;
}

/** The link token of the last message to the address, and the parameter it was under. */
function linkOf(mail: MemorySender, address = ADA): { readonly token: string; readonly parameter: string } {
  const url = new URL(mail.lastTo(address)?.url as string);
  const [parameter, token] = [...url.searchParams.entries()][0] as [string, string];
  return { token, parameter };
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.clone().json()) as Record<string, unknown>;
}

/** Starts a sign-up for the address and runs the email job, as the host does after the answer. */
async function startSignUp(browser: Browser, address = ADA): Promise<Response> {
  const response = await post(browser, "/passkeys/sign-up/start", { email: address });
  await browser.world.runJobs();
  return response;
}

/** The creation response a software authenticator makes for these options. */
async function registrationCredential(auth: Authenticator, options: Record<string, unknown>, origin = ORIGIN): Promise<Record<string, unknown>> {
  const challenge = base64urlDecode(options.challenge) as Uint8Array;
  const data = clientData({ type: "webauthn.create", challenge, origin });
  const authenticatorData = await authData({ rpId: RP_ID, flags: UP | UV | AT, attested: { credentialId: auth.credentialId, cose: auth.cose } });
  const id = base64urlEncode(auth.credentialId);
  return {
    id,
    rawId: id,
    type: "public-key",
    response: { clientDataJSON: base64urlEncode(data), attestationObject: base64urlEncode(attestationObject(authenticatorData)), transports: ["internal"] },
    clientExtensionResults: {},
    authenticatorAttachment: "platform",
  };
}

/** The assertion a software authenticator makes for these request options, with this user handle as text. */
async function assertionCredential(auth: Authenticator, options: Record<string, unknown>, userHandle: string | null, signCount = 0): Promise<Record<string, unknown>> {
  const challenge = base64urlDecode(options.challenge) as Uint8Array;
  const data = clientData({ type: "webauthn.get", challenge, origin: ORIGIN });
  const authenticatorData = await authData({ rpId: RP_ID, flags: UP | UV, signCount });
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
      userHandle: userHandle === null ? null : base64urlEncode(utf8(userHandle)),
    },
    clientExtensionResults: {},
  };
}

/** A whole sign-up by code in one browser: start, the code, options, the passkey; returns the verify answer and the handle. */
async function signUpByCode(world: World, mail: MemorySender, browser: Browser, auth: Authenticator, address = ADA) {
  await startSignUp(browser, address);
  const options = await post(browser, "/passkeys/sign-up/options", { code: codeOf(mail, address) });
  expect(options.status).toBe(200);
  const json = await bodyOf(options);
  const handle = new TextDecoder().decode(base64urlDecode((json.user as { id: string }).id) as Uint8Array);
  const verified = await post(browser, "/passkeys/sign-up/verify", { name: "Passkey on Windows", credential: await registrationCredential(auth, json) });
  return { verified, handle, options: json };
}

/** The sign_up_passkey rows' attempts. */
function attemptsOf(world: World): number[] {
  return world.adapter.dump("emailChallenges").filter((row) => row.purpose === "sign_up_passkey").map((row) => row.attempts);
}

describe("TST-0199: a whole passkey sign-up", () => {
  it("signs a new person up by code, with the handle as user.id, and they sign in again with the passkey; secondFactor.required asks nothing of them", async () => {
    const { world, mail } = await signUpWorld({ secondFactor: { enabled: true, required: true } });
    const browser = new Browser(world);
    const auth = await newEs256Authenticator();
    const { verified, handle, options } = await signUpByCode(world, mail, browser, auth);

    // The options (ARC-0128): the handle as the UTF-8 bytes of 22 base64url characters, the address and its local part.
    expect(handle).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(options).toMatchObject({
      rp: { id: RP_ID },
      user: { name: ADA, displayName: "ada" },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      attestation: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      excludeCredentials: [],
    });

    expect(verified.status).toBe(200);
    expect(Object.keys(await bodyOf(verified)).sort()).toEqual(["accessToken", "expiresAt"]);
    expect(browser.jar.has(world.cookies.names.email)).toBe(false);
    expect(browser.jar.has(world.cookies.names.passkey)).toBe(false);
    expect(browser.jar.has(world.cookies.names.session)).toBe(true);
    const [user] = world.adapter.dump("users");
    expect([user?.displayName, user?.passkeyUserHandle, world.adapter.dump("passkeys").length]).toEqual(["ada", handle, 1]);
    expect(world.adapter.dump("authEvents").map((event) => event.type)).toEqual(["sign_up", "passkey_added", "sign_in"]);
    // No sign_in_account bucket, and no pending second step under secondFactor.required (point 10).
    expect(world.adapter.dump("rateLimits").map((row) => row.key.split(":")[0]).sort()).toEqual(["email_recipient", "email_send", "email_sign_up"]);
    expect(world.adapter.dump("signInChallenges")).toEqual([]);

    // Signed out, the passkey signs in with the handle and only with it.
    const elsewhere = new Browser(world);
    const signIn = async (userHandle: string | null) => {
      const request = await post(elsewhere, "/passkeys/signin/options", {});
      return post(elsewhere, "/passkeys/signin/verify", { credential: await assertionCredential(auth, await bodyOf(request), userHandle) });
    };
    expect((await signIn(user?._id as string)).status).toBe(400);
    expect((await signIn(null)).status).toBe(400);
    expect((await signIn(handle)).status).toBe(200);

    // A passkey added later from the profile carries the same handle (ARC-0127).
    await world.adapter.transact(async (tx) => {
      for (const session of await tx.query("sessions", "by_userId", { eq: [user?._id as string] })) await tx.patch("sessions", session._id, { lastVerifiedAt: tx.now() });
    });
    const added = await browser.send("/passkeys/register/options", { method: "POST", bearer: browser.accessToken() });
    expect(added.status).toBe(200);
    expect(((await bodyOf(added)).user as { id: string }).id).toBe(base64urlEncode(utf8(handle)));
  });

  it("signs a new person up by the link in the browser that asked, and refuses it elsewhere without counting", async () => {
    const { world, mail } = await signUpWorld();
    const asking = new Browser(world);
    await startSignUp(asking);
    const { token, parameter } = linkOf(mail);
    expect(parameter).toBe("evo_passkey_sign_up");
    expect(mail.lastTo(ADA)?.url?.startsWith("https://app.example.com/sign-in?evo_passkey_sign_up=")).toBe(true);
    expect(mail.lastTo(ADA)?.type).toBe("sign_up");

    const other = new Browser(world);
    const elsewhere = await post(other, "/passkeys/sign-up/options", { token });
    expect(await bodyOf(elsewhere)).toEqual({ error: "invalid_request", reason: "email_other_browser" });
    expect(attemptsOf(world)).toEqual([0]);

    const here = await post(asking, "/passkeys/sign-up/options", { token });
    expect(here.status).toBe(200);
    // The link opened twice in this browser gives fresh options on the proved row (point 12).
    const again = await post(asking, "/passkeys/sign-up/options", { token });
    expect(again.status).toBe(200);
    expect((await bodyOf(again)).challenge).not.toBe((await bodyOf(here)).challenge);
    expect(((await bodyOf(again)).user as { id: string }).id).toBe(((await bodyOf(here)).user as { id: string }).id);
    const verified = await post(asking, "/passkeys/sign-up/verify", { name: "Laptop", credential: await registrationCredential(await newEs256Authenticator(), await bodyOf(again)) });
    expect(verified.status).toBe(200);
    // The used link elsewhere is a dead link.
    expect(await bodyOf(await post(new Browser(world), "/passkeys/sign-up/options", { token }))).toEqual({ error: "invalid_request" });
  });

  it("refuses a code from a browser without the email cookie with the generic 404, counting nothing, and {} before the proof as an uncounted wrong code", async () => {
    const { world, mail } = await signUpWorld();
    const browser = new Browser(world);
    await startSignUp(browser);
    const code = codeOf(mail);
    const stranger = await post(new Browser(world), "/passkeys/sign-up/options", { code });
    expect(stranger.status).toBe(404);
    expect(await bodyOf(stranger)).toEqual({ error: "not_found" });
    expect(await bodyOf(await post(browser, "/passkeys/sign-up/options", {}))).toEqual({ error: "invalid_request", reason: "wrong_code" });
    expect(attemptsOf(world)).toEqual([0]);
    expect((await post(browser, "/passkeys/sign-up/options", { code })).status).toBe(200);
    // {} on the proved row gives fresh options; a code on it is treated as {}.
    expect((await post(browser, "/passkeys/sign-up/options", {})).status).toBe(200);
    expect((await post(browser, "/passkeys/sign-up/options", { code: code === "000000" ? "111111" : "000000" })).status).toBe(200);
    expect(attemptsOf(world)).toEqual([0]);
    // A proved row lives 5 minutes, and the email cookie sealed again with it: past that, the generic 404, as the
    // email-code routes answer a lapsed cookie.
    world.clock.advance(300_000);
    expect(await bodyOf(await post(browser, "/passkeys/sign-up/options", {}))).toEqual({ error: "not_found" });
  });

  it("lets only the second of two starts for one address work, in any browser", async () => {
    const { world, mail } = await signUpWorld();
    const first = new Browser(world);
    await startSignUp(first);
    const firstCode = codeOf(mail);
    const second = new Browser(world);
    await startSignUp(second);
    expect((await post(first, "/passkeys/sign-up/options", { code: firstCode })).status).toBe(404);
    expect((await post(second, "/passkeys/sign-up/options", { code: codeOf(mail) })).status).toBe(200);
  });

  it("at verify: a missing passkey cookie and a bad name count nothing, a failed ceremony counts, and address_taken and passkey_exists are answers", async () => {
    const { world, mail } = await signUpWorld();
    const browser = new Browser(world);
    await startSignUp(browser);
    const options = await bodyOf(await post(browser, "/passkeys/sign-up/options", { code: codeOf(mail) }));
    const auth = await newEs256Authenticator();
    const credential = await registrationCredential(auth, options);
    const passkeyCookie = browser.jar.get(world.cookies.names.passkey) as string;

    expect(await bodyOf(await post(browser, "/passkeys/sign-up/verify", { name: "", credential }))).toEqual({ error: "invalid_request", reason: "passkey_name" });
    browser.jar.delete(world.cookies.names.passkey);
    expect(await bodyOf(await post(browser, "/passkeys/sign-up/verify", { name: "Laptop", credential }))).toEqual({ error: "invalid_request", reason: "passkey_failed" });
    expect(attemptsOf(world)).toEqual([0]);

    browser.jar.set(world.cookies.names.passkey, passkeyCookie);
    const wrongOrigin = await registrationCredential(auth, options, "https://evil.example.com");
    const failed = await post(browser, "/passkeys/sign-up/verify", { name: "Laptop", credential: wrongOrigin });
    expect(await bodyOf(failed)).toEqual({ error: "invalid_request", reason: "passkey_failed" });
    expect(failed.headers.getSetCookie().some((line) => line.startsWith(`${world.cookies.names.passkey}=;`) || /Max-Age=0/.test(line))).toBe(true);
    expect(attemptsOf(world)).toEqual([1]);
    expect(browser.jar.has(world.cookies.names.email)).toBe(true);

    // The address gets an account meanwhile: address_taken, nothing counted, no second user.
    const fresh = await bodyOf(await post(browser, "/passkeys/sign-up/options", {}));
    await emailAccount(world, ADA);
    const taken = await post(browser, "/passkeys/sign-up/verify", { name: "Laptop", credential: await registrationCredential(auth, fresh) });
    expect(await bodyOf(taken)).toEqual({ error: "invalid_request", reason: "address_taken" });
    expect(attemptsOf(world)).toEqual([1]);
    expect(world.adapter.dump("users")).toHaveLength(1);

    // A credential stored already: passkey_exists.
    const bob = new Browser(world);
    const bobAuth = await newEs256Authenticator();
    expect((await signUpByCode(world, mail, bob, bobAuth, "bob@example.test")).verified.status).toBe(200);
    const carol = new Browser(world);
    await startSignUp(carol, "carol@example.test");
    const carolOptions = await bodyOf(await post(carol, "/passkeys/sign-up/options", { code: codeOf(mail, "carol@example.test") }));
    const exists = await post(carol, "/passkeys/sign-up/verify", { name: "Laptop", credential: await registrationCredential(bobAuth, carolOptions) });
    expect(await bodyOf(exists)).toEqual({ error: "invalid_request", reason: "passkey_exists" });
  });

  it("at verify: a malformed body is passkey_failed and counts nothing, since no ceremony was checked", async () => {
    const { world, mail } = await signUpWorld();
    const browser = new Browser(world);
    await startSignUp(browser);
    const options = await bodyOf(await post(browser, "/passkeys/sign-up/options", { code: codeOf(mail) }));
    const credential = await registrationCredential(await newEs256Authenticator(), options);
    const before = world.calls.length;
    for (const body of [{ name: "Laptop" }, { name: "Laptop", credential: "not a credential" }, { name: "Laptop", credential, extra: true }]) {
      expect(await bodyOf(await post(browser, "/passkeys/sign-up/verify", body))).toEqual({ error: "invalid_request", reason: "passkey_failed" });
    }
    expect(world.calls.slice(before).map((call) => call.operation)).toEqual([]);
    expect(attemptsOf(world)).toEqual([0]);
  });

  it("counts email_sign_up, email_send and email_recipient in that order, refuses at a full email_sign_up before the other two count, and records nothing at start or options", async () => {
    const { world, mail } = await signUpWorld({ rateLimits: { email_sign_up: { limit: 1, windowSeconds: 3600 } } });
    const browser = new Browser(world);
    await startSignUp(browser);
    expect(world.calls.filter((call) => call.operation === "hitRateLimit").map((call) => String(call.args[0]).split(":")[0])).toEqual(["email_sign_up", "email_send", "email_recipient"]);
    await post(browser, "/passkeys/sign-up/options", { code: codeOf(mail) });
    expect(world.adapter.dump("authEvents")).toEqual([]);
    const before = world.calls.length;
    const full = await post(browser, "/passkeys/sign-up/start", { email: "bob@example.test" });
    expect(full.status).toBe(429);
    expect(full.headers.get("retry-after")).toMatch(/^[1-9][0-9]*$/);
    expect(world.calls.slice(before).map((call) => [call.operation, String(call.args[0]).split(":")[0]])).toEqual([["hitRateLimit", "email_sign_up"]]);
  });

  it("sends a code always and a link only while emailAuth.link is on, and the three paths are not found with passkeys.signUp off", async () => {
    const { world, mail } = await signUpWorld({}, { link: false });
    await startSignUp(new Browser(world));
    expect(mail.lastTo(ADA)?.code).toMatch(/^[0-9]{6}$/);
    expect(mail.lastTo(ADA)?.url).toBeUndefined();

    const off = await signUpWorld({ passkeys: { enabled: true } });
    for (const path of ["/passkeys/sign-up/start", "/passkeys/sign-up/options", "/passkeys/sign-up/verify"]) {
      expect((await post(new Browser(off.world), path, { email: ADA })).status).toBe(404);
    }
  });
});

describe("TST-0199: races, another row's cookie and an owner who may not sign in", () => {
  it("gives two verifies of one row at once one user, and answers the other address_taken", async () => {
    const { world, mail } = await signUpWorld();
    const browser = new Browser(world);
    await startSignUp(browser);
    const first = await bodyOf(await post(browser, "/passkeys/sign-up/options", { code: codeOf(mail) }));
    const firstCookie = browser.jar.get(world.cookies.names.passkey) as string;
    const second = await bodyOf(await post(browser, "/passkeys/sign-up/options", {}));
    const secondCookie = browser.jar.get(world.cookies.names.passkey) as string;
    const emailCookie = browser.jar.get(world.cookies.names.email) as string;
    const send = (cookie: string, credential: Record<string, unknown>) => {
      const other = new Browser(world);
      other.jar.set(world.cookies.names.email, emailCookie);
      other.jar.set(world.cookies.names.passkey, cookie);
      return post(other, "/passkeys/sign-up/verify", { name: "Laptop", credential });
    };
    const answers = await Promise.all([
      send(firstCookie, await registrationCredential(await newEs256Authenticator(), first)),
      send(secondCookie, await registrationCredential(await newEs256Authenticator(), second)),
    ]);
    const bodies = await Promise.all(answers.map(bodyOf));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    expect(bodies.find((body) => "error" in body)).toEqual({ error: "invalid_request", reason: "address_taken" });
    expect([world.adapter.dump("users").length, world.adapter.dump("passkeys").length]).toEqual([1, 1]);
  });

  it("refuses a passkey cookie of another sign-up's row as passkey_failed without counting either row", async () => {
    const { world, mail } = await signUpWorld();
    const ada = new Browser(world);
    await startSignUp(ada);
    const adaOptions = await bodyOf(await post(ada, "/passkeys/sign-up/options", { code: codeOf(mail) }));
    const bob = new Browser(world);
    await startSignUp(bob, "bob@example.test");
    await post(bob, "/passkeys/sign-up/options", { code: codeOf(mail, "bob@example.test") });
    ada.jar.set(world.cookies.names.passkey, bob.jar.get(world.cookies.names.passkey) as string);
    const answer = await post(ada, "/passkeys/sign-up/verify", { name: "Laptop", credential: await registrationCredential(await newEs256Authenticator(), adaOptions) });
    expect(await bodyOf(answer)).toEqual({ error: "invalid_request", reason: "passkey_failed" });
    expect(attemptsOf(world)).toEqual([0, 0]);
    expect(world.adapter.dump("users")).toEqual([]);
  });

  it("sends a banned owner's address nothing, keeps the row, and answers start as for any address", async () => {
    const { world, mail } = await signUpWorld();
    const userId = await emailAccount(world, ADA);
    await world.adapter.transact((tx) => tx.patch("users", userId, { bannedAt: tx.now() }));
    const browser = new Browser(world);
    const answer = await startSignUp(browser);
    expect([answer.status, await bodyOf(answer)]).toEqual([200, { sent: true }]);
    expect(mail.messages).toEqual([]);
    expect(world.adapter.dump("emailChallenges").map((row) => [row.purpose, row.noticedAt])).toEqual([["sign_up_passkey", undefined]]);
  });

  it("sends a known address its notice once and the claim answers nothing for that row again, nor for a proved one", async () => {
    const { world, mail } = await signUpWorld();
    await emailAccount(world, ADA);
    const browser = new Browser(world);
    await startSignUp(browser);
    expect(mail.messages.map((message) => message.type)).toEqual(["existing_account_notice"]);
    const [row] = world.adapter.dump("emailChallenges");
    expect([typeof row?.noticedAt, row?.codeHash, row?.linkHash]).toEqual(["number", undefined, undefined]);
    expect((await world.adapter.transact((tx) => flows.claimEmailChallenge(tx, row?._id as string, true, "c".repeat(43), null))).outcome).toBe("none");

    const other = new Browser(world);
    await startSignUp(other, "bob@example.test");
    await post(other, "/passkeys/sign-up/options", { code: codeOf(mail, "bob@example.test") });
    const proved = world.adapter.dump("emailChallenges").find((candidate) => candidate.emailLower === "bob@example.test");
    expect((await world.adapter.transact((tx) => flows.claimEmailChallenge(tx, proved?._id as string, true, "c".repeat(43), null))).outcome).toBe("none");
  });
});
