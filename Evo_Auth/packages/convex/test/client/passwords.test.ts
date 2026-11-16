// TST-0162 and TST-0164 on the Convex component, through registerRoutes' HTTP actions under convex-test: with
// emailAuth.password on and code and link off, sign-up creates nothing until its code, the password then signs in, a
// wrong one is refused as invalid_credentials, and a reset by code sets a new password; with code on too, the sign-in
// code still works. The password, the pepper and the codes never reach a component function: only the self-describing
// hash and keyed hashes cross. registerRoutes refuses to start without the email job while emailAuth.password is on,
// naming every flag that needs it. The breach check is off, so no request leaves this machine; the pepper and the
// passwords are made up here.

import { httpRouter } from "convex/server";
import { describe, expect, it } from "vitest";
import type { AuthConfigInput } from "@evo-auth/core";
import { memorySender, type MemorySender } from "@evo-auth/core/testing";
import { registerRoutes } from "../../src/client/index.js";
import { components } from "./app/_generated/api.js";
import { createFakeGithub } from "./fake-github.js";
import { Browser, componentRows, createWorld, makeConfig, runDueJobs, type World } from "./support.js";

const ADA = "ada@example.test";
const PASSWORD = "a long enough passphrase";
const NEW_PASSWORD = "another long passphrase";

function post(browser: Browser, path: string, body: unknown): Promise<Response> {
  return browser.send(`${browser.world.config.basePath}${path}`, { method: "POST", body: JSON.stringify(body) });
}

/** Posts, then runs the email job the route scheduled, as the deployment's scheduler does after the answer. */
async function postAndSend(browser: Browser, path: string, body: unknown): Promise<Response> {
  const response = await post(browser, path, body);
  await runDueJobs(browser.world);
  return response;
}

async function passwordWorld(emailAuth: Record<string, boolean> = {}): Promise<{ world: World; mail: MemorySender }> {
  const mail = memorySender();
  const config: Partial<AuthConfigInput> = {
    email: { sender: mail },
    emailAuth: { password: true, signUp: true, ...emailAuth },
    password: { breachCheck: false },
  };
  return { world: await createWorld({ config }), mail };
}

/** Nothing secret in any argument the app sent to a component function: not a password, the pepper or a code. */
function expectNothingSecretSent(world: World, extra: readonly string[]): void {
  const sent = JSON.stringify(world.sent.map((call) => call.args));
  for (const value of [...world.env.secrets, ...extra]) expect(sent.includes(value)).toBe(false);
}

describe("TST-0162 and TST-0164: email and password on the Convex component", () => {
  it("refuses registerRoutes without emailJob while emailAuth.password is on, naming every flag that is on", () => {
    const fake = createFakeGithub();
    const sender = memorySender();
    const attempt = (emailAuth: Record<string, boolean>) => () =>
      registerRoutes(httpRouter(), components.evoauth, { config: makeConfig(fake, "proxy", { email: { sender }, emailAuth }) });
    expect(attempt({ password: true })).toThrow("registerRoutes: options.emailJob must be given because emailAuth.password is true:");
    expect(attempt({ code: true, password: true })).toThrow("because emailAuth.code and emailAuth.password are true:");
    expect(attempt({ code: true, link: true, password: true })).toThrow("because emailAuth.code, emailAuth.link and emailAuth.password are true:");
    expect(attempt({})).not.toThrow();
  });

  it("signs up by code with code and link off, then signs in by password, and refuses a wrong one as invalid_credentials", async () => {
    const { world, mail } = await passwordWorld();
    const asker = new Browser(world);
    expect((await postAndSend(asker, "/email/sign-up", { email: ADA, password: PASSWORD })).status).toBe(200);
    // Nothing is created before the code: no user, account or password.
    expect(await componentRows(world, "users")).toHaveLength(0);
    expect(await componentRows(world, "passwords")).toHaveLength(0);
    const message = mail.lastTo(ADA);
    expect(message?.type).toBe("sign_up");
    expect(message?.code).toMatch(/^\d{6}$/);
    expect(message?.url).toBeUndefined();

    const verified = await post(asker, "/email/verify", { code: message?.code });
    expect(verified.status).toBe(200);
    expect(asker.cookie("uat")).toBeDefined();
    const [row] = await componentRows(world, "passwords");
    expect(row?.hash).toMatch(/^\$evo-pbkdf2-sha256\$i=600000\$p=1\$/);
    expect(JSON.stringify(await componentRows(world, "emailChallenges"))).not.toContain(message?.code as string);

    const other = new Browser(world);
    const wrong = await post(other, "/email/sign-in/password", { email: ADA, password: `${PASSWORD}!` });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
    expect(other.cookie("uat")).toBeUndefined();
    const unknown = await post(other, "/email/sign-in/password", { email: "nobody@example.test", password: PASSWORD });
    expect(await unknown.json()).toEqual({ error: "invalid_request", reason: "invalid_credentials" });

    const signedIn = await post(other, "/email/sign-in/password", { email: ADA, password: PASSWORD });
    expect(signedIn.status).toBe(200);
    expect(other.cookie("uat")).toBeDefined();
    expectNothingSecretSent(world, [PASSWORD, message?.code as string]);
  });

  it("resets the password by code and signs in with the new one only", async () => {
    const { world, mail } = await passwordWorld();
    const first = new Browser(world);
    await postAndSend(first, "/email/sign-up", { email: ADA, password: PASSWORD });
    expect((await post(first, "/email/verify", { code: mail.lastTo(ADA)?.code })).status).toBe(200);

    const resetter = new Browser(world);
    expect((await postAndSend(resetter, "/email/reset/request", { email: ADA })).status).toBe(200);
    const reset = mail.lastTo(ADA);
    expect(reset?.type).toBe("reset_password");
    const completed = await post(resetter, "/email/reset/complete", { code: reset?.code, password: NEW_PASSWORD });
    expect(completed.status).toBe(200);
    expect(resetter.cookie("uat")).toBeDefined();

    const old = await post(new Browser(world), "/email/sign-in/password", { email: ADA, password: PASSWORD });
    expect(old.status).toBe(400);
    expect((await post(new Browser(world), "/email/sign-in/password", { email: ADA, password: NEW_PASSWORD })).status).toBe(200);
    expectNothingSecretSent(world, [PASSWORD, NEW_PASSWORD, reset?.code as string]);
  });

  it("keeps the sign-in code working with password and code both on", async () => {
    const { world, mail } = await passwordWorld({ code: true });
    const browser = new Browser(world);
    await postAndSend(browser, "/email/sign-up", { email: ADA, password: PASSWORD });
    expect((await post(browser, "/email/verify", { code: mail.lastTo(ADA)?.code })).status).toBe(200);

    const later = new Browser(world);
    expect((await postAndSend(later, "/email/sign-in/code", { email: ADA })).status).toBe(200);
    const message = mail.lastTo(ADA);
    expect(message?.type).toBe("sign_in");
    expect((await post(later, "/email/verify", { code: message?.code })).status).toBe(200);
    expect(later.cookie("uat")).toBeDefined();
  });
});

describe("TST-0210: sign-in by username on the Convex component", () => {
  async function usernameWorld(): Promise<{ world: World; mail: MemorySender }> {
    const mail = memorySender();
    const config: Partial<AuthConfigInput> = {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true },
      password: { breachCheck: false },
      usernames: { enabled: true },
    };
    return { world: await createWorld({ config }), mail };
  }

  it("sets a name through /account/username, signs in with it, and answers an unknown name and a wrong password alike with the same component calls", async () => {
    const { world, mail } = await usernameWorld();
    const ada = new Browser(world);
    expect((await postAndSend(ada, "/email/sign-up", { email: ADA, password: PASSWORD })).status).toBe(200);
    expect((await post(ada, "/email/verify", { code: mail.lastTo(ADA)?.code })).status).toBe(200);
    const set = await ada.send(`${world.config.basePath}/account/username`, { method: "POST", body: JSON.stringify({ username: "Ada" }), bearer: ada.cookie("session") as string });
    expect([set.status, await set.json()]).toEqual([200, { username: "ada" }]);
    expect((await componentRows(world, "users"))[0]?.username).toBe("ada");

    const callsOf = async (username: string, password: string) => {
      const before = world.sent.length;
      const answer = await post(new Browser(world), "/username/sign-in", { username, password });
      return { kinds: world.sent.slice(before).map((call) => call.kind), status: answer.status, text: await answer.text() };
    };
    const unknown = await callsOf("nobody", PASSWORD);
    const wrong = await callsOf("ada", `${PASSWORD}!`);
    expect(unknown.status).toBe(400);
    expect(JSON.parse(unknown.text)).toEqual({ error: "invalid_request", reason: "invalid_credentials" });
    expect(wrong.text).toBe(unknown.text);
    expect(wrong.kinds).toEqual(unknown.kinds);
    // A name that fails the rule reaches no component function.
    expect((await callsOf("ad", PASSWORD)).kinds).toEqual([]);

    const byName = new Browser(world);
    const signedIn = await post(byName, "/username/sign-in", { username: "ada", password: PASSWORD });
    expect(signedIn.status).toBe(200);
    expect(byName.cookie("uat")).toBeDefined();
    const me = await byName.send(`${world.config.basePath}/me`, { bearer: byName.cookie("session") as string });
    expect(((await me.json()) as { user: { username: unknown } }).user.username).toBe("ada");
    expectNothingSecretSent(world, [PASSWORD]);
  });
});

describe("TST-0216: sign-up with a username on the Convex component", () => {
  async function usernameWorld(enabled = true): Promise<{ world: World; mail: MemorySender }> {
    const mail = memorySender();
    const config: Partial<AuthConfigInput> = {
      email: { sender: mail },
      emailAuth: { password: true, signUp: true },
      password: { breachCheck: false },
      usernames: { enabled },
    };
    return { world: await createWorld({ config }), mail };
  }

  it("a taken name and a free one start alike, with the same component calls; at the code the free one is set and the taken one answers usernameTaken", async () => {
    const { world, mail } = await usernameWorld();
    const holder = new Browser(world);
    await postAndSend(holder, "/email/sign-up", { email: "holder@example.test", password: PASSWORD, username: "taken.name" });
    expect((await post(holder, "/email/verify", { code: mail.lastTo("holder@example.test")?.code })).status).toBe(200);
    expect((await componentRows(world, "users"))[0]?.username).toBe("taken.name");

    const start = async (address: string, username: string) => {
      const browser = new Browser(world);
      const before = world.sent.length;
      const answer = await postAndSend(browser, "/email/sign-up", { email: address, password: PASSWORD, username });
      return { browser, kinds: world.sent.slice(before).map((call) => call.kind), status: answer.status, text: await answer.text() };
    };
    const taken = await start("bob@example.test", "Taken.Name");
    const free = await start("cy@example.test", "free.name");
    expect([taken.status, taken.text]).toEqual([200, JSON.stringify({ sent: true })]);
    expect(free.text).toBe(taken.text);
    expect(free.kinds).toEqual(taken.kinds);
    const pending = (await componentRows(world, "emailChallenges")).map((row) => row.pendingUsername).sort();
    expect(pending).toEqual(["free.name", "taken.name"]);

    const takenDone = await post(taken.browser, "/email/verify", { code: mail.lastTo("bob@example.test")?.code });
    expect(takenDone.status).toBe(200);
    expect(Object.keys((await takenDone.json()) as object).sort()).toEqual(["accessToken", "expiresAt", "usernameTaken"]);
    const freeDone = await post(free.browser, "/email/verify", { code: mail.lastTo("cy@example.test")?.code });
    expect(Object.keys((await freeDone.json()) as object).sort()).toEqual(["accessToken", "expiresAt"]);
    const names = (await componentRows(world, "users")).map((row) => row.username ?? null).sort();
    expect(names).toEqual(["free.name", "taken.name", null].sort());
    expect(await componentRows(world, "emailChallenges")).toHaveLength(0);
    expectNothingSecretSent(world, [PASSWORD]);
  });

  it("refuses the early refusals before any component call, and a username while usernames are off", async () => {
    const { world } = await usernameWorld();
    const before = world.sent.length;
    const invalid = await post(new Browser(world), "/email/sign-up", { email: ADA, password: PASSWORD, username: "ab" });
    expect(await invalid.json()).toEqual({ error: "invalid_request", reason: "username_invalid" });
    const reserved = await post(new Browser(world), "/email/sign-up", { email: ADA, password: PASSWORD, username: "admin" });
    expect(await reserved.json()).toEqual({ error: "invalid_request", reason: "username_reserved" });
    expect(world.sent.slice(before)).toEqual([]);

    const off = await usernameWorld(false);
    const refused = await post(new Browser(off.world), "/email/sign-up", { email: ADA, password: PASSWORD, username: "ada" });
    expect([refused.status, await refused.json()]).toEqual([400, { error: "invalid_request" }]);
    expect(off.world.sent).toEqual([]);
  });
});
