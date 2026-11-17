// The server actions' first check and fuller cases (TST-0236, review 19 section 12 point 4, section 13 S6 d, section 14 N1):
// the protected page's "Export my data" is a server action that reads the session with requireAuthForAction, and the page
// calls it through useFreshSession. The cases run against whichever Next.js example the project names (nextExample): the
// standalone-server example and the Convex example have the same protected page and the same action.
//
// The first case is the first check: a server action called after the access token has expired. It answers
// { ok: false, error: "unauthenticated" } as data, useFreshSession refreshes the token once, and the second call runs. If
// it fails, requireAuthForAction or useFreshSession does not hold, and the task stops and reports before it touches the
// package. The token's expiry is the browser dropping the session cookie (review 19 section 15 A2), which is what the
// case does, as nextjs-session.spec.ts does.
//
// The third case runs on the production build, where Next.js masks an error an action throws: it shows what Next.js
// sends the client when the action returns the failure instead, and that the hook refreshes once and calls once more, and
// never loops. The first two run on the development server, whose development mailbox lets them sign up by password (a
// sign-in is not a recent confirmation, and the export needs one).

import type { BrowserContext, Page } from "@playwright/test";
import { COOKIES, clickWhenHydrated, cookieValue, fakeUser, settle } from "./fixtures.js";
import { emailOf, nameOf } from "./email-fixtures.js";
import { expect, signInWithGithub, test, watchAuth } from "./nextjs-fixtures.js";
import { passwordOf, signUp } from "./password-cases.js";

/** Drops the session cookie, as the browser does when the access token's life ends. uat and the refresh cookie stay. */
async function expire(context: BrowserContext): Promise<void> {
  await context.clearCookies({ name: COOKIES.session });
  expect(await cookieValue(context, COOKIES.uat), "uat still names the session").not.toBeNull();
}

/** The protected page's signed-in content: its heading and the facts the app server rendered. */
async function expectProtected(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("heading", { name: "Protected", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("main dl.facts").first()).toContainText(name);
}

/** One call of a server action as the browser made it: the answer's status and body, as Next.js sent them. */
interface ActionCall {
  readonly status: number;
  readonly body: Promise<string>;
}

/** Records every server action call the page makes (a POST that carries the Next-Action header), in order. */
function watchActions(page: Page): ActionCall[] {
  const calls: ActionCall[] = [];
  page.on("response", (response) => {
    const request = response.request();
    if (request.method() !== "POST" || request.headers()["next-action"] === undefined) return;
    // Read at once: a navigation after the answer would discard the body.
    calls.push({ status: response.status(), body: response.text().catch(() => "") });
  });
  return calls;
}

/** Signs a person up by password and opens the protected page; the export has not been confirmed yet. */
async function signedUpOnProtected(page: Page, context: BrowserContext, name: string, browserName: string): Promise<{ address: string; password: string }> {
  const address = emailOf(name, browserName);
  const password = passwordOf(name, browserName);
  await signUp(page, context, address, password);
  await page.goto("/protected");
  await expectProtected(page, nameOf(address));
  await settle(page);
  return { address, password };
}

/** Presses Export, confirms with the password in the dialog the first press opens, and waits for the facts. */
async function exportConfirmed(page: Page, password: string): Promise<string> {
  const exportButton = page.getByRole("button", { name: "Export my data" });
  const dialog = page.getByRole("dialog");
  await clickWhenHydrated(exportButton);
  await expect(dialog).toContainText("Confirm it's you to export your data", { timeout: 30_000 });
  await dialog.getByRole("button", { name: "Use your password" }).click();
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  const userId = (await page.locator(".export .facts dd").nth(1).textContent({ timeout: 30_000 })) ?? "";
  expect(userId).not.toBe("");
  return userId;
}

test.describe("Next.js: server actions, on the development server", () => {
  test.use({ nextSetup: "custom-dev", actionTimeout: 60_000, navigationTimeout: 90_000 });

  test("Next.js: the first check: an action called after the token expired answers unauthenticated as data, useFreshSession refreshes once, and the second call runs", async ({
    page,
    context,
    browserName,
    guards,
  }) => {
    test.setTimeout(240_000);
    // The refresh with no session cookie answers 401 and the refused first call 403 on some paths; both are on purpose.
    for (const guard of guards) guard.allowed.push(/status of 40[13]\b/);
    const { address, password } = await signedUpOnProtected(page, context, "next-actions-expiry", browserName);
    const userId = await exportConfirmed(page, password);

    // The page loads again signed in; its token then expires, and Export is pressed.
    await page.reload();
    await expectProtected(page, nameOf(address));
    await settle(page);
    await expire(context);
    const calls = watchActions(page);
    const auth = watchAuth(page);
    await clickWhenHydrated(page.getByRole("button", { name: "Export my data" }));
    await expect(page.locator(".export .facts")).toContainText(userId, { timeout: 30_000 });
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Two calls of the action: the first one found the token expired, the second ran on the refreshed one; one refresh.
    expect(calls, "the action was called twice").toHaveLength(2);
    const [first, second] = await Promise.all(calls.map((call) => call.body));
    expect(calls.map((call) => call.status), "both calls were answered normally").toEqual([200, 200]);
    // The first answer is the failure as data, not an error Next.js had to mask.
    expect(first).toContain('"ok":false');
    expect(first).toContain('"error":"unauthenticated"');
    expect(second).toContain('"ok":true');
    expect(second).toContain(userId);
    expect(auth.tokenPosts.map((post) => post.status), "one refresh, answered 200").toEqual([200]);
    expect(await cookieValue(context, COOKIES.session), "the refresh set a new session cookie").not.toBeNull();
  });

  test("Next.js: pressed with a live token the action is called once and the provider refreshes nothing", async ({ page, context, browserName, guards }) => {
    test.setTimeout(240_000);
    for (const guard of guards) guard.allowed.push(/status of 40[13]\b/);
    const { password } = await signedUpOnProtected(page, context, "next-actions-live", browserName);
    const userId = await exportConfirmed(page, password);

    const calls = watchActions(page);
    const auth = watchAuth(page);
    await page.getByRole("button", { name: "Export my data" }).click();
    await expect.poll(() => calls.length, { message: "the action was called" }).toBe(1);
    expect(await calls[0]?.body).toContain('"ok":true');
    await expect(page.locator(".export .facts")).toContainText(userId);
    expect(auth.tokenPosts, "no refresh: the token was live").toEqual([]);
  });
});

test.describe("Next.js: server actions, on the production build", () => {
  test.use({ nextSetup: "custom", actionTimeout: 60_000, navigationTimeout: 90_000 });

  test("Next.js on Convex: the protected page's Convex query answers the same viewer the server rendered", async ({ page, next, nextExample }) => {
    test.skip(nextExample !== "convex", "only the Convex example's protected page runs the whoami query");
    const user = fakeUser(9502);
    await signInWithGithub(page, next, user, "/protected");
    await expectProtected(page, user.name);
    // The first list of facts is the server's (requireAuth); the second is Convex's, which the browser's client asked the
    // deployment for with the access token. Reaching it takes the policy's connect-src, the WebSocket and the token.
    const facts = page.locator("main dl.facts");
    const serverId = ((await facts.first().locator("dd").nth(1).textContent()) ?? "").trim();
    expect(serverId).not.toBe("");
    await expect(facts.nth(1)).toContainText(user.name, { timeout: 30_000 });
    await expect(facts.nth(1).locator("dd").nth(1)).toHaveText(serverId);
  });

  test("Next.js: with the session gone for good, the action's failure reaches the client as data, the hook refreshes once and calls once more, and stops", async ({
    page,
    context,
    next,
    guards,
  }) => {
    test.setTimeout(240_000);
    for (const guard of guards) guard.allowed.push(/status of 40[13]\b/);
    const user = fakeUser(9501);
    await signInWithGithub(page, next, user, "/protected");
    await expectProtected(page, user.name);
    await settle(page);

    // Every auth cookie is gone, as after a revoke: the refresh cannot bring the session back.
    await context.clearCookies();
    const calls = watchActions(page);
    const auth = watchAuth(page);
    await clickWhenHydrated(page.getByRole("button", { name: "Export my data" }));
    await expect.poll(() => calls.length, { message: "the action was called, and called once more" }).toBeGreaterThanOrEqual(2);
    await settle(page);

    // The hook calls the action, refreshes once (answered 401: there is no session to refresh), calls once more and stops.
    expect(calls, "two calls and no third").toHaveLength(2);
    expect(auth.tokenPosts.map((post) => post.status)).toEqual([401]);
    for (const call of calls) {
      expect(call.status, "the answer is a normal one").toBe(200);
      const body = await call.body;
      // What Next.js sends the client in a production build: the returned failure, as data. A thrown error would arrive
      // as a digest with its message masked, which is why the action returns the failure.
      expect(body).toContain('"ok":false');
      expect(body).toContain('"error":"unauthenticated"');
      expect(body).not.toMatch(/digest|An error occurred in the Server Components render/);
    }
  });
});
