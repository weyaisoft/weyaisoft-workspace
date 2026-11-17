// TST-0247, the Convex half of the React Router example's browser cases (REQ-0231, REQ-0233, ARC-0160): on
// examples/react-router-convex's protected page, the Convex client reads the identity through ConvexProviderWithEvoAuth,
// signed in and after each kind of expired token. The page's first list of facts is the app server's (requireAuth); its
// second is Convex's (the whoami query), which the browser's client asks the deployment for with the access token. The
// two must name the same viewer. The cases run only in the Convex example's projects (playwright.config.ts); the shared
// sign-in and session files prove the handshake and rotation, this file proves the Convex client still has the identity
// once the page is back.

import type { BrowserContext, Page } from "@playwright/test";
import { COOKIES, clickWhenHydrated, cookieValue, fakeUser, settle } from "./fixtures.js";
import { expect, signInWithGithub, test } from "./react-router-fixtures.js";

/** Drops the session cookie, as the browser does when the access token's life ends. uat and the refresh cookie stay. */
async function expire(context: BrowserContext): Promise<void> {
  await context.clearCookies({ name: COOKIES.session });
  expect(await cookieValue(context, COOKIES.uat), "uat still names the session").not.toBeNull();
}

/** The protected page, signed in: the server's facts and, once Convex has accepted the token, Convex's naming the same viewer. */
async function expectConvexIdentity(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("heading", { name: "Protected", level: 1 })).toBeVisible({ timeout: 30_000 });
  const facts = page.locator("main dl.facts");
  await expect(facts.first()).toContainText(name);
  const serverId = ((await facts.first().locator("dd").nth(1).textContent()) ?? "").trim();
  expect(serverId).not.toBe("");
  await expect(facts.nth(1)).toContainText(name, { timeout: 30_000 });
  await expect(facts.nth(1).locator("dd").nth(1)).toHaveText(serverId);
  await expect(page.getByText("Convex did not accept the sign-in.")).toHaveCount(0);
}

test.describe("React Router on Convex: the Convex client's identity, on a production build", () => {
  test.beforeEach(({ routerExample }) => {
    test.skip(routerExample !== "convex", "only the Convex example's protected page runs the whoami query");
  });

  test("React Router on Convex: signed in, the protected page's Convex query answers the same viewer the server rendered", async ({ page, rr }) => {
    const user = fakeUser(9510);
    await signInWithGithub(page, rr, user, "/protected");
    await expectConvexIdentity(page, user.name);
  });

  test("React Router on Convex: after an expired token on a page load, the Convex client reads the identity", async ({ page, context, rr }) => {
    const user = fakeUser(9511);
    await signInWithGithub(page, rr, user, "/");
    await expire(context);
    await page.goto("/protected");
    await expectConvexIdentity(page, user.name);
    await settle(page);
  });

  test("React Router on Convex: after an expired token on a client-side navigation, the Convex client reads the identity", async ({ page, context, rr }) => {
    const user = fakeUser(9512);
    await signInWithGithub(page, rr, user, "/");
    await expire(context);
    await clickWhenHydrated(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Protected", exact: true }));
    await expectConvexIdentity(page, user.name);
    await settle(page);
  });
});
