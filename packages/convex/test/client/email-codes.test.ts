// TST-0158 on the Convex component, through registerRoutes' HTTP actions under convex-test: a code read from
// memorySender() signs in once; a link signs in, posted by the sign-in page, from the browser that asked and answers the other-browser result from
// another; and with email.sender a reference to the app's internal action, registerRoutes sends through ctx.runAction
// after the operation commits. The challenge rows hold no code or token.

import { describe, expect, it } from "vitest";
import { memorySender } from "@evo-auth/core/testing";
import { internal } from "./app/_generated/api.js";
import { control } from "./control.js";
import { Browser, componentRows, createWorld, type World } from "./support.js";

const ADA = "ada@example.com";

function post(browser: Browser, path: string, body: unknown) {
  return browser.send(`${browser.world.config.basePath}${path}`, { method: "POST", body: JSON.stringify(body) });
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
    expect((await post(browser, "/email/sign-in/code", { email: ADA })).status).toBe(200);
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
    await post(asker, "/email/sign-in/code", { email: ADA });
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

  it("sends through the app's internal action with ctx.runAction when email.sender is its reference", async () => {
    const world = await createWorld({ config: { email: { sender: internal.email.sendEmail as object }, emailAuth: { code: true, signUp: true } } });
    const browser = new Browser(world);
    expect((await post(browser, "/email/sign-in/code", { email: ADA })).status).toBe(200);
    expect(control.mail.map((message) => [message.type, message.to])).toEqual([["sign_in", ADA]]);
    const signedIn = await post(browser, "/email/verify", { code: control.mail[0]?.code });
    expect(signedIn.status).toBe(200);
  });
});
