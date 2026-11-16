// TST-0233's session cases on examples/nextjs-server and evo-auth-server (REQ-0218 to REQ-0222, review 19 sections 9,
// 12 and 13), with the fake GitHub as the app's one provider. The first case is S1's: Sign out, pressed on a protected
// page, lands on afterSignOutUrl and nowhere else. An access token's expiry is the browser dropping the session cookie at
// its Max-Age, which is what each case does to the cookie (as server-signin.spec.ts does): uat and the refresh cookie
// stay, so the next server read of the page is the handshake.
//
// The cases run on the example's own custom server on a production build (pnpm build, pnpm start), apart from those
// that need the development mailbox or a development server, which run on the example's pnpm dev (its custom server in
// development), and the six-setup render, which runs the app in each of TST-0231's six setups.
//
// TST-0234's headed case is at the end, registered only when EVO_NEXT_HEADED=1 and tagged @headed: run headed inside a
// VM's desktop, where a background tab can really be hidden.

import type { BrowserContext, Page } from "@playwright/test";
import { COOKIES, clickWhenHydrated, cookieValue, fakeUser, sessionIdOf, settle, watchTraffic } from "./fixtures.js";
import { emailOf, nameOf } from "./email-fixtures.js";
import { NEXT_SETUPS, type NextSetup } from "./nextjs-stack.js";
import { accountMenu, expect, signInWithGithub, test, tokenStatus, warmUp, watchAuth } from "./nextjs-fixtures.js";
import { passwordOf, signUp } from "./password-cases.js";

/** The value of the context's refresh cookie. */
async function refreshValue(context: BrowserContext): Promise<string | null> {
  return cookieValue(context, COOKIES.refresh);
}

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

/** Signs the page out through its account menu, from whatever page it is on. */
async function pressSignOut(page: Page, name: string): Promise<void> {
  await clickWhenHydrated(page.getByRole("button", { name: `Account menu for ${name}` }));
  await page.getByRole("menuitem", { name: "Sign out" }).click();
}

/** The header's link to the protected page. */
const protectedLink = (page: Page) => page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Protected" });

/** Makes the page report itself hidden, as a background tab does: the visibility override the spike used. */
async function hide(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

const HEADINGS = "__evoHeadings";

/**
 * Makes every page of the context sample its h1 every 15 ms, from the moment each document starts, into the tab's
 * sessionStorage, which a navigation in the tab keeps: the headings the tab showed, in order, without repeats. Sampling in
 * the page, as the spike did, sees a page shown for one sample even while a navigation commits.
 */
async function sampleHeadings(context: BrowserContext): Promise<void> {
  await context.addInitScript((key: string) => {
    const sample = (): void => {
      const heading = document.querySelector("h1")?.textContent ?? null;
      if (heading === null) return;
      try {
        const seen = JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[];
        if (seen.at(-1) !== heading) sessionStorage.setItem(key, JSON.stringify([...seen, heading]));
      } catch {
        // A page whose storage is not readable records nothing.
      }
    };
    setInterval(sample, 15);
    document.addEventListener("DOMContentLoaded", sample);
  }, HEADINGS);
}

/** Goes Back in the tab and gives the headings it showed over the next `ms`, sampled in the page (sampleHeadings). */
async function backSampled(page: Page, ms = 3_000): Promise<string[]> {
  await page.evaluate((key) => sessionStorage.removeItem(key), HEADINGS);
  await page.goBack({ waitUntil: "commit" }).catch(() => null);
  await page.waitForTimeout(ms);
  return page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[], HEADINGS);
}

test.describe("Next.js: the session, on the custom server", () => {
  test.use({ nextSetup: "custom", actionTimeout: 60_000, navigationTimeout: 90_000 });

  test("Next.js: Sign out pressed on a protected page lands on afterSignOutUrl", async ({ page, next }) => {
    const user = fakeUser(9301);
    await signInWithGithub(page, next, user, "/protected");
    await expectProtected(page, user.name);
    const traffic = watchTraffic(page);

    await pressSignOut(page, user.name);
    await expect(page.getByText("You are signed out.")).toBeVisible({ timeout: 30_000 });
    await settle(page);
    // afterSignOutUrl is the default, /: the tab lands there, and never loads the sign-in page on the way (the WebKit
    // race the spike found ended on /sign-in?redirect=%2Fprotected).
    expect(new URL(page.url()).pathname).toBe("/");
    expect(new URL(page.url()).search).toBe("");
    expect(traffic.paths().filter((path) => path.startsWith("/sign-in"))).toEqual([]);
    expect(await tokenStatus(page)).toBe(401);
  });

  test("Next.js: a protected page renders signed in, and sends a signed-out visitor to sign in", async ({ page, context, next }) => {
    const response = await page.goto("/protected");
    expect(new URL(page.url()).pathname).toBe("/sign-in");
    expect(new URL(page.url()).searchParams.get("redirect")).toBe("/protected");
    expect(response?.status()).toBe(200);

    const user = fakeUser(9302);
    await signInWithGithub(page, next, user, "/protected");
    await expectProtected(page, user.name);
    // The server rendered the signed-in page: the raw document already holds the person's name.
    const raw = await context.request.get("/protected", { maxRedirects: 0 });
    expect(raw.status()).toBe(200);
    expect(await raw.text()).toContain(user.name);
  });

  test("Next.js: an expired token on a full load goes through one handshake and one rotation, and lands signed in", async ({ page, context, next }) => {
    const user = fakeUser(9303);
    await signInWithGithub(page, next, user, "/");
    await expire(context);
    const before = await refreshValue(context);
    const traffic = watchTraffic(page);
    const auth = watchAuth(page);

    await page.goto("/protected");
    await expectProtected(page, user.name);
    await settle(page);
    expect(traffic.paths()).toEqual(["/protected", "/auth/handshake?redirect=%2Fprotected", "/protected?evo_hs=1"]);
    expect(auth.handshakes).toHaveLength(1);
    expect(await refreshValue(context), "the handshake rotated the refresh value").not.toBe(before);
    expect(await cookieValue(context, COOKIES.session), "the handshake set a new session cookie").not.toBeNull();
    // The provider strips the loop-guard marker when it mounts.
    await expect.poll(() => new URL(page.url()).search).toBe("");
    expect(await tokenStatus(page)).toBe(200);
  });

  test("Next.js: an expired token on a client-side navigation: the redirect inside the RSC fetch, one handshake, signed in, and no marker left", async ({ page, context, next }) => {
    const user = fakeUser(9304);
    await signInWithGithub(page, next, user, "/");
    await expire(context);
    const before = await refreshValue(context);
    const traffic = watchTraffic(page);
    const auth = watchAuth(page);

    await clickWhenHydrated(protectedLink(page));
    await expectProtected(page, user.name);
    await settle(page);
    // No document load: the router fetched the page's payload, which the proxy answered with the handshake's 307.
    expect(traffic.documents).toEqual([]);
    expect(auth.handshakes).toHaveLength(1);
    // Next.js puts its cache-busting _rsc parameter on the redirect it follows (measured in the spike).
    expect(auth.handshakes[0]?.url).toMatch(/^\/auth\/handshake\?redirect=%2Fprotected(?:&_rsc=[^&]+)?$/);
    expect(auth.handshakes[0]?.status).toBe(307);
    expect(await refreshValue(context), "one rotation").not.toBe(before);
    // AuthRefresh strips the marker once the page has landed (S2), and a later refresh answers 200.
    await expect.poll(() => new URL(page.url()).search).not.toContain("evo_hs");
    expect(new URL(page.url()).pathname).toBe("/protected");
    expect(await tokenStatus(page)).toBe(200);
    await expect(accountMenu(page, user)).toBeVisible();
  });

  test("Next.js: a sign-out in another tab reloads a hidden tab to sign-in, and Back shows no signed-in page", async ({ page, context, next }) => {
    const user = fakeUser(9305);
    await sampleHeadings(context);
    await signInWithGithub(page, next, user, "/protected");
    await expectProtected(page, user.name);

    // The second tab, on the protected page by a client-side navigation, made to report itself hidden.
    const hidden = await context.newPage();
    await hidden.goto("/");
    await clickWhenHydrated(protectedLink(hidden));
    await expectProtected(hidden, user.name);
    await settle(hidden);
    await hide(hidden);

    await page.bringToFront();
    await pressSignOut(page, user.name);
    await expect(page.getByText("You are signed out.")).toBeVisible({ timeout: 30_000 });

    // The broadcast moves the hidden tab to signed out; AuthRefresh reloads it, and the server sends it to sign in.
    await hidden.waitForURL((url) => url.pathname === "/sign-in", { timeout: 30_000 });
    expect(new URL(hidden.url()).searchParams.get("redirect")).toBe("/protected");
    await settle(hidden);

    for (const tab of [hidden, page]) {
      const headings = await backSampled(tab);
      expect(headings.length, "the page sampled what Back showed").toBeGreaterThan(0);
      expect(headings, "Back never shows the protected page").not.toContain("Protected");
      await expect(tab.getByRole("button", { name: `Account menu for ${user.name}` })).toHaveCount(0);
    }
  });

  test("Next.js: a click racing the provider's own refresh, with the clock running, stays signed in", async ({ page, context, next }) => {
    const user = fakeUser(9306);
    await page.clock.install();
    await signInWithGithub(page, next, user, "/");

    // The provider's own refresh is held at the network while the access token has expired and a link is clicked.
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = 0;
    await page.route(
      (url) => url.pathname === "/auth/token",
      async (route) => {
        held += 1;
        await released;
        await route.continue();
      },
      { times: 1 },
    );
    const auth = watchAuth(page);
    await expire(context);
    // The page's time runs on to the provider's refresh, 30 s before the token's 300 s deadline, and not to the deadline
    // itself: its timer fires and its POST /auth/token is held. runFor fires the timers in time order.
    await page.clock.runFor(285_000);
    await expect.poll(() => held, { message: "the provider started its refresh" }).toBe(1);

    await clickWhenHydrated(protectedLink(page));
    await expectProtected(page, user.name);
    expect(auth.handshakes.length).toBeGreaterThanOrEqual(1);

    // The held refresh goes out now, with the refresh value the handshake has just replaced: the grace answers it.
    release();
    await expect.poll(() => auth.tokenPosts.at(-1)?.status ?? null, { message: "the held refresh was answered" }).toBe(200);
    await settle(page);
    await expect(accountMenu(page, user)).toBeVisible();
    await expect(page.getByText("You are signed out.")).toHaveCount(0);
    expect(await tokenStatus(page)).toBe(200);
  });

  test("Next.js: a forged X-Forwarded-For through the example does not change the address the auth side is given", async ({ context }) => {
    // Through the custom server, any X-Forwarded-For is replaced by the socket's address before Next.js sees it. A list
    // that reached the auth side's proxy would be refused with 403 (not one address); replaced, the request is an
    // ordinary refresh with no session, which the auth side answers 401.
    for (const forged of ["203.0.113.9", "203.0.113.9, 198.51.100.7"]) {
      const response = await context.request.post("/auth/token", {
        headers: { "x-forwarded-for": forged, origin: "http://localhost:3010", "sec-fetch-site": "same-origin" },
        maxRedirects: 0,
      });
      expect(response.status(), `forged ${forged}`).toBe(401);
    }
  });

  test("Next.js: the proxy's matcher keeps a prefetch out of the proxy", async ({ context }) => {
    const page = await context.request.get("/", { maxRedirects: 0 });
    expect(page.headers()["content-security-policy"], "a page request goes through the proxy").toMatch(/script-src 'self' 'nonce-/);
    const prefetches: Record<string, string>[] = [{ "next-router-prefetch": "1" }, { purpose: "prefetch" }];
    for (const prefetch of prefetches) {
      const response = await context.request.get("/", { headers: prefetch, maxRedirects: 0 });
      expect(response.headers()["content-security-policy"], `${JSON.stringify(prefetch)} skips the proxy`).toBeUndefined();
    }
  });

  test("Next.js: the client entry renders AuthProvider, hydrates and signs in under each of the six setups", async ({ newContext, next, browser }) => {
    test.setTimeout(1_800_000);
    let id = 9310;
    // The custom server on its production build comes last, so the next case finds the app as this describe expects.
    const order: NextSetup[] = [...NEXT_SETUPS.filter((each) => each !== "custom"), "custom"];
    for (const setup of order) {
      await test.step(setup, async () => {
        await next.setup(setup);
        await warmUp(browser, next);
        const context = await newContext();
        const tab = await context.newPage();
        const user = fakeUser(id++);
        await tab.goto("/");
        await expect(tab.getByRole("heading", { name: "Example app", level: 1 })).toBeVisible();
        await clickWhenHydrated(tab.locator("header").getByRole("link", { name: "Sign in" }));
        await expect(tab.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();
        await signInWithGithub(tab, next, user, "/");
        await clickWhenHydrated(protectedLink(tab));
        await expectProtected(tab, user.name);
        await context.close();
      });
    }
  });
});

test.describe("Next.js: the session, on the development server", () => {
  test.use({ nextSetup: "custom-dev", actionTimeout: 60_000, navigationTimeout: 90_000 });

  test("Next.js: the protected server action, pressed while signed in and again after the token has expired", async ({ page, context, browserName, guards }) => {
    test.setTimeout(240_000);
    // A refresh with no session cookie and the refused first call answer 4xx on purpose.
    for (const guard of guards) guard.allowed.push(/status of 40[13]\b/);
    const address = emailOf("next-action", browserName);
    const password = passwordOf("action", browserName);
    await signUp(page, context, address, password);
    await page.goto("/protected");
    await expectProtected(page, nameOf(address));
    const exportButton = page.getByRole("button", { name: "Export my data" });
    const facts = page.locator(".export .facts");

    // Signed in: the export asks for a recent confirmation (a sign-in is not one), then runs.
    await clickWhenHydrated(exportButton);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Confirm it's you to export your data", { timeout: 30_000 });
    await dialog.getByRole("button", { name: "Use your password" }).click();
    await dialog.getByLabel("Password", { exact: true }).fill(password);
    await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(facts).toContainText(nameOf(address), { timeout: 30_000 });
    const userId = (await facts.locator("dd").nth(1).textContent()) ?? "";
    expect(userId).not.toBe("");

    // After expiry: the action answers unauthenticated, useFreshSession refreshes once, and the second call runs.
    await page.reload();
    await expectProtected(page, nameOf(address));
    await settle(page);
    await expire(context);
    const auth = watchAuth(page);
    await clickWhenHydrated(exportButton);
    await expect(facts).toContainText(userId, { timeout: 30_000 });
    await expect(dialog).toHaveCount(0);
    expect(auth.tokenPosts.map((post) => post.status)).toEqual([200]);
    expect(await cookieValue(context, COOKIES.session), "the refresh set a new session cookie").not.toBeNull();
  });

  test("Next.js: the client-side handshake under the development server lands signed in; a second handshake is a grace match", async ({ page, context, next }) => {
    const user = fakeUser(9320);
    await signInWithGithub(page, next, user, "/");
    const sessionId = await sessionIdOf(context);
    expect(sessionId).not.toBeNull();
    await expire(context);
    const auth = watchAuth(page);

    await clickWhenHydrated(protectedLink(page));
    await expectProtected(page, user.name);
    await settle(page);
    await expect.poll(() => new URL(page.url()).search).not.toContain("evo_hs");
    expect(await tokenStatus(page)).toBe(200);
    // next dev may send the handshake twice (S3): both are answered 307, and the second is recorded as a grace match.
    expect(auth.handshakes.length).toBeGreaterThanOrEqual(1);
    expect(auth.handshakes.length).toBeLessThanOrEqual(2);
    expect(auth.handshakes.every((each) => each.status === 307)).toBe(true);
    const events = next.sessionEvents(sessionId as string);
    test.info().annotations.push({ type: "handshakes", description: `${auth.handshakes.length} handshake request(s); session events: ${events.join(", ")}` });
    if (auth.handshakes.length === 2) expect(events).toContain("refresh_grace_reuse");
    expect(events).not.toContain("refresh_reuse_detected");
  });
});

// TST-0234: a real hidden tab and the back-forward cache, headed, inside a VM's desktop. Registered only when asked for.
if (process.env["EVO_NEXT_HEADED"] === "1") {
  // headless is a worker option, which Playwright takes only at the top of a file: with EVO_NEXT_HEADED=1 every case
  // this file runs is headed, and the run names this one with --grep @headed.
  test.use({ headless: false });
  test.describe("Next.js: a real hidden tab @headed", () => {
    test.use({ nextSetup: "custom", actionTimeout: 60_000, navigationTimeout: 90_000 });

    test("Next.js @headed: a sign-out in another tab reloads the really hidden tab, and Back from either tab shows no signed-in page", async ({ page, context, next, browserName }) => {
      const user = fakeUser(9330);
      await sampleHeadings(context);
      await signInWithGithub(page, next, user, "/");
      const background = await context.newPage();
      await background.goto("/");
      await clickWhenHydrated(protectedLink(background));
      await expectProtected(background, user.name);
      await settle(background);

      // Bringing the first tab to the front hides the second, when the engine really hides a background tab.
      await page.bringToFront();
      await page.waitForTimeout(500);
      const state = await background.evaluate(() => document.visibilityState);
      test.info().annotations.push({ type: "visibility", description: `${browserName}: the background tab reported ${state}` });
      test.skip(state !== "hidden", `${browserName} kept the background tab visible in this VM, so the suite does not prove this engine (S6 a)`);

      await pressSignOut(page, user.name);
      await expect(page.getByText("You are signed out.")).toBeVisible({ timeout: 30_000 });
      await background.waitForURL((url) => url.pathname === "/sign-in", { timeout: 30_000 });
      for (const tab of [background, page]) {
        await tab.bringToFront();
        const headings = await backSampled(tab);
        expect(headings.length, "the page sampled what Back showed").toBeGreaterThan(0);
        expect(headings, "Back never shows the protected page").not.toContain("Protected");
        await expect(tab.getByRole("button", { name: `Account menu for ${user.name}` })).toHaveCount(0);
      }
    });
  });
}
