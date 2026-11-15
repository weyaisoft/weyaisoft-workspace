// TST-0158 on the Convex component, through registerRoutes' HTTP actions under convex-test: a code read from
// memorySender() signs in once; a link signs in, posted by the sign-in page, from the browser that asked and answers the other-browser result from
// another; and with email.sender a reference to the app's internal action, the email job sends through ctx.runAction.
// The challenge rows hold no code or token. The code route only schedules the app's email job (review 15 section 5, the
// code route's timing): each case runs the due scheduled functions after the answer, and the last shows the answer
// arriving before the sender is called for a known, a banned and an unknown address, and the job's one argument.

import { describe, expect, it } from "vitest";
import type { EmailMessage } from "@evo-auth/core";
import { memorySender } from "@evo-auth/core/testing";
import { internal } from "./app/_generated/api.js";
import { control } from "./control.js";
import { Browser, componentRows, createWorld, pendingJobs, runDueJobs, type World } from "./support.js";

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

  it("writes only the link's hash when only links are on, and refuses a code at /email/verify, which takes no sign-in code then", async () => {
    const mail = memorySender();
    const world = await createWorld({ config: { email: { sender: mail }, emailAuth: { link: true, signUp: true } } });
    const browser = new Browser(world);
    await askForCode(browser);
    const [row] = await componentRows(world, "emailChallenges");
    expect([row?.codeHash, typeof row?.linkHash]).toEqual([undefined, "string"]);
    expect(mail.lastTo(ADA)?.code).toBeUndefined();
    // /email/verify stays listed with links alone, since it also completes the code that confirms a signed-in person's
    // identity (review 15 section 5, the five points found while the screens of gap 1 were drawn, point 1).
    expect(await (await post(browser, "/email/verify", { code: "123456" })).json()).toEqual({ error: "invalid_request" });
  });
});
