// TST-0244's session cases on examples/react-router-server and evo-auth-server (REQ-0225, REQ-0226, REQ-0228 to
// REQ-0231, review 22 sections 5, 7 and 8), with the fake GitHub as the app's one provider. The first case is D7's: the
// splat route runs the middleware and the root loader on /nope, and the built root chunk holds no core code. An access
// token's expiry is the browser dropping the session cookie at its Max-Age, which is what each case does to the cookie
// (review 19 section 15 A2), apart from the case that races the provider's own refresh, which moves the page's clock and
// drops nothing.
//
// The cases run on the example's own server.ts on a production build, apart from those named for another setup: the
// useFreshFetcher save, which needs the development mailbox to make a password account; the development server's own
// cases (checks 1, 4, 5, 7, 9, 10 and 12, in Chromium, section 8); the basename (check 5) and nginx (check 9), which each
// have a build of their own. The nginx cases need nginx and openssl, so they run in the VM (R7) and are tagged @nginx.
//
// Three probe routes exist in the stack's copy only (react-router-stack.ts): /probe/me, the guide's readAuth resource
// route; /probe/streamed, a page with a deferred value; and /probe/account, a requireAuth page holding UserProfile.

import type { BrowserContext, Page } from "@playwright/test";
import { emailOf, nameOf } from "./email-fixtures.js";
import { COOKIES, clickWhenHydrated, cookieValue, fakeUser, sessionIdOf, settle, watchTraffic } from "./fixtures.js";
import { passwordOf, signUp } from "./password-cases.js";
import { accountMenu, expect, signInWithGithub, test, tokenStatus, watchAuth } from "./react-router-fixtures.js";
import { RR_APP_ORIGIN, RR_BASENAME, RR_NGINX_ORIGIN, nginxAvailable } from "./react-router-stack.js";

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

/** The header's link to a page. */
const headerLink = (page: Page, name: string) => page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name, exact: true });

/** The headers a browser sends with a page load, which make a request a document request to core (isDocument). */
const NAVIGATION = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", accept: "text/html" } as const;

/** The page headers every page answer carries (PAGE_HEADERS), and the policy with a nonce; gives the nonce. */
function expectPageHeaders(headers: Record<string, string>, what: string): string {
  expect(headers["cache-control"], `${what}: Cache-Control`).toContain("no-store");
  expect(headers["vary"] ?? "", `${what}: Vary`).toMatch(/cookie/i);
  const policy = headers["content-security-policy"] ?? "";
  const nonce = /script-src [^;]*'nonce-([^']+)'/.exec(policy)?.[1];
  expect(nonce, `${what}: the policy names a script nonce`).toBeDefined();
  return nonce as string;
}

/** Every <script> tag of a document's bytes carries the nonce. */
function expectScriptsNonced(html: string, nonce: string, what: string): void {
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  expect(scripts.length, `${what}: the page has scripts`).toBeGreaterThan(0);
  for (const tag of scripts) expect(tag, `${what}: ${tag}`).toContain(`nonce="${nonce}"`);
}

/** Makes the page report itself hidden, as a background tab does: the visibility override the spike used. */
async function hide(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

const HEADINGS = "__evoHeadings";
const PERSISTED = "__evoPersisted";

/**
 * Makes every page of the context sample its h1 every 15 ms, from the moment each document starts, into the tab's
 * sessionStorage, which a navigation in the tab keeps: the headings the tab showed, in order, without repeats. It also
 * counts each pageshow with persisted=true (a page restored from the back-forward cache), which check 10 records.
 */
async function sampleHeadings(context: BrowserContext): Promise<void> {
  await context.addInitScript(
    ([key, persisted]: [string, string]) => {
      const sample = (): void => {
        // A page with no h1 (the signed-out sign-in card has none) is sampled as "(no h1)", so a tab that went Back to it
        // still shows the page was sampled, and a protected page would still show as "Protected".
        const heading = document.querySelector("h1")?.textContent ?? "(no h1)";
        try {
          const seen = JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[];
          if (seen.at(-1) !== heading) sessionStorage.setItem(key, JSON.stringify([...seen, heading]));
        } catch {
          // A page whose storage is not readable records nothing.
        }
      };
      setInterval(sample, 15);
      document.addEventListener("DOMContentLoaded", sample);
      window.addEventListener("pageshow", (event) => {
        if (!event.persisted) return;
        try {
          sessionStorage.setItem(persisted, String(Number(sessionStorage.getItem(persisted) ?? "0") + 1));
        } catch {
          // As above.
        }
      });
    },
    [HEADINGS, PERSISTED] as [string, string],
  );
}

/** Goes Back in the tab and gives the headings it showed over the next `ms`, sampled in the page (sampleHeadings). */
async function backSampled(page: Page, ms = 3_000): Promise<string[]> {
  await page.evaluate((key) => sessionStorage.removeItem(key), HEADINGS);
  await page.goBack({ waitUntil: "commit" }).catch(() => null);
  await page.waitForTimeout(ms);
  return page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? "[]") as string[], HEADINGS);
}

interface ProbeRouter {
  fetch(key: string, routeId: string, href: string): Promise<void>;
  getFetcher(key: string): { state: string };
  navigate(to: string): Promise<void>;
}

/** Loads a path through the app's own router, as fetcher.load does (router.fetch), and resolves once it is idle again. */
async function fetcherLoad(page: Page, href: string): Promise<void> {
  await page.evaluate(async (path) => {
    const router = (window as unknown as { __reactRouterDataRouter: ProbeRouter }).__reactRouterDataRouter;
    await router.fetch("evo-probe", "root", path);
    for (let tries = 0; tries < 400 && router.getFetcher("evo-probe").state !== "idle"; tries++) await new Promise((resolve) => setTimeout(resolve, 25));
  }, href);
}

/** Navigates the app's own router, as a <Link> click does, to a path no link on the page names. */
async function routerNavigate(page: Page, href: string): Promise<void> {
  await page.evaluate((path) => {
    void (window as unknown as { __reactRouterDataRouter: ProbeRouter }).__reactRouterDataRouter.navigate(path);
  }, href);
}

// Strings found only in core's config validation and its server code: none of them may be in the browser's root chunk.
const CORE_MARKERS = ["must use https (or http with cookies.devMode)", "its path must equal basePath", "createGetAuth: extras.logger must be a function", "getAuth: request must be a standard Request", "frame-ancestors 'none'"];

test.describe("React Router: the session, on a production build", () => {
  test.use({ routerSetup: "production", actionTimeout: 60_000, navigationTimeout: 90_000 });

  test("React Router: the splat route runs the middleware and the root loader on /nope, and the root chunk holds no core code (D7)", async ({ page, context, rr, guards }) => {
    for (const guard of guards) guard.allowed.push(/status of 404\b/);
    // Signed out: the 404 carries the middleware's headers and the root loader's data (publicConfig, made on the server).
    const raw = await context.request.get("/nope", { maxRedirects: 0 });
    expect(raw.status()).toBe(404);
    const nonce = expectPageHeaders(raw.headers(), "GET /nope");
    const html = await raw.text();
    expectScriptsNonced(html, nonce, "GET /nope");
    expect(html, "the root loader's publicConfig reached the page").toContain("basePath");

    // Signed in: the root loader reads the state the middleware put in the context (context.get throws when the
    // middleware has not run), so the 404 page's header shows the person.
    const user = fakeUser(9501);
    await signInWithGithub(page, rr, user, "/");
    const response = await page.goto("/nope");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible();
    await expect(accountMenu(page, user)).toBeVisible();

    const chunk = rr.rootChunk();
    test.info().annotations.push({ type: "root chunk", description: `${chunk.name}, ${(chunk.text.length / 1024).toFixed(1)} KiB` });
    for (const marker of CORE_MARKERS) expect(chunk.text.includes(marker), `${chunk.name} holds core's "${marker}"`).toBe(false);
  });

  test("React Router: Sign out pressed on a page rendering RedirectToSignIn lands on afterSignOutUrl", async ({ page, rr }) => {
    const user = fakeUser(9502);
    await signInWithGithub(page, rr, user, "/users");
    await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
    const traffic = watchTraffic(page);

    await pressSignOut(page, user.name);
    await expect(page.getByText("You are signed out.")).toBeVisible({ timeout: 30_000 });
    await settle(page);
    expect(new URL(page.url()).pathname).toBe("/");
    expect(new URL(page.url()).search).toBe("");
    expect(traffic.paths().filter((path) => path.startsWith("/sign-in"))).toEqual([]);
    expect(await tokenStatus(page)).toBe(401);
  });

  test("React Router: deleting the account on a requireAuth page lands on afterSignOutUrl", async ({ page, rr }) => {
    test.setTimeout(180_000);
    const user = fakeUser(9503);
    await signInWithGithub(page, rr, user, "/probe/account");
    await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();
    const traffic = watchTraffic(page);

    // Deleting asks for a confirmation with GitHub (403 reverification_required, then the round trip through the fake
    // GitHub); back on the page the confirmation is open again and nothing is sent until it is pressed once more.
    await clickWhenHydrated(page.getByRole("button", { name: "Delete account" }));
    await page.getByRole("button", { name: "Delete my account" }).click();
    await page.waitForURL((url) => url.pathname === "/probe/account" && url.searchParams.has("evo_reverified"), { timeout: 60_000 });
    await clickWhenHydrated(page.getByRole("button", { name: "Delete my account" }));
    await page.waitForURL((url) => url.pathname === "/" && url.search === "", { timeout: 30_000 });
    await expect(page.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });
    await settle(page);
    expect(traffic.paths().filter((path) => path.startsWith("/sign-in"))).toEqual([]);
    expect(await tokenStatus(page)).toBe(401);
  });

  test("React Router: an expired token on a page load is one 307 with the page headers, one handshake, one rotation, signed in", async ({ page, context, rr }) => {
    const user = fakeUser(9504);
    await signInWithGithub(page, rr, user, "/");
    await expire(context);

    // The middleware's 307, read straight from the server: the page headers, the policy, and an absolute Location built
    // from the config. Reading it changes nothing: the rotation happens at the handshake.
    const hop = await context.request.get("/protected", { headers: NAVIGATION, maxRedirects: 0 });
    expect(hop.status()).toBe(307);
    expectPageHeaders(hop.headers(), "the 307");
    expect(hop.headers()["location"]).toBe(`${RR_APP_ORIGIN}/auth/handshake?redirect=%2Fprotected`);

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
    await expect.poll(() => new URL(page.url()).search).toBe("");
    expect(await tokenStatus(page)).toBe(200);
  });

  for (const target of [
    { name: "a plain page", path: "/protected", redirect: "%2Fprotected", id: 9505 },
    { name: "a trailing-slash page", path: "/protected/", redirect: "%2Fprotected%2F", id: 9506 },
  ]) {
    test(`React Router: an expired token on a client-side navigation to ${target.name}: redirectDocument, one handshake, one rotation, signed in, no marker left`, async ({ page, context, rr }) => {
      const user = fakeUser(target.id);
      await signInWithGithub(page, rr, user, "/");
      await expire(context);
      const before = await refreshValue(context);
      const traffic = watchTraffic(page);
      const auth = watchAuth(page);

      if (target.path === "/protected") await clickWhenHydrated(headerLink(page, "Protected"));
      else await routerNavigate(page, target.path);
      await expectProtected(page, user.name);
      await settle(page);
      // The loader's requireAuth answered the data request with redirectDocument: the browser loads the handshake as a
      // document, which sends it back to the page it asked for.
      expect(auth.dataRequests.length, "the navigation asked the server for the page's data").toBeGreaterThan(0);
      expect(auth.handshakes).toHaveLength(1);
      expect(auth.handshakes[0]?.url).toBe(`/auth/handshake?redirect=${target.redirect}`);
      expect(auth.handshakes[0]?.kind).toBe("document");
      expect(traffic.paths()[0]).toBe(`/auth/handshake?redirect=${target.redirect}`);
      expect(await refreshValue(context), "one rotation").not.toBe(before);
      await expect.poll(() => new URL(page.url()).search).not.toContain("evo_hs");
      expect(new URL(page.url()).pathname).toBe(target.path);
      expect(await tokenStatus(page)).toBe(200);
    });
  }

  test("React Router: a fetcher load of a readAuth loader after expiry answers 401 with no reload", async ({ page, context, rr, guards }) => {
    for (const guard of guards) guard.allowed.push(/status of 401\b/);
    const user = fakeUser(9507);
    await signInWithGithub(page, rr, user, "/protected");
    await expire(context);
    const traffic = watchTraffic(page);
    const auth = watchAuth(page);

    await fetcherLoad(page, "/probe/me");
    const load = auth.dataRequests.find((request) => request.url.startsWith("/probe/me.data"));
    expect(load?.method).toBe("GET");
    expect(load?.status).toBe(401);
    await page.waitForTimeout(1_000);
    expect(traffic.documents, "no reload").toEqual([]);
    expect(auth.handshakes).toEqual([]);
    expect(new URL(page.url()).pathname).toBe("/protected");
  });

  test("React Router: a streamed page carries the headers set after next() and the nonce on every script, streamed ones included", async ({ page, context }) => {
    const raw = await context.request.get("/probe/streamed", { maxRedirects: 0 });
    expect(raw.status()).toBe(200);
    const nonce = expectPageHeaders(raw.headers(), "GET /probe/streamed");
    const html = await raw.text();
    // The deferred value arrives in a script after the shell.
    expect(html).toContain("The streamed value");
    expectScriptsNonced(html, nonce, "GET /probe/streamed");

    // In the browser: the value shows, and the guard fails the case on any policy violation.
    await page.goto("/probe/streamed");
    await expect(page.locator(".probe-later")).toHaveText("The streamed value", { timeout: 30_000 });
    await settle(page);
  });

  test("React Router: the 404 and 405 pages carry the page headers, the policy and nonced scripts, and the provider renders", async ({ page, context, guards }) => {
    for (const guard of guards) guard.allowed.push(/status of 40[45]\b/);
    const notFound = await context.request.get("/nope", { maxRedirects: 0 });
    expect(notFound.status()).toBe(404);
    expectScriptsNonced(await notFound.text(), expectPageHeaders(notFound.headers(), "the 404"), "the 404");

    // A document POST to a page with no action is React Router's 405, which runs the middleware (D6). The page is one
    // with a path of its own: a POST to / without ?index is aimed at the root route (the layout route has no path), and
    // the root's own error page shows it, with no provider (triage).
    const notAllowed = await context.request.post("/users", { form: { probe: "1" }, headers: { origin: RR_APP_ORIGIN }, maxRedirects: 0 });
    expect(notAllowed.status()).toBe(405);
    expectScriptsNonced(await notAllowed.text(), expectPageHeaders(notAllowed.headers(), "the 405"), "the 405");

    // In the browser, signed out: each page hydrates with the provider in its signed-out state.
    await page.goto("/nope");
    await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible();
    await clickWhenHydrated(page.locator(".site-account").getByRole("link", { name: "Sign in" }));
    await page.waitForURL((url) => url.pathname === "/sign-in");
    await page.goto("/");
    await settle(page);
    await page.evaluate(() => {
      const form = document.createElement("form");
      form.method = "post";
      form.action = "/users";
      document.body.append(form);
      form.submit();
    });
    await expect(page.getByRole("heading", { name: "Not allowed here", level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible();
    await settle(page);
  });

  test("React Router: a forged X-Forwarded-For through the example does not change the address the auth side is given", async ({ context }) => {
    // The address is the socket's. A list that reached the auth side's proxy would be refused with 403 (not one address);
    // never read, the request is an ordinary refresh with no session, which the auth side answers 401.
    for (const forged of ["203.0.113.9", "203.0.113.9, 198.51.100.7"]) {
      const response = await context.request.post("/auth/token", {
        headers: { "x-forwarded-for": forged, origin: RR_APP_ORIGIN, "sec-fetch-site": "same-origin" },
        maxRedirects: 0,
      });
      expect(response.status(), `forged ${forged}`).toBe(401);
    }
  });

  test("React Router: a sign-out in another tab reloads a hidden tab to sign-in, revalidates a visible one, and Back shows no signed-in page", async ({ page, context, rr }) => {
    const user = fakeUser(9508);
    await sampleHeadings(context);
    await signInWithGithub(page, rr, user, "/protected");
    await expectProtected(page, user.name);

    // A hidden tab and a visible one, each on the protected page by a client-side navigation.
    const hidden = await context.newPage();
    await hidden.goto("/");
    await clickWhenHydrated(headerLink(hidden, "Protected"));
    await expectProtected(hidden, user.name);
    await settle(hidden);
    await hide(hidden);
    const visible = await context.newPage();
    await visible.goto("/");
    await clickWhenHydrated(headerLink(visible, "Protected"));
    await expectProtected(visible, user.name);
    await settle(visible);
    const visibleTraffic = watchTraffic(visible);

    await page.bringToFront();
    await pressSignOut(page, user.name);
    await expect(page.getByText("You are signed out.")).toBeVisible({ timeout: 30_000 });

    // The broadcast moves both tabs to signed out. AuthRefresh reloads the hidden one, and the server sends it to sign
    // in; it revalidates the visible one, whose loader's requireAuth sends it to sign in.
    await hidden.waitForURL((url) => url.pathname === "/sign-in", { timeout: 30_000 });
    expect(new URL(hidden.url()).searchParams.get("redirect")).toBe("/protected");
    await visible.waitForURL((url) => url.pathname === "/sign-in", { timeout: 30_000 });
    await settle(hidden);
    await settle(visible);
    test.info().annotations.push({ type: "visible tab documents", description: visibleTraffic.paths().join(" ") || "none" });

    for (const tab of [hidden, page]) {
      const headings = await backSampled(tab);
      expect(headings.length, "the page sampled what Back showed").toBeGreaterThan(0);
      expect(headings, "Back never shows the protected page").not.toContain("Protected");
      await expect(accountMenu(tab, user)).toHaveCount(0);
      const persisted = await tab.evaluate((key) => sessionStorage.getItem(key) ?? "0", PERSISTED);
      test.info().annotations.push({ type: "pageshow persisted", description: persisted });
    }
  });

  test("React Router: a click racing the provider's own refresh, with the page clock moved and no cookie dropped, stays signed in", async ({ page, rr }) => {
    const user = fakeUser(9509);
    await page.clock.install();
    await signInWithGithub(page, rr, user, "/");

    // The provider's own refresh is held at the network while a link is clicked.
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
    // The page's time runs on to the provider's refresh, 30 s before the token's 300 s deadline: its timer fires and its
    // POST /auth/token is held. No cookie is dropped.
    await page.clock.runFor(285_000);
    await expect.poll(() => held, { message: "the provider started its refresh" }).toBe(1);

    await clickWhenHydrated(headerLink(page, "Protected"));
    await expectProtected(page, user.name);

    // The held refresh goes out now; whatever the navigation did meanwhile, it is answered and the page stays signed in.
    release();
    await expect.poll(() => auth.tokenPosts.at(-1)?.status ?? null, { message: "the held refresh was answered" }).toBe(200);
    await settle(page);
    test.info().annotations.push({ type: "handshakes", description: String(auth.handshakes.length) });
    await expect(accountMenu(page, user)).toBeVisible();
    await expect(page.getByText("You are signed out.")).toHaveCount(0);
    expect(await tokenStatus(page)).toBe(200);
  });
});

test.describe("React Router: the session under a basename", () => {
  test.use({ routerSetup: "basename", actionTimeout: 60_000, navigationTimeout: 90_000 });

  test("React Router: under /app, the 307 and requireAuth's redirect reach /app/auth/handshake exactly once, and sign-in lands on the page", async ({ page, context, rr }) => {
    const user = fakeUser(9520);
    await signInWithGithub(page, rr, user, "/protected");
    await expectProtected(page, user.name);

    // A page load after expiry: the middleware's 307, absolute and under the basename.
    await page.goto(`${RR_BASENAME}/`);
    await settle(page);
    await expire(context);
    const hop = await context.request.get(`${RR_BASENAME}/protected`, { headers: NAVIGATION, maxRedirects: 0 });
    expect(hop.status()).toBe(307);
    expect(hop.headers()["location"]).toBe(`${RR_APP_ORIGIN}${RR_BASENAME}/auth/handshake?redirect=%2Fapp%2Fprotected`);
    let auth = watchAuth(page);
    await page.goto(`${RR_BASENAME}/protected`);
    await expectProtected(page, user.name);
    await settle(page);
    expect(auth.handshakes.map((each) => each.url)).toEqual([`${RR_BASENAME}/auth/handshake?redirect=%2Fapp%2Fprotected`]);
    await expect.poll(() => new URL(page.url()).search).toBe("");

    // A client-side navigation after expiry: requireAuth's absolute redirectDocument.
    await clickWhenHydrated(headerLink(page, "Home"));
    await page.waitForURL((url) => url.pathname === RR_BASENAME || url.pathname === `${RR_BASENAME}/`);
    await settle(page);
    await expire(context);
    auth = watchAuth(page);
    await clickWhenHydrated(headerLink(page, "Protected"));
    await expectProtected(page, user.name);
    await settle(page);
    expect(auth.handshakes.map((each) => each.url)).toEqual([`${RR_BASENAME}/auth/handshake?redirect=%2Fapp%2Fprotected`]);
    expect(new URL(page.url()).pathname).toBe(`${RR_BASENAME}/protected`);
    expect(await tokenStatus(page, RR_BASENAME)).toBe(200);
  });
});

test.describe("React Router: the session on the development server", () => {
  test.use({ routerSetup: "dev", actionTimeout: 60_000, navigationTimeout: 90_000 });

  test("React Router: a useFreshFetcher save after expiry: 401, no revalidation, no reload, one refresh, one resubmit, saved", async ({ page, context, browserName, guards }) => {
    test.setTimeout(240_000);
    // A refresh with no session cookie, the refused first call and the 403 asking for a confirmation are on purpose.
    for (const guard of guards) guard.allowed.push(/status of 40[13]\b/);
    const address = emailOf("rr-action", browserName);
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

    // After expiry: the action answers 401 unauthenticated; useFreshFetcher refreshes once and submits once more.
    await page.reload();
    await expectProtected(page, nameOf(address));
    await settle(page);
    await expire(context);
    const traffic = watchTraffic(page);
    const auth = watchAuth(page);
    await clickWhenHydrated(exportButton);
    await expect(facts).toContainText(userId, { timeout: 30_000 });
    await expect(dialog).toHaveCount(0);
    await settle(page);
    const posts = auth.dataRequests.filter((request) => request.method === "POST");
    expect(posts.map((post) => post.status)).toEqual([401, 200]);
    // React Router runs no revalidation after a 4xx action: nothing between the refused submit and the resubmit.
    const first = auth.dataRequests.indexOf(posts[0] as (typeof posts)[number]);
    const second = auth.dataRequests.indexOf(posts[1] as (typeof posts)[number]);
    expect(auth.dataRequests.slice(first + 1, second)).toEqual([]);
    expect(auth.tokenPosts.map((post) => post.status)).toEqual([200]);
    expect(traffic.documents, "no reload").toEqual([]);
    expect(await cookieValue(context, COOKIES.session), "the refresh set a new session cookie").not.toBeNull();
  });

  test.describe("in Chromium", () => {
    test.skip(({ browserName }) => browserName !== "chromium", "review 22 section 8 runs the development server's own cases in Chromium");

    test("React Router (development): the 404 and 405 pages, a page load after expiry, and a readAuth fetcher load", async ({ page, context, rr, guards }) => {
      test.setTimeout(240_000);
      for (const guard of guards) guard.allowed.push(/status of 40[1345]\b/);
      // Checks 7, 1 and 4 under Vite: the same headers and nonces as a build.
      const notFound = await context.request.get("/nope", { maxRedirects: 0 });
      expect(notFound.status()).toBe(404);
      expectScriptsNonced(await notFound.text(), expectPageHeaders(notFound.headers(), "the 404"), "the 404");
      const notAllowed = await context.request.post("/users", { form: { probe: "1" }, headers: { origin: RR_APP_ORIGIN }, maxRedirects: 0 });
      expect(notAllowed.status()).toBe(405);
      expectPageHeaders(notAllowed.headers(), "the 405");

      const user = fakeUser(9530);
      await signInWithGithub(page, rr, user, "/");
      await expire(context);
      const before = await refreshValue(context);
      let traffic = watchTraffic(page);
      let auth = watchAuth(page);
      await page.goto("/protected");
      await expectProtected(page, user.name);
      await settle(page);
      expect(traffic.paths()).toEqual(["/protected", "/auth/handshake?redirect=%2Fprotected", "/protected?evo_hs=1"]);
      expect(auth.handshakes).toHaveLength(1);
      expect(await refreshValue(context)).not.toBe(before);

      await expire(context);
      traffic = watchTraffic(page);
      auth = watchAuth(page);
      await fetcherLoad(page, "/probe/me");
      expect(auth.dataRequests.find((request) => request.url.startsWith("/probe/me.data"))?.status).toBe(401);
      await page.waitForTimeout(1_000);
      expect(traffic.documents).toEqual([]);
    });

    test("React Router (development): Sign out on a RedirectToSignIn page, and Back after a sign-out in another tab", async ({ page, context, rr }) => {
      const user = fakeUser(9531);
      await sampleHeadings(context);
      await signInWithGithub(page, rr, user, "/users");
      const other = await context.newPage();
      await other.goto("/");
      await clickWhenHydrated(headerLink(other, "Protected"));
      await expectProtected(other, user.name);
      await settle(other);

      await page.bringToFront();
      await pressSignOut(page, user.name);
      await expect(page.getByText("You are signed out.")).toBeVisible({ timeout: 30_000 });
      await settle(page);
      expect(new URL(page.url()).pathname).toBe("/");
      await other.waitForURL((url) => url.pathname === "/sign-in", { timeout: 30_000 });
      await settle(other);
      const headings = await backSampled(other);
      expect(headings, "Back never shows the protected page").not.toContain("Protected");
    });

    test("React Router (development): deleting the account on a requireAuth page lands on afterSignOutUrl", async ({ page, rr }) => {
      test.setTimeout(180_000);
      const user = fakeUser(9532);
      await signInWithGithub(page, rr, user, "/probe/account");
      await clickWhenHydrated(page.getByRole("button", { name: "Delete account" }));
      await page.getByRole("button", { name: "Delete my account" }).click();
      await page.waitForURL((url) => url.pathname === "/probe/account" && url.searchParams.has("evo_reverified"), { timeout: 60_000 });
      await clickWhenHydrated(page.getByRole("button", { name: "Delete my account" }));
      await page.waitForURL((url) => url.pathname === "/" && url.search === "", { timeout: 30_000 });
      await expect(page.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible({ timeout: 30_000 });
    });

    test("React Router (development): a client-side handshake records no refresh reuse", async ({ page, context, rr }) => {
      const user = fakeUser(9533);
      await signInWithGithub(page, rr, user, "/");
      const sessionId = await sessionIdOf(context);
      expect(sessionId).not.toBeNull();
      await expire(context);
      await clickWhenHydrated(headerLink(page, "Protected"));
      await expectProtected(page, user.name);
      await settle(page);
      expect(rr.sessionEvents(sessionId as string)).not.toContain("refresh_reuse_detected");
    });
  });
});

test.describe("React Router: under a basename on the development server", () => {
  test.use({ routerSetup: "basename-dev", actionTimeout: 60_000, navigationTimeout: 90_000 });
  test.skip(({ browserName }) => browserName !== "chromium", "review 22 section 8 runs the development server's own cases in Chromium");

  test("React Router (development): under /app, a page load after expiry reaches /app/auth/handshake exactly once", async ({ page, context, rr }) => {
    const user = fakeUser(9540);
    await signInWithGithub(page, rr, user, "/");
    await expire(context);
    const auth = watchAuth(page);
    await page.goto(`${RR_BASENAME}/protected`);
    await expectProtected(page, user.name);
    await settle(page);
    expect(auth.handshakes.map((each) => each.url)).toEqual([`${RR_BASENAME}/auth/handshake?redirect=%2Fapp%2Fprotected`]);
  });
});

/** The policy report of Vite's live-reload socket under TLS: the development server behind nginx only. */
const VITE_WSS_BLOCKED = /^csp: connect-src blocked wss:\/\/localhost:24678\/(?:\?token=[\w-]+)?$/;

/** The status of an unauthenticated POST of the protected page's action, sent from a page on the nginx origin. */
async function actionStatus(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const response = await fetch("/protected.data", { method: "POST", body: new URLSearchParams({ intent: "export" }), credentials: "same-origin" });
    await response.arrayBuffer();
    return response.status;
  });
}

for (const setup of ["nginx", "nginx-dev", "nginx-off"] as const) {
  test.describe(`React Router: behind nginx (${setup}) @nginx`, () => {
    test.use({ routerSetup: setup, ignoreHTTPSErrors: true, actionTimeout: 60_000, navigationTimeout: 90_000 });
    test.skip(!nginxAvailable(), "nginx and openssl are not on this machine: the nginx cases run in the VM (R7)");
    if (setup === "nginx-dev") test.skip(({ browserName }) => browserName !== "chromium", "review 22 section 8 runs the development server's own cases in Chromium");

    if (setup === "nginx-off") {
      test("React Router (nginx, trust proxy off): the app's action answers React Router's 400, as the guide warns", async ({ page, guards }) => {
        for (const guard of guards) guard.allowed.push(/status of 40[01]\b/);
        await page.goto(`${RR_NGINX_ORIGIN}/`);
        await settle(page);
        expect(await actionStatus(page)).toBe(400);
      });
      return;
    }

    test(`React Router (${setup}): with trust proxy bounded to nginx, the action, the auth endpoints and sign-out work, and a forged X-Forwarded-For changes nothing`, async ({ page, rr, playwright, guards }) => {
      test.setTimeout(180_000);
      // A refresh with no session, the unauthenticated action, and Vite's live-reload socket, which an https page may
      // not open (development only), are expected.
      for (const guard of guards) guard.allowed.push(/status of 40[13]\b/, /24678/);
      await page.goto(`${RR_NGINX_ORIGIN}/`);
      await settle(page);
      // Signed out, the action is reached (requireAuthForAction's 401), not refused by React Router's origin check.
      expect(await actionStatus(page)).toBe(401);

      const user = fakeUser(setup === "nginx" ? 9550 : 9551);
      await signInWithGithub(page, rr, user, "/protected");
      await expectProtected(page, user.name);
      expect(rr.github.authorizeRequests.at(-1)?.redirectUri).toBe(`${RR_NGINX_ORIGIN}/auth/github/callback`);
      expect(await tokenStatus(page)).toBe(200);
      // Signed in, the export reaches the action, which asks for a recent confirmation.
      await clickWhenHydrated(page.getByRole("button", { name: "Export my data" }));
      await expect(page.getByRole("dialog")).toContainText("Confirm it's you to export your data", { timeout: 30_000 });
      await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

      // nginx overwrites X-Real-IP with the peer's address; a client's own X-Forwarded-For and X-Real-IP never reach the
      // auth side (a list would be refused there with 403).
      const outside = await playwright.request.newContext({ ignoreHTTPSErrors: true });
      try {
        for (const forged of ["203.0.113.9", "203.0.113.9, 198.51.100.7"]) {
          const response = await outside.post(`${RR_NGINX_ORIGIN}/auth/token`, {
            headers: { "x-forwarded-for": forged, "x-real-ip": forged, origin: RR_NGINX_ORIGIN, "sec-fetch-site": "same-origin" },
            maxRedirects: 0,
          });
          expect(response.status(), `forged ${forged}`).toBe(401);
        }
      } finally {
        await outside.dispose();
      }

      await pressSignOut(page, user.name);
      await page.waitForURL((url) => url.origin === RR_NGINX_ORIGIN && url.pathname === "/", { timeout: 30_000 });
      expect(await tokenStatus(page)).toBe(401);

      // Under the development server behind TLS, Vite's live-reload client opens wss://localhost:24678, which the
      // example's development policy (ws://localhost:24678 only) blocks: live reload does not connect, the pages work
      // (triage). Only that report is moved to the expected lines; any other policy report stays a problem.
      if (setup === "nginx-dev") {
        for (const guard of guards) {
          const kept = guard.problems.filter((problem) => !VITE_WSS_BLOCKED.test(problem));
          guard.expected.push(...guard.problems.filter((problem) => VITE_WSS_BLOCKED.test(problem)));
          guard.problems.splice(0, guard.problems.length, ...kept);
        }
      }
    });
  });
}
