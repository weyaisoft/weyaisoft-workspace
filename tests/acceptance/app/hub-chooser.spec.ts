// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0113 TST-0103
// TST-0103 in three browsers: the hub's sign-in page (the chooser), against a real hub with two providers, the fake
// GitHub and the fake OIDC provider (hubProviders "github-and-acme"), and the app on localhost:3000 whose only
// provider is the hub. The page shows for a visitor with no hub session and names the app's origin; each provider's
// button signs the person in to the app; Cancel returns to the app with access_denied and the state; a site the hub
// does not list gets the refused-site page; a person signed in to the hub gets no page; prompt=none never shows it;
// and the page the browser received has no script, no form, no request but itself, and its whole policy in the header.
//
// With EVO_AUTH_HUB_PAGE_SHOTS set to a folder, the Chromium run also saves the live page and the refused-site page
// there at 1440 by 900, for comparing with the approved mockup. Nothing else reads it.

import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import type { BrowserContext, Page, Response } from "@playwright/test";

import { COOKIES, type FakeUser, clickWhenHydrated, expect, fakeUser, settle } from "./fixtures.js";
import { HUB_BUTTON, answerAs, appStart, cookiesOn, expectSignedIn, signInAtHub, test, tokenStatus } from "./hub-fixtures.js";
import { APP_HUB_CALLBACK, HUB_ORIGIN, HUB_URL } from "./hub-stack.js";
import { APP_ORIGIN, OIDC_AVATAR_URL, OIDC_PROVIDER } from "./stack.js";

test.use({ hubApp: "hub-only", hubProviders: "github-and-acme" });

const AUTHORIZE = `${HUB_URL}/oidc/authorize`;
const PAGE_POLICY = /^default-src 'none'; style-src 'sha256-([A-Za-z0-9+/]{43}=)'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'$/;

/** Whether a response is the hub's authorize route. */
function isAuthorize(response: Response): boolean {
  const url = new URL(response.url());
  return `${url.origin}${url.pathname}` === AUTHORIZE;
}

/** Saves the page as the running hub served it, when EVO_AUTH_HUB_PAGE_SHOTS names a folder; Chromium only. */
async function shot(page: Page, browserName: string, name: string): Promise<void> {
  const folder = process.env["EVO_AUTH_HUB_PAGE_SHOTS"];
  if (folder === undefined || folder === "" || browserName !== "chromium") return;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: join(folder, name) });
}

/** The app's sign-in card's hub button, and the hub's sign-in page it leads to; returns that page's response. */
async function openThePage(page: Page): Promise<Response> {
  await page.goto("/sign-in?redirect=%2F");
  const answered = page.waitForResponse((response) => isAuthorize(response) && response.status() === 200, { timeout: 60_000 });
  await clickWhenHydrated(page.getByRole("button", { name: HUB_BUTTON }));
  const response = await answered;
  await expect(page.getByRole("heading", { name: "Sign in to continue to" })).toBeVisible();
  await settle(page);
  return response;
}

/** The whole policy the page must carry, its hash computed here from the body's stylesheet, byte for byte. */
async function expectWholePolicy(response: Response): Promise<void> {
  const body = await response.text();
  const style = body.slice(body.indexOf("<style>") + "<style>".length, body.indexOf("</style>"));
  const policy = response.headers()["content-security-policy"] ?? "";
  expect(policy).toMatch(PAGE_POLICY);
  expect(PAGE_POLICY.exec(policy)?.[1]).toBe(createHash("sha256").update(style, "utf8").digest("base64"));
}

/** The app is signed in as this user, with its own cookies on localhost and the hub's on 127.0.0.1. */
async function expectAppSignedIn(page: Page, context: BrowserContext, name: string): Promise<void> {
  await page.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === "/", { timeout: 60_000 });
  await expectSignedIn(page, { name } as FakeUser);
  const appCookies = await cookiesOn(context, "localhost");
  const hubCookies = await cookiesOn(context, "127.0.0.1");
  expect([...appCookies.keys()].sort()).toEqual([COOKIES.refresh, COOKIES.session, COOKIES.uat]);
  expect([...hubCookies.keys()].sort()).toEqual([COOKIES.refresh, COOKIES.session, COOKIES.uat]);
  expect(appCookies.get(COOKIES.session)).not.toBe(hubCookies.get(COOKIES.session));
  expect(await tokenStatus(page)).toBe(200);
}

/** The app holds no session. */
async function expectAppSignedOut(page: Page, context: BrowserContext): Promise<void> {
  const appCookies = await cookiesOn(context, "localhost");
  expect(appCookies.has(COOKIES.session)).toBe(false);
  expect(appCookies.has(COOKIES.refresh)).toBe(false);
  expect(await tokenStatus(page)).toBe(401);
}

/** Every request the app's callback for the hub received, as URLs. */
function callbacksSeen(context: BrowserContext): URL[] {
  const seen: URL[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (`${url.origin}${url.pathname}` === APP_HUB_CALLBACK) seen.push(url);
  });
  return seen;
}

test.describe("hub: the sign-in page (chooser)", () => {
  test("the page shows for a visitor with no hub session and names the requesting site's origin", async ({ page, browserName }) => {
    const response = await openThePage(page);
    expect(response.status()).toBe(200);
    expect(new URL(page.url()).origin).toBe(HUB_ORIGIN);
    await expect(page).toHaveTitle(`Sign in · ${HUB_ORIGIN}`);
    await expect(page.locator(".origin-text")).toHaveText(`${APP_ORIGIN}This computer`);
    await expect(page.locator(".origin-host")).toHaveText("localhost");
    await expect(page.locator(".origin-port")).toHaveText("3000");
    // GitHub's tile is its mark, an image with no text (review 14 section 15.1); the OIDC provider has none, so its letter.
    await expect(page.getByRole("link", { name: /^Continue with / })).toHaveText(["Continue with GitHub", `AContinue with ${OIDC_PROVIDER.label}`]);
    await expect(page.locator(".pbtn .plogo img:visible")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Cancel and go back" })).toBeVisible();
    await expect(page.locator(".lockup-host")).toHaveText(new URL(HUB_ORIGIN).host);
    await shot(page, browserName, "live-1-light.png");
  });

  test("the page as the browser received it has no script, no form and no request but itself, and carries the whole policy", async ({ page, context }) => {
    const authorize = await appStart(context);
    const requested: string[] = [];
    const errors: string[] = [];
    page.on("request", (request) => requested.push(request.url()));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const response = await page.goto(authorize.href);
    if (response === null) throw new Error("the hub answered nothing");
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("text/html; charset=utf-8");
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(response.headers()["referrer-policy"]).toBe("no-referrer");
    await expectWholePolicy(response);
    await settle(page);
    expect(requested.filter((url) => !url.startsWith("data:"))).toEqual([authorize.href]);
    expect(await page.locator("script, form, input, button, iframe, object, embed").count()).toBe(0);
    // The only images are GitHub's mark on its tile, light and dark, each a data: image the policy lets load.
    const images = await page.locator("img").evaluateAll((list) =>
      list.map((img) => ({ data: (img.getAttribute("src") ?? "").startsWith("data:image/"), loaded: (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0 })),
    );
    expect(images).toEqual([{ data: true, loaded: true }, { data: true, loaded: true }]);
    expect(errors).toEqual([]);
    expect(await page.locator('link:not([rel="icon"][href^="data:"])').count()).toBe(0);
    expect(await page.locator("meta[http-equiv]").count()).toBe(0);
    const handlers = await page.evaluate(() => [...document.querySelectorAll("*")].flatMap((element) => element.getAttributeNames().filter((name) => name.startsWith("on") || name === "style")));
    expect(handlers).toEqual([]);
  });

  test("picking GitHub on the page leads to GitHub and back to the app signed in, with the app's own cookies", async ({ page, context, hub }) => {
    const user = fakeUser(8301);
    answerAs(hub.hubGithub, user);
    const asked = hub.hubGithub.authorizeRequests.length;
    await openThePage(page);
    // The page is plain HTML with no script: its links work as soon as it is shown.
    await page.getByRole("link", { name: "Continue with GitHub" }).click();
    await expectAppSignedIn(page, context, user.name);
    expect(hub.hubGithub.authorizeRequests.length).toBe(asked + 1);
    expect(hub.hubGithub.authorizeRequests.at(-1)?.redirectUri).toBe(`${HUB_URL}/github/callback`);
  });

  test(`picking ${OIDC_PROVIDER.label} on the page leads to it and back to the app signed in, with the app's own cookies`, async ({ page, context, hub }) => {
    const oidc = hub.hubOidc;
    if (oidc === undefined) throw new Error("the hub has no second provider");
    const user = { sub: "acme-user-8302", preferred_username: "user8302", name: "Acme User 8302", picture: OIDC_AVATAR_URL };
    oidc.setUser(user);
    const askedGithub = hub.hubGithub.authorizeRequests.length;
    await openThePage(page);
    await page.getByRole("link", { name: `Continue with ${OIDC_PROVIDER.label}` }).click();
    await expectAppSignedIn(page, context, user.name);
    expect(oidc.authorizeRequests.at(-1)?.redirectUri).toBe(`${HUB_URL}/${OIDC_PROVIDER.id}/callback`);
    expect(hub.hubGithub.authorizeRequests.length).toBe(askedGithub);
  });

  test("Cancel lands on the app with error=access_denied and the request's state, and no session", async ({ page, context }) => {
    const callbacks = callbacksSeen(context);
    await openThePage(page);
    const state = new URL(page.url()).searchParams.get("state");
    expect(state).not.toBeNull();
    await page.getByRole("link", { name: "Cancel and go back" }).click();
    await page.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === "/sign-in", { timeout: 60_000 });
    await settle(page);
    expect(callbacks.map((url) => [...url.searchParams])).toEqual([
      [
        ["error", "access_denied"],
        ["state", state],
      ],
    ]);
    await expectAppSignedOut(page, context);
    expect((await cookiesOn(context, "127.0.0.1")).has(COOKIES.session)).toBe(false);
  });

  test("a site the hub does not list gets the refused-site page, with nothing of the request on it and no redirect to the site", async ({ page, context, browserName }) => {
    const client = "https://evil.example";
    const requested: string[] = [];
    context.on("request", (request) => requested.push(request.url()));
    await context.route(`${client}/**`, (route) => route.abort());
    const asked = new URL(AUTHORIZE);
    const values = {
      response_type: "code",
      client_id: client,
      redirect_uri: `${client}/auth/evo/callback`,
      scope: "openid profile email",
      state: randomBytes(16).toString("base64url"),
      nonce: randomBytes(16).toString("base64url"),
      code_challenge: createHash("sha256").update(randomBytes(32)).digest("base64url"),
      code_challenge_method: "S256",
    };
    for (const [name, value] of Object.entries(values)) asked.searchParams.set(name, value);
    const response = await page.goto(asked.href);
    if (response === null) throw new Error("the hub answered nothing");
    expect(response.status()).toBe(400);
    expect(page.url()).toBe(asked.href);
    await expectWholePolicy(response);
    await expect(page.getByRole("heading", { name: "Sign-in refused" })).toBeVisible();
    await expect(page.locator(".refused-foot code")).toHaveText("invalid_request");
    expect(await page.locator("a, button, form").count()).toBe(0);
    const body = await response.text();
    for (const value of [client, "evil.example", values.state, values.nonce, values.code_challenge]) expect(body.includes(value), value).toBe(false);
    expect(requested.filter((url) => new URL(url).hostname === "evil.example")).toEqual([]);
    await settle(page);
    await shot(page, browserName, "live-4-light.png");
  });

  test("a person already signed in to the hub gets no page", async ({ page, context, hub }) => {
    const user = fakeUser(8303);
    await signInAtHub(page, hub, user);
    const pages: number[] = [];
    page.on("response", (response) => {
      if (isAuthorize(response) && (response.headers()["content-type"] ?? "").startsWith("text/html")) pages.push(response.status());
    });
    const asked = hub.hubGithub.authorizeRequests.length;
    await page.goto("/sign-in?redirect=%2F");
    await clickWhenHydrated(page.getByRole("button", { name: HUB_BUTTON }));
    await expectAppSignedIn(page, context, user.name);
    expect(pages).toEqual([]);
    expect(hub.hubGithub.authorizeRequests.length).toBe(asked);
  });

  test("prompt=none with no hub session never shows the page and answers login_required to the app's callback", async ({ page, context }) => {
    const callbacks = callbacksSeen(context);
    const pages: number[] = [];
    page.on("response", (response) => {
      if (isAuthorize(response) && (response.headers()["content-type"] ?? "").startsWith("text/html")) pages.push(response.status());
    });
    // The app's own start, with prompt=none added to its authorize request as a client asking silently would.
    const authorize = await appStart(context);
    authorize.searchParams.set("prompt", "none");
    await page.goto(authorize.href);
    await page.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === "/sign-in", { timeout: 60_000 });
    await settle(page);
    expect(pages).toEqual([]);
    expect(callbacks.map((url) => [...url.searchParams])).toEqual([
      [
        ["error", "login_required"],
        ["state", authorize.searchParams.get("state")],
      ],
    ]);
    await expectAppSignedOut(page, context);
  });
});
