// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0006 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0027 REQ-0029 REQ-0035 REQ-0036 REQ-0043 REQ-0071 REQ-0077 REQ-0080 REQ-0090 ARC-0019 ARC-0024 ARC-0025 IMP-0024 TST-0062
// The three-browser suite (TST-0062): what depends on a real browser holds in Chromium, Firefox and WebKit. The three
// server-rendering states, the loop guard with a handshake that sets no cookies, a transient handshake followed by the
// provider's single POST /token, the Content-Security-Policy nonce, phone width, and the pages the review of the example
// asked to be covered. Cross-tab sign-out is in signout.spec.ts. The handshake cases are produced by routing in the
// browser, not by changing the app. A page error or a policy violation fails every test (fixtures.ts).

import type { BrowserContext, Page } from "@playwright/test";
import { COOKIES, PROVIDER_START_COUNTER, clickWhenHydrated, cookieValue, expect, fakeUser, providerStarts, settle, signIn, test, watchTraffic } from "./fixtures.js";
import { APP_ORIGIN } from "./stack.js";

const DOCUMENT = { accept: "text/html" };

// ---- the three server-rendering states ----

test("a page renders signed in, signed out, or sends the browser to the handshake", async ({ page, context, newContext, stack }) => {
  // Signed out: no cookie at all.
  const anonymous = await newContext();
  const out = await anonymous.request.get("/", { headers: DOCUMENT, maxRedirects: 0 });
  expect(out.status()).toBe(200);
  expect(await out.text()).toContain("You are signed out.");
  expect(out.headers()["cache-control"]).toBe("private, no-store");
  expect(out.headers()["vary"]).toBe("Cookie");

  // Signed in: a valid session cookie.
  const user = fakeUser(6001);
  await signIn(page, stack, user);
  const inn = await context.request.get("/", { headers: DOCUMENT, maxRedirects: 0 });
  expect(inn.status()).toBe(200);
  const innHtml = await inn.text();
  expect(innHtml).toContain(`Account menu for ${user.name}`);
  expect(innHtml).not.toContain("You are signed out.");
  expect(inn.headers()["cache-control"]).toBe("private, no-store");

  // An expired token with a valid uat: the handshake, a 307 to the page's own handshake route. Not followed here, so
  // nothing is rotated; the browser follows it in the next two tests and in reload.spec.ts.
  await context.clearCookies({ name: COOKIES.session });
  const expired = await context.request.get("/", { headers: DOCUMENT, maxRedirects: 0 });
  expect(expired.status()).toBe(307);
  expect(expired.headers()["location"]).toBe("/auth/handshake?redirect=%2F");
  expect(expired.headers()["cache-control"]).toBe("private, no-store");
  // A request that is not a document (a script's fetch) renders signed out instead of a handshake.
  const fetched = await context.request.get("/", { headers: { accept: "*/*" }, maxRedirects: 0 });
  expect(fetched.status()).toBe(200);
  expect(await fetched.text()).toContain("You are signed out.");
});

// ---- the loop guard and the transient handshake ----

/**
 * Makes every handshake the server asks for end in a 307 back to the marked page with no cookie, as a handshake that
 * could not set cookies would. Playwright's interception sees a request the page makes, not the hops of a redirect chain,
 * so it answers the page request in which the server asks for the handshake: it fetches the server's real answer without
 * following it, and when that is the 307 to the handshake it answers the browser with the handshake's own cookie-less
 * outcome (a 307 to the page with the loop-guard marker). Every other document answer passes through unchanged.
 */
async function forceCookielessHandshake(context: BrowserContext, record: { asked: number; marked: string[] }): Promise<void> {
  // WebKit cannot answer a request with a redirect status. There the answer is a page that moves the browser to the same
  // marked address at once, which the browser then requests from the real server exactly as it does after a 307.
  const canRedirect = context.browser()?.browserType().name() !== "webkit";
  await context.route(
    (url) => url.origin === APP_ORIGIN,
    async (route) => {
      const request = route.request();
      if (!request.isNavigationRequest() || request.method() !== "GET" || request.resourceType() !== "document") return route.fallback();
      const real = await route.fetch({ maxRedirects: 0 });
      const location = real.headers()["location"];
      if (real.status() === 307 && location !== undefined && new URL(location, APP_ORIGIN).pathname === "/auth/handshake") {
        record.asked += 1;
        const target = new URL(new URL(location, APP_ORIGIN).searchParams.get("redirect") ?? "/", APP_ORIGIN);
        target.searchParams.append("evo_hs", "1");
        record.marked.push(`${target.pathname}${target.search}`);
        const marked = `${target.pathname}${target.search}`;
        const headers = { "cache-control": "private, no-store", vary: "Cookie" };
        if (canRedirect) await route.fulfill({ status: 307, headers: { ...headers, location: marked } });
        else await route.fulfill({ status: 200, headers, contentType: "text/html", body: `<!doctype html><meta charset="utf-8"><script>location.replace(${JSON.stringify(marked)})</script>` });
        return;
      }
      await route.fulfill({ response: real });
    },
  );
}

test("a handshake that sets no cookies ends after one handshake, signed out, with no loop", async ({ page, context, stack, guards }) => {
  await signIn(page, stack, fakeUser(6002));
  await context.clearCookies({ name: COOKIES.session });
  const record = { asked: 0, marked: [] as string[] };
  await forceCookielessHandshake(context, record);
  // The page's start-up refresh finds the same thing a cookie-less handshake leaves behind: one transient answer.
  guards[0]?.allowed.push(/status of 503/);
  let tokenPosts = 0;
  await context.route(
    (url) => url.pathname === "/auth/token",
    async (route) => {
      tokenPosts += 1;
      await route.fulfill({ status: 503, headers: { "retry-after": "1", "cache-control": "private, no-store" }, body: '{"error":"unavailable"}', contentType: "application/json" });
    },
  );
  await context.addInitScript(PROVIDER_START_COUNTER);
  const traffic = watchTraffic(page);
  await page.goto("/");
  await expect(page.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(page.getByText("You are signed out.")).toBeVisible();

  // One handshake was asked for; the page that came back from it carries the marker and renders signed out.
  expect(record.asked, "the server asked for one handshake").toBe(1);
  expect(record.marked).toEqual(["/?evo_hs=1"]);
  await expect.poll(() => traffic.paths(), { message: "the page and the marked page, nothing more" }).toEqual(["/", "/?evo_hs=1"]);
  expect(traffic.documents.at(-1)?.status).toBe(200);
  const marked = await context.request.get("/?evo_hs=1", { headers: DOCUMENT, maxRedirects: 0 });
  expect(marked.status(), "a marked request is never sent to the handshake").toBe(200);
  expect(await marked.text()).toContain("You are signed out.");

  // It stays ended: nothing navigates again and the page asks for a token once, not in a loop.
  await page.waitForTimeout(3_000);
  expect(record.asked, "still one handshake").toBe(1);
  expect(traffic.paths(), "no further navigation").toEqual(["/", "/?evo_hs=1"]);
  // One start-up refresh, which the transient answer ended: not retried (a second start of the provider on the development
  // server finds the start-up already done).
  expect(tokenPosts, "one start-up refresh, not retried").toBe(1);
  expect(await providerStarts(page)).toBeGreaterThanOrEqual(1);
  expect(new URL(page.url()).search, "the marker is removed from the address").toBe("");
});

test("a transient handshake is followed by the provider's single POST that signs the user in", async ({ page, context, stack }) => {
  const user = fakeUser(6003);
  await signIn(page, stack, user);
  await context.clearCookies({ name: COOKIES.session });
  const record = { asked: 0, marked: [] as string[] };
  await forceCookielessHandshake(context, record);
  await context.addInitScript(PROVIDER_START_COUNTER);
  const traffic = watchTraffic(page);
  await page.goto("/");

  // The server-rendered page was signed out (the marker), and the provider then signs in with one POST /token for each
  // start of the provider (one on a built page; two on the development server, where React starts every effect twice).
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible();
  expect(record.asked).toBe(1);
  await expect.poll(() => traffic.paths()).toEqual(["/", "/?evo_hs=1"]);
  expect(traffic.documents.at(-1)?.status).toBe(200);
  const starts = await providerStarts(page);
  expect(starts).toBeGreaterThanOrEqual(1);
  await expect.poll(() => traffic.tokenPosts.map((post) => post.status), "every start-up POST is answered").toEqual(Array.from({ length: starts }, () => 200));
  expect(traffic.maxInFlight, "the posts did not overlap").toBe(1);
  expect(await cookieValue(context, COOKIES.session), "the POST set the session cookie").not.toBeNull();
  await page.waitForTimeout(2_000);
  expect(traffic.tokenPosts, "nothing asks for a token again").toHaveLength(starts);
  expect(new URL(page.url()).search, "the marker is removed from the address").toBe("");
});

// ---- the Content-Security-Policy nonce ----

interface InlineScript {
  readonly attributes: string;
  readonly start: string;
  readonly nonce: string | null;
}

/** The scripts of a page's HTML that carry their code inline (no src), with the nonce each one holds. */
function inlineScripts(html: string): InlineScript[] {
  const found: InlineScript[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attributes = match[1] ?? "";
    if (/\bsrc\s*=/.test(attributes)) continue;
    found.push({ attributes, start: (match[2] ?? "").slice(0, 40), nonce: /\bnonce="([^"]*)"/.exec(attributes)?.[1] ?? null });
  }
  return found;
}

/** The inline scripts that do not carry exactly the response's nonce. */
function withoutNonce(html: string, nonce: string): InlineScript[] {
  return inlineScripts(html).filter((script) => script.nonce !== nonce);
}

function nonceOf(policy: string | undefined): string {
  const nonce = /script-src [^;]*'nonce-([^']+)'/.exec(policy ?? "")?.[1];
  if (nonce === undefined) throw new Error("the Content-Security-Policy header names no script nonce");
  return nonce;
}

test("every inline script carries the response's nonce, the nonce differs per response, and the check can fail", async ({ page, context, stack, guards }) => {
  // The check itself fails on an inline script without the nonce.
  expect(withoutNonce('<script nonce="n1">a()</script><script>b()</script>', "n1")).toHaveLength(1);
  expect(withoutNonce('<script nonce="other">a()</script>', "n1")).toHaveLength(1);
  expect(withoutNonce('<script nonce="n1">a()</script><script src="/x.js"></script>', "n1")).toHaveLength(0);

  const user = fakeUser(6004);
  await signIn(page, stack, user);
  const nonces = new Set<string>();
  const covered: { path: string; scripts: number; uncovered: number }[] = [];
  for (const path of ["/", "/sign-in", "/protected", "/profile", "/", "/"]) {
    const response = await context.request.get(path, { headers: DOCUMENT, maxRedirects: 0 });
    expect(response.status()).toBe(200);
    const policy = response.headers()["content-security-policy"];
    expect(policy, "the policy forbids form posts to other origins").toContain("form-action 'self'");
    const nonce = nonceOf(policy);
    nonces.add(nonce);
    const html = await response.text();
    covered.push({ path, scripts: inlineScripts(html).length, uncovered: withoutNonce(html, nonce).length });
  }
  expect(covered.filter((each) => each.uncovered > 0), "inline scripts without the response's nonce").toEqual([]);
  expect(nonces.size, "a fresh nonce for every response").toBe(covered.length);

  // Start's inline scripts, on the home page: how many there are and whether each is covered.
  const home = await context.request.get("/", { headers: DOCUMENT });
  const homeScripts = inlineScripts(await home.text());
  test.info().annotations.push({ type: "start-inline-scripts", description: `${homeScripts.length} inline scripts, ${homeScripts.filter((script) => script.nonce !== null).length} with a nonce` });
  await test.info().attach("start-inline-scripts", {
    body: JSON.stringify(homeScripts.map((script) => ({ starts: script.start, covered: script.nonce === nonceOf(home.headers()["content-security-policy"]) })), null, 2),
    contentType: "application/json",
  });
  expect(homeScripts.length).toBeGreaterThan(0);

  // A script the policy blocks fails the run: the guard that every test runs under reports it. The browser reports one
  // blocked script twice, as a securitypolicyviolation event ("csp:") and as a console error that names the policy; this
  // test takes back those two reports of the script it planted (the first of each after the planting), so anything else
  // the guard holds, before or after, still fails the test.
  await page.goto("/");
  const guard = guards[0] as (typeof guards)[number];
  expect(guards, "the page's context has one guard").toHaveLength(1);
  const heldBefore = guard.problems.length;
  const after = (matches: (problem: string) => boolean): number => guard.problems.findIndex((problem, index) => index >= heldBefore && matches(problem));
  const isReport = (problem: string): boolean => problem.startsWith("csp:");
  const isConsoleLine = (problem: string): boolean => problem.startsWith("console error:") && /Content[- ]Security[- ]Policy/i.test(problem);
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.__blocked = true";
    document.head.append(script);
  });
  await expect.poll(() => [after(isReport) >= 0, after(isConsoleLine) >= 0]).toEqual([true, true]);
  expect(await page.evaluate(() => (window as unknown as { __blocked?: boolean }).__blocked), "the browser did not run it").toBeUndefined();
  guard.problems.splice(after(isReport), 1);
  guard.problems.splice(after(isConsoleLine), 1);
});

// ---- phone width ----

/** What overflows a 320 px page: the document's scroll width, and every visible element that ends past the right edge. */
async function overflowAt(page: Page): Promise<{ scrollWidth: number; clientWidth: number; offenders: string[] }> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const width = root.clientWidth;
    const offenders: string[] = [];
    for (const element of document.querySelectorAll("body *")) {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.right > width + 0.5) offenders.push(`${element.tagName.toLowerCase()}${element.className ? `.${String(element.className).split(" ")[0]}` : ""} ends at ${Math.round(box.right)}`);
    }
    return { scrollWidth: root.scrollWidth, clientWidth: width, offenders: offenders.slice(0, 8) };
  });
}

test("no page overflows at 320 px, signed out or signed in", async ({ page, newContext, stack }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const signedOut = ["/", "/sign-in", "/profile"];
  for (const path of signedOut) {
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible();
    await settle(page);
    const result = await overflowAt(page);
    expect(result, `${path} signed out`).toMatchObject({ offenders: [] });
    expect(result.scrollWidth, `${path} signed out scrolls sideways`).toBeLessThanOrEqual(result.clientWidth);
  }

  const user = fakeUser(6005);
  await signIn(page, stack, user);
  // A second session, so the session list has a row with a Revoke button at this width.
  const otherPage = await (await newContext()).newPage();
  await signIn(otherPage, stack, user);
  for (const path of ["/", "/sign-in", "/protected", "/profile"]) {
    await page.goto(path);
    await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible();
    await expect(page.locator("main")).toBeVisible();
    await settle(page);
    const result = await overflowAt(page);
    expect(result, `${path} signed in`).toMatchObject({ offenders: [] });
    expect(result.scrollWidth, `${path} signed in scrolls sideways`).toBeLessThanOrEqual(result.clientWidth);
  }
  await page.goto("/profile");
  await expect(page.getByRole("button", { name: /^Revoke the session on / })).toBeVisible();
  await settle(page);
  expect(await overflowAt(page), "the session list with a Revoke button").toMatchObject({ offenders: [] });

  // The account menu and the profile dialog the header opens.
  await clickWhenHydrated(page.getByRole("button", { name: `Account menu for ${user.name}` }));
  await expect(page.getByRole("menuitem", { name: "Profile" })).toBeVisible();
  expect(await overflowAt(page), "the account menu").toMatchObject({ offenders: [] });
  await page.getByRole("menuitem", { name: "Profile" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const dialog = await overflowAt(page);
  expect(dialog, "the profile dialog").toMatchObject({ offenders: [] });
  expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
});

// ---- the pages the example's review asked to cover ----

test("the reverification markers are removed from the address when the page settles signed out", async ({ page }) => {
  // The profile's marker carries only a nonce (profile-{nonce}); the old values are kept so their removal stays covered.
  const marker = "evo_reverified=profile-Zq3xN0_aYb-7c8D9e1F2gH";
  for (const path of [
    `/profile?${marker}&evo_profile=page`,
    "/profile?evo_reverified=delete&evo_profile=page",
    `/?evo_linked=1&evo_profile=menu&${marker}&evo_connect=github&keep=1`,
    "/?evo_profile=menu&evo_reverified=delete&keep=1",
  ]) {
    await page.goto(path);
    await expect(page.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect.poll(() => new URL(page.url()).search).not.toMatch(/evo_reverified|evo_profile/);
  }
  expect(new URL(page.url()).search, "other query parameters stay").toBe("?keep=1");
});

test("the protected page never shows its content to a signed-out visitor before the redirect", async ({ page, context }) => {
  // What the server sends: no protected heading, no protected text.
  const raw = await context.request.get("/protected", { headers: DOCUMENT, maxRedirects: 0 });
  expect(raw.status()).toBe(200);
  const html = await raw.text();
  expect(html).not.toMatch(/<h1[^>]*>\s*Protected/);
  expect(html).not.toContain("Only signed-in users see this page");

  // What the browser shows while it redirects: the heading never appears in any document, at any moment.
  await context.addInitScript(`
    window.__evoProtectedShown = false;
    new MutationObserver(() => {
      if (document.querySelector("main h1")?.textContent?.trim() === "Protected") window.__evoProtectedShown = true;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  `);
  await page.goto("/protected");
  await expect(page).toHaveURL(/\/sign-in\?redirect=%2Fprotected$/);
  await expect(page.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __evoProtectedShown: boolean }).__evoProtectedShown)).toBe(false);
});

test("the profile page settles signed out in place after Sign out everywhere", async ({ page, context, stack }) => {
  const user = fakeUser(6006);
  await signIn(page, stack, user, "/profile");
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
  await expect(page.getByText("This device")).toBeVisible();
  await page.evaluate(() => ((window as unknown as { __sameDocument: number }).__sameDocument = 1));

  await clickWhenHydrated(page.getByRole("button", { name: "Sign out everywhere" }));
  await expect(page.getByText("You are signed out.")).toBeVisible();
  await expect(page.locator(".site-account").getByRole("link", { name: "Sign in" })).toBeVisible();
  expect(new URL(page.url()).pathname, "the page stayed where it was").toBe("/profile");
  expect(await page.evaluate(() => (window as unknown as { __sameDocument?: number }).__sameDocument), "it did not navigate").toBe(1);
  expect(await cookieValue(context, COOKIES.session)).toBeNull();
  expect(await cookieValue(context, COOKIES.uat)).toBe("0");
});

test("sign-in completes through the fake GitHub with form-action 'self' in the policy", async ({ page, stack }) => {
  const user = fakeUser(6007);
  const response = await page.goto("/sign-in");
  expect(response?.headers()["content-security-policy"]).toContain("form-action 'self'");
  // signIn navigates again at once; the first load finishes first, or WebKit reports the module load it cuts short.
  await settle(page);
  await signIn(page, stack, user);
  expect(stack.fake.authorizeRequests.at(-1)?.redirectUri).toBe(`${stack.origin}/auth/github/callback`);
});
