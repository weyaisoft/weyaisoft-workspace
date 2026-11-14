// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0107 REQ-0108 REQ-0109 REQ-0110 REQ-0111 ARC-0054 ARC-0056 TST-0104
// The shared sign-in server beside an app's own provider (TST-0104), in the copy of the app that lists evoHub() and
// github(): an existing GitHub user moves over by connecting the hub account from the profile, and is the same user
// through either button; and fallback is configuration only, so with the hub stopped its button fails and GitHub
// still signs in.

import type { Page } from "@playwright/test";

import { type FakeUser, clickWhenHydrated, expect, fakeUser, settle } from "./fixtures.js";
import { HUB_BUTTON, answerAs, appStart, cookiesOn, expectSignedIn, hubAnswer, meOf, signInAtHub, signInThroughHub, signOutHere, test, tokenStatus } from "./hub-fixtures.js";
import { HUB_ORIGIN, HUB_PROVIDER, HUB_URL, type HubStack } from "./hub-stack.js";
import { APP_ORIGIN } from "./stack.js";

test.use({ hubApp: "hub-and-github" });

const AUTHORIZE_PATH = new URL(`${HUB_URL}/oidc/authorize`).pathname;

/** The app's own GitHub, which only this copy has. */
function appGithub(hub: HubStack): NonNullable<HubStack["appGithub"]> {
  if (hub.appGithub === undefined) throw new Error("this copy of the app has no GitHub of its own");
  return hub.appGithub;
}

/** Signs the page in to the app with the app's own GitHub button. */
async function signInWithGithub(page: Page, hub: HubStack, user: FakeUser, to = "/"): Promise<void> {
  answerAs(appGithub(hub), user);
  await page.goto(`/sign-in?redirect=${encodeURIComponent(to)}`);
  await clickWhenHydrated(page.getByRole("button", { name: "Sign in with GitHub" }));
  await page.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === to, { timeout: 60_000 });
  await expectSignedIn(page, user);
}

test.describe("hub: beside the app's own provider", () => {
  test("a GitHub user connects the hub account from the profile, then signs in through the hub as the same user", async ({ page, hub }) => {
    test.setTimeout(240_000);
    const user = fakeUser(8301);

    // Both buttons on the sign-in card.
    await page.goto("/sign-in?redirect=%2F");
    await expect(page.getByRole("button", { name: HUB_BUTTON })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();
    await settle(page);

    // The existing user signs in the old way and reverifies, as the profile's own flows do.
    await signInWithGithub(page, hub, user, "/profile");
    const before = await meOf(page);
    expect(before.accounts.map((account) => account.provider)).toEqual(["github"]);
    await page.goto("/auth/github/start?intent=reverify&redirect=%2Fprofile");
    await page.waitForURL((url) => url.pathname === "/profile", { timeout: 60_000 });
    await settle(page);

    // Connect the hub account: the hub signs the person in with its own GitHub, and the app links its account.
    answerAs(hub.hubGithub, user);
    await clickWhenHydrated(page.getByRole("button", { name: `Connect an account on ${HUB_PROVIDER.label}` }));
    const dialog = page.getByRole("dialog", { name: `Connect an account on ${HUB_PROVIDER.label}?` });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: `Continue to ${HUB_PROVIDER.label}` }).click();
    await page.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === "/profile", { timeout: 60_000 });
    await settle(page);
    await expect(page.getByRole("status").filter({ hasText: `Connected ${user.login} on ${HUB_PROVIDER.label}` })).toBeVisible({ timeout: 30_000 });
    const linked = await meOf(page);
    expect(linked.user.id).toBe(before.user.id);
    expect(linked.accounts.map((account) => account.provider).sort()).toEqual(["evo", "github"]);

    // Sign out, then sign in through the hub: the same user, and the hub's GitHub is not asked again.
    await signOutHere(page, user);
    const asked = hub.hubGithub.authorizeRequests.length;
    await signInThroughHub(page, hub, user);
    expect(hub.hubGithub.authorizeRequests.length).toBe(asked);
    expect((await meOf(page)).user.id).toBe(before.user.id);
  });

  test("with the hub stopped its button fails, and GitHub still signs in", async ({ page, context, hub, guards }) => {
    test.setTimeout(240_000);
    const user = fakeUser(8302);
    try {
      // The hub stops in the middle of a sign-in, after it has sent the code back: the app cannot redeem it, and shows
      // the generic oauth_failed with no session. The person is signed in to the hub, so it answers with a code at once;
      // the hops are made with the browser's cookie jar so the hub can be stopped between the hub's answer and the app.
      await signInAtHub(page, hub, user);
      const back = await hubAnswer(context, await appStart(context));
      expect(back.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
      // No page of the hub stays open while it stops: the development server's client in it would keep trying to reconnect.
      await settle(page);
      await page.goto("about:blank");
      await hub.stopHub();
      await page.goto(back.href);
      await page.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === "/sign-in" && url.searchParams.get("error") === "oauth_failed", { timeout: 60_000 });
      await expect(page.getByRole("alert")).toContainText("Sign-in did not finish.");
      expect((await cookiesOn(context, "localhost")).has("evo_session")).toBe(false);
      expect(await tokenStatus(page)).toBe(401);
      await settle(page);

      // With the hub stopped, its button sends the browser to the hub's address, where nothing answers (stopHub
      // confirmed the port refuses connections): no session is made. The engines differ in what they then show and
      // report (Chromium and Firefox an error page and a failed request, WebKit the page it was on), so the case
      // waits for the browser's request to the hub, which every engine reports. A failed load may be logged.
      guards.at(-1)?.allowed.push(/ERR_CONNECTION_REFUSED|NS_ERROR_CONNECTION_REFUSED|Could not connect|Failed to load resource/i);
      await page.goto("/sign-in?redirect=%2F");
      await settle(page);
      const sent = page.waitForEvent("request", (request) => {
        const url = new URL(request.url());
        return url.origin === HUB_ORIGIN && url.pathname === AUTHORIZE_PATH;
      });
      await clickWhenHydrated(page.getByRole("button", { name: HUB_BUTTON }));
      await sent;
      expect((await cookiesOn(context, "localhost")).has("evo_session")).toBe(false);
      const appPage = await context.newPage();
      await appPage.goto("/");
      await settle(appPage);
      expect(await tokenStatus(appPage)).toBe(401);
      await appPage.close();

      // GitHub still signs in.
      await signInWithGithub(page, hub, user);
      expect((await meOf(page)).accounts.map((account) => account.provider)).toEqual(["github"]);
    } finally {
      await hub.startHub();
    }
  });
});
