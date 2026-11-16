// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0115 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0025 ARC-0056 ARC-0066 ARC-0068 IMP-0079 TST-0119
// The session on evo-auth-server, as on Convex (TST-0119, REQ-0115, REQ-0117): a page left open stays signed in past the
// access token's life because the provider refreshes in the background; signing out clears the cookies and a refresh
// with the old ones is refused; replaying a refresh value already used revokes the session; and a session survives a
// restart of the server and still refreshes.

import type { BrowserContext, Cookie } from "@playwright/test";
import { COOKIES, cookieValue, fakeUser, watchTraffic } from "./fixtures.js";
import { accountMenu, expect, meOf, signInWith, signOutHere, test, tokenStatus } from "./server-fixtures.js";

/** The example's access token lifetime, the default, in seconds. */
const LIFETIME_S = 300;
const STEP_S = 10;

/** The context's refresh cookie, whole, so it can be put back as it was. */
async function refreshCookie(context: BrowserContext): Promise<Cookie> {
  const cookie = (await context.cookies()).find((each) => each.name === COOKIES.refresh);
  if (cookie === undefined) throw new Error("the context holds no refresh cookie");
  return cookie;
}

test.describe("server: the session", () => {
  test("server: a page left open refreshes past the access token's life and stays signed in", async ({ page, server }) => {
    test.setTimeout(180_000);
    const user = fakeUser(9201);
    await page.clock.install();
    const traffic = watchTraffic(page);
    await signInWith(page, server, user);
    const first = await meOf(page);
    const before = traffic.tokenPosts.length;

    // A lifetime and a little more of the page's time, 10 s at a time, with a short real pause so each request it sends
    // is answered before the next step.
    for (let elapsed = STEP_S; elapsed <= LIFETIME_S + 30; elapsed += STEP_S) {
      await page.clock.runFor(STEP_S * 1000);
      await page.evaluate(() => undefined);
      await page.waitForTimeout(100);
      await expect.poll(() => traffic.inFlight(), { message: "a token request is still out" }).toBe(0);
    }

    const refreshes = traffic.tokenPosts.slice(before);
    expect(refreshes.length, "the provider refreshed in the background before the token expired").toBeGreaterThanOrEqual(1);
    expect(refreshes.every((post) => post.status === 200)).toBe(true);
    await expect(accountMenu(page, user)).toBeVisible();
    expect((await meOf(page)).user.id).toBe(first.user.id);
  });

  test("server: signing out clears the cookies and a refresh with the old ones is refused", async ({ page, context, server }) => {
    const user = fakeUser(9202);
    await signInWith(page, server, user);
    const oldCookies = await context.cookies();
    expect(oldCookies.map((cookie) => cookie.name).sort()).toEqual([COOKIES.refresh, COOKIES.session, COOKIES.uat]);

    await signOutHere(page, user);
    expect(await cookieValue(context, COOKIES.session)).toBeNull();
    expect(await cookieValue(context, COOKIES.refresh)).toBeNull();
    expect(await cookieValue(context, COOKIES.uat)).toBe("0");

    // A later refresh with the old cookies is refused: the session is over. The page may still be finishing the
    // navigation that follows a sign-out, which would end a check made in it, so a check cut short is asked again.
    await context.addCookies(oldCookies);
    await expect.poll(() => tokenStatus(page).catch(() => -1)).toBe(401);
  });

  test("server: Sign out on the protected page lands on afterSignOutUrl, not on the sign-in page", async ({ page, server }) => {
    // The protected page renders RedirectToSignIn. It holds off while this tab's own sign-out navigates (signingOut), so
    // the provider's navigation to afterSignOutUrl ("/", the default) is the one the tab ends on (review 19 section 15 A5).
    const user = fakeUser(9205);
    await signInWith(page, server, user, "GitHub", "/protected");
    const documents: string[] = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(new URL(request.url()).pathname);
    });
    await signOutHere(page, user);
    expect(new URL(page.url()).pathname).toBe("/");
    expect(new URL(page.url()).search).toBe("");
    expect(documents, "no document request went to the sign-in page").not.toContain("/sign-in");
  });

  test("server: replaying a refresh value already used revokes the session", async ({ page, context, server }) => {
    const user = fakeUser(9203);
    await signInWith(page, server, user);

    // Two refreshes, each rotating the refresh value. The first value is then two generations old: past the grace the
    // immediately previous value has, so presenting it again is reuse.
    const used = await refreshCookie(context);
    expect(await tokenStatus(page)).toBe(200);
    const second = await refreshCookie(context);
    expect(second.value, "a refresh rotates the refresh value").not.toBe(used.value);
    expect(await tokenStatus(page)).toBe(200);
    const latest = await refreshCookie(context);
    expect(latest.value).not.toBe(second.value);

    // The replay is refused, and the session is revoked: the latest value, which was live, is refused too.
    await context.addCookies([used]);
    expect(await tokenStatus(page)).toBe(401);
    await context.addCookies([latest]);
    expect(await tokenStatus(page)).toBe(401);
  });

  test("server: a session survives a restart of the server and still refreshes", async ({ page, server }) => {
    test.setTimeout(180_000);
    const user = fakeUser(9204);
    await signInWith(page, server, user);
    const before = await meOf(page);

    const seconds = await server.restartAuthServer();
    test.info().annotations.push({ type: "restart", description: `the server was stopped and started again in ${seconds} s` });

    // The session is in the database file, so the restarted server refreshes it, and the page renders signed in.
    expect(await tokenStatus(page)).toBe(200);
    expect((await meOf(page)).user.id).toBe(before.user.id);
    await page.reload();
    await expect(accountMenu(page, user)).toBeVisible();
    expect(await tokenStatus(page)).toBe(200);
  });
});
