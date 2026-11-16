// TST-0158 on the Convex component, through registerRoutes' HTTP actions under convex-test: a code read from
// memorySender() signs in once; a link signs in, posted by the sign-in page, from the browser that asked and answers the other-browser result from
// another; and with email.sender a reference to the app's internal action, the email job sends through ctx.runAction.
// The challenge rows hold no code or token. The code route only schedules the app's email job (review 15 section 5, the
// code route's timing): each case runs the due scheduled functions after the answer, and the last shows the answer
// arriving before the sender is called for a known, a banned and an unknown address, and the job's one argument.
// Passkey sign-up (TST-0199, TST-0200) runs through the same routes: registerRoutes refuses it without the email job,
// its paths are not found while it is off, and a person signs up by code with a software authenticator.

import { httpRouter } from "convex/server";
import { describe, expect, it } from "vitest";
import type { EmailMessage } from "@evo-auth/core";
import { type MemorySender, memorySender } from "@evo-auth/core/testing";
import { AT, type Authenticator, UP, UV, attestationObject, authData, clientData, newEs256Authenticator } from "../../../core/test/passkeys/authenticator.js";
import { registerRoutes } from "../../src/client/index.js";
import { components, internal } from "./app/_generated/api.js";
import { control } from "./control.js";
import { createFakeGithub } from "./fake-github.js";
import { Browser, appRows, componentRows, createWorld, makeConfig, pendingJobs, runDueJobs, type World } from "./support.js";

const ADA = "ada@example.com";

function post(browser: Browser, path: string, body: unknown) {
  return browser.send(`${browser.world.config.basePath}${path}`, { method: "POST", body: JSON.stringify(body) });
}

/** Asks for a code, then runs the email job the route scheduled, as the deployment's scheduler does after the answer. */
async function askForCode(browser: Browser, address = ADA): Promise<Response> {
  const response = await post(browser, "/email/sign-in/code", { email: address });
  await runDueJobs(browser.world);
  return response;
}

/** Nothing secret in any argument the app sent to a component function: not a key, the pepper or a code. */
function expectNothingSecretSent(world: World, extra: readonly string[]): void {
  const sent = JSON.stringify(world.sent.map((call) => call.args));
  for (const value of [...world.env.secrets, ...extra]) expect(sent.includes(value)).toBe(false);
}

/** The token a link carries; the app's sign-in page posts it to /email/verify-link. */
function tokenOf(world: World, url: string): string {
  const link = new URL(url);
  expect(`${link.origin}${link.pathname}`).toBe(`${world.origin}${world.config.signInUrl}`);
  return link.searchParams.get("evo_email_link") as string;
}

describe("TST-0158: email codes and links on the Convex component", () => {
  it("signs in with the code memorySender received, once, and stores neither the code nor the link token", async () => {
    const mail = memorySender();
    const world = await createWorld({ config: { email: { sender: mail }, emailAuth: { code: true, link: true, signUp: true } } });
    const browser = new Browser(world);
    expect((await askForCode(browser)).status).toBe(200);
    const message = mail.lastTo(ADA);
    expect(message?.code).toMatch(/^\d{6}$/);
    const token = new URL(message?.url as string).searchParams.get("evo_email_link") as string;
    const stored = JSON.stringify(await componentRows(world, "emailChallenges"));
    expect(stored).not.toContain(message?.code as string);
    expect(stored).not.toContain(token);

    const emailName = [...browser.jar.keys()].find((name) => name.endsWith("_email")) as string;
    const emailCookie = browser.jar.get(emailName) as string;
    const signedIn = await post(browser, "/email/verify", { code: message?.code });
    expect(signedIn.status).toBe(200);
    expect(browser.cookie("uat")).toBeDefined();
    const accounts = await componentRows(world, "accounts");
    expect(accounts.map((account) => [account.provider, account.login])).toEqual([["email", ADA]]);

    // The code works once, even with the email cookie put back.
    browser.jar.set(emailName, emailCookie);
    const reused = await post(browser, "/email/verify", { code: message?.code });
    expect(reused.status).toBe(400);
  });

  it("signs in with the link only in the browser that asked", async () => {
    const mail = memorySender();
    const world = await createWorld({ config: { email: { sender: mail }, emailAuth: { link: true, signUp: true } } });
    const asker = new Browser(world);
    await askForCode(asker);
    const url = mail.lastTo(ADA)?.url as string;
    expect(mail.lastTo(ADA)?.code).toBeUndefined();

    const token = tokenOf(world, url);
    const other = await post(new Browser(world), "/email/verify-link", { token });
    expect(other.status).toBe(400);
    expect(await other.json()).toMatchObject({ error: "invalid_request", reason: "email_other_browser" });

    const same = await post(asker, "/email/verify-link", { token });
    expect(same.status).toBe(200);
    expect(asker.cookie("uat")).toBeDefined();
  });

  it("TST-0216: a password sign-up's link sets a free username and answers usernameTaken for a taken one", async () => {
    const mail = memorySender();
    const world = await createWorld({
      config: { email: { sender: mail }, emailAuth: { password: true, link: true, signUp: true }, password: { breachCheck: false }, usernames: { enabled: true } },
    });
    const signUpByLink = async (address: string, username: string) => {
      const browser = new Browser(world);
      expect((await post(browser, "/email/sign-up", { email: address, password: "a long enough passphrase", username })).status).toBe(200);
      await runDueJobs(world);
      return post(browser, "/email/verify-link", { token: tokenOf(world, mail.lastTo(address)?.url as string) });
    };
    const free = await signUpByLink(ADA, "ada");
    expect(free.status).toBe(200);
    expect(Object.keys((await free.json()) as object).sort()).toEqual(["accessToken", "expiresAt"]);
    const taken = await signUpByLink("bob@example.com", "ada");
    expect(taken.status).toBe(200);
    expect(await taken.json()).toMatchObject({ usernameTaken: true });
    const users = await componentRows(world, "users");
    expect(users.filter((row) => row.username === "ada")).toHaveLength(1);
    expect(users).toHaveLength(2);
  });

  it("sends through the app's internal action with ctx.runAction when email.sender is its reference, passing it the deadline", async () => {
    const world = await createWorld({ config: { email: { sender: internal.email.sendEmail as object }, emailAuth: { code: true, signUp: true } } });
    const browser = new Browser(world);
    const before = Date.now();
    expect((await askForCode(browser)).status).toBe(200);
    const after = Date.now();
    expect(control.mail.map((message) => [message.type, message.to])).toEqual([["sign_in", ADA]]);
    // The action cannot be given the AbortSignal, so it is given the time the job stops waiting, 30 s after the send began.
    const { deadline } = control.mail[0] as EmailMessage & { deadline?: unknown };
    expect(typeof deadline).toBe("number");
    expect(deadline as number).toBeGreaterThanOrEqual(before + 30_000);
    expect(deadline as number).toBeLessThanOrEqual(after + 30_000);
    const signedIn = await post(browser, "/email/verify", { code: control.mail[0]?.code });
    expect(signedIn.status).toBe(200);
  });

  it("answers before the sender is called, for a known, a banned and an unknown address, and the job then mails only the known one", async () => {
    // A sender that says when it is entered and returns only when the test lets it.
    const calls: EmailMessage[] = [];
    let entered: (message: EmailMessage) => void = () => undefined;
    const enteredOnce = new Promise<EmailMessage>((resolve) => (entered = resolve));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const sender = async (message: EmailMessage): Promise<void> => {
      calls.push(message);
      entered(message);
      await gate;
    };
    const world = await createWorld({ config: { email: { sender }, emailAuth: { code: true, link: true, signUp: false } } });
    await world.t.runInComponent("evoauth", async (ctx: { db: { insert(table: string, row: Record<string, unknown>): Promise<string> } }) => {
      const now = Date.now();
      const user = { avatarUrl: null, createdAt: now, updatedAt: now, publicMetadata: {}, privateMetadata: {} };
      const ada = await ctx.db.insert("users", { ...user, displayName: "Ada" });
      const banned = await ctx.db.insert("users", { ...user, displayName: "Banned", bannedAt: now });
      await ctx.db.insert("accounts", { userId: ada, provider: "email", providerUserId: ADA, login: ADA, linkedAt: now });
      await ctx.db.insert("accounts", { userId: banned, provider: "email", providerUserId: "banned@example.com", login: "banned@example.com", linkedAt: now });
    });

    const addresses = [ADA, "banned@example.com", "nobody@example.com"];
    const browsers = new Map<string, Browser>();
    for (const address of addresses) {
      const browser = new Browser(world);
      browsers.set(address, browser);
      const response = await post(browser, "/email/sign-in/code", { email: address });
      expect([response.status, await response.json()]).toEqual([200, { sent: true }]);
      expect([...browser.jar.keys()].some((name) => name.endsWith("_email"))).toBe(true);
    }
    // Every answer has arrived and the sender has not been called: each address has a row without hashes and one
    // scheduled run of the app's email job whose only argument is the row's id.
    expect(calls).toHaveLength(0);
    const challenges = await componentRows(world, "emailChallenges");
    expect(challenges.map((row) => [row.emailLower, row.codeHash, row.linkHash])).toEqual(addresses.map((address) => [address, undefined, undefined]));
    const emailJobs = (await pendingJobs(world)).filter((job) => job.name === "email:emailJob");
    expect(emailJobs.map((job) => job.args)).toEqual(challenges.map((row) => [{ challengeId: row._id }]));

    const running = runDueJobs(world);
    const message = await enteredOnce;
    expect(message.to).toBe(ADA);
    release();
    await running;
    expect(calls.map((each) => each.to)).toEqual([ADA]);
    const after = await componentRows(world, "emailChallenges");
    expect(after.map((row) => [row.emailLower, row.codeHash === undefined, row.linkHash === undefined])).toEqual([
      [ADA, false, false],
      ["banned@example.com", true, true],
      ["nobody@example.com", true, true],
    ]);
    const token = new URL(message.url as string).searchParams.get("evo_email_link") as string;
    const stored = JSON.stringify([after, await pendingJobs(world)]);
    for (const secret of [message.code as string, token]) expect(stored.includes(secret)).toBe(false);

    // The banned and the unknown address get the generic refusal for any code; the known address's code works.
    for (const address of addresses.slice(1)) {
      const refused = await post(browsers.get(address) as Browser, "/email/verify", { code: message.code });
      expect([refused.status, await refused.json()]).toEqual([400, { error: "invalid_request" }]);
    }
    expect(await componentRows(world, "users")).toHaveLength(2);
    expect((await post(browsers.get(ADA) as Browser, "/email/verify", { code: message.code })).status).toBe(200);
  });

  it("writes only the link's hash when only links are on, and refuses a code at /email/verify, which is not mounted", async () => {
    const mail = memorySender();
    const world = await createWorld({ config: { email: { sender: mail }, emailAuth: { link: true, signUp: true } } });
    const browser = new Browser(world);
    await askForCode(browser);
    const [row] = await componentRows(world, "emailChallenges");
    expect([row?.codeHash, typeof row?.linkHash]).toEqual([undefined, "string"]);
    expect(mail.lastTo(ADA)?.code).toBeUndefined();
    expect((await post(browser, "/email/verify", { code: "123456" })).status).toBe(404);
  });
});

/** The creation response a software authenticator makes for these sign-up options, on the test world's origin. */
async function registrationCredential(world: World, auth: Authenticator, options: Record<string, unknown>): Promise<Record<string, unknown>> {
  const challenge = Uint8Array.from(Buffer.from(options.challenge as string, "base64url"));
  const data = clientData({ type: "webauthn.create", challenge, origin: world.origin });
  const rpId = new URL(world.origin).hostname;
  const authenticatorData = await authData({ rpId, flags: UP | UV | AT, attested: { credentialId: auth.credentialId, cose: auth.cose } });
  const id = Buffer.from(auth.credentialId).toString("base64url");
  return {
    id,
    rawId: id,
    type: "public-key",
    response: { clientDataJSON: Buffer.from(data).toString("base64url"), attestationObject: Buffer.from(attestationObject(authenticatorData)).toString("base64url"), transports: ["internal"] },
    clientExtensionResults: {},
    authenticatorAttachment: "platform",
  };
}

describe("TST-0199 and TST-0200: passkey sign-up on the Convex component", () => {
  const signUpConfig = (mail: MemorySender, passkeys: Record<string, boolean> = { enabled: true, signUp: true }) => ({
    config: { email: { sender: mail }, emailAuth: { code: true, link: true, signUp: true }, passkeys },
  });

  it("refuses registerRoutes without emailJob while passkeys.signUp is on, naming it", () => {
    const fake = createFakeGithub();
    const sender = memorySender();
    const attempt = () =>
      registerRoutes(httpRouter(), components.evoauth, {
        config: makeConfig(fake, "proxy", { email: { sender }, emailAuth: { signUp: true, link: true }, passkeys: { enabled: true, signUp: true } }),
      });
    expect(attempt).toThrow("registerRoutes: options.emailJob must be given because emailAuth.link and passkeys.signUp are true:");
  });

  it("answers the three paths with 404 while passkeys.signUp is off", async () => {
    const world = await createWorld(signUpConfig(memorySender(), { enabled: true }));
    for (const path of ["/passkeys/sign-up/start", "/passkeys/sign-up/options", "/passkeys/sign-up/verify"]) {
      expect((await post(new Browser(world), path, { email: ADA })).status).toBe(404);
    }
  });

  it("signs a new person up with the code and a passkey, writing the user, account, passkey and handle in the component and firing onUserCreated", async () => {
    const mail = memorySender();
    const world = await createWorld(signUpConfig(mail));
    const browser = new Browser(world);
    expect((await post(browser, "/passkeys/sign-up/start", { email: ADA })).status).toBe(200);
    await runDueJobs(world);
    const message = mail.lastTo(ADA);
    expect(message?.type).toBe("sign_up");
    expect(new URL(message?.url as string).searchParams.has("evo_passkey_sign_up")).toBe(true);
    const stored = JSON.stringify(await componentRows(world, "emailChallenges"));
    expect(stored).not.toContain(message?.code as string);

    const options = await post(browser, "/passkeys/sign-up/options", { code: message?.code });
    expect(options.status).toBe(200);
    const json = (await options.json()) as Record<string, unknown>;
    const handle = Buffer.from((json.user as { id: string }).id, "base64url").toString("utf8");
    expect(handle).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const auth = await newEs256Authenticator();
    const verified = await post(browser, "/passkeys/sign-up/verify", { name: "Laptop", credential: await registrationCredential(world, auth, json) });
    expect(verified.status).toBe(200);
    expect(browser.cookie("uat")).toBeDefined();

    const [user] = await componentRows(world, "users");
    expect(user?.passkeyUserHandle).toBe(handle);
    expect((await componentRows(world, "accounts")).map((account) => [account.provider, account.login, account.emailVerified])).toEqual([["email", ADA, true]]);
    expect(await componentRows(world, "passkeys")).toHaveLength(1);
    expect(await componentRows(world, "emailChallenges")).toEqual([]);
    expect((await appRows(world, "hookLog")).map((row) => [row.hook, row.userId])).toEqual([
      ["onUserCreated", user?._id],
      ["onSignIn", user?._id],
    ]);
    expectNothingSecretSent(world, [message?.code as string]);
  });

  it("sends a known address the notice and answers the sign-up card exactly as for a new one", async () => {
    const mail = memorySender();
    const world = await createWorld(signUpConfig(mail));
    // Ada signs up first, so her address has an email account.
    const first = new Browser(world);
    await post(first, "/passkeys/sign-up/start", { email: ADA });
    await runDueJobs(world);
    const json = (await (await post(first, "/passkeys/sign-up/options", { code: mail.lastTo(ADA)?.code })).json()) as Record<string, unknown>;
    expect((await post(first, "/passkeys/sign-up/verify", { name: "Laptop", credential: await registrationCredential(world, await newEs256Authenticator(), json) })).status).toBe(200);

    const again = new Browser(world);
    const answer = await post(again, "/passkeys/sign-up/start", { email: ADA });
    expect([answer.status, await answer.json()]).toEqual([200, { sent: true }]);
    await runDueJobs(world);
    expect(mail.lastTo(ADA)?.type).toBe("existing_account_notice");
    expect(await (await post(again, "/passkeys/sign-up/options", { code: "000000" })).json()).toEqual({ error: "invalid_request", reason: "wrong_code" });
  });
});
