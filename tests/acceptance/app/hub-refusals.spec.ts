// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0106 REQ-0112 ARC-0050 ARC-0051 ARC-0052 ARC-0056 TST-0105
// The shared sign-in server's six refusals (TST-0105), each against the real hub and driven as an attacker would:
// a crafted request from the browser, a request changed on its way between the app and the hub, or the test's own HTTP
// client acting as a client of the hub. Nothing reaches into the hub's storage.
//
//   1. a client the hub does not list is refused on the hub's refused-site page, and nothing is sent to that client's
//      origin;
//   2. a redirect_uri the token request does not repeat,
//   3. a code redeemed twice, and
//   4. a wrong PKCE verifier are each refused at the token endpoint with invalid_grant (review 14 section 17.3; the hub
//      logs hub.token_refused), and when the app is the one redeeming, it shows oauth_failed and has no session;
//   5. an authorize request with no nonce is refused before any code is issued;
//   6. an allowed site asking for a return address on another path of its origin, with an added query or with a
//      trailing slash is refused on the refused-site page, and nothing is sent to it (review 14 section 16.3);
//   7. a request object (request or request_uri) is answered with its own error and the state, and a request_uri is
//      never fetched (review 14 section 17.2).
//
// Every case runs with a live hub session in the browser, so the hub would otherwise have issued a code at once.
//
// A browser follows a redirect without pausing, and a route handler sees only the first address of a navigation, never
// a redirect's next one. So where a case acts between two hops, the hop is made by the test's own HTTP client sharing
// the browser's cookie jar (context.request, which sends and keeps the browser's cookies), and the browser is then sent
// on to the next address with goto.

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { BrowserContext, Page } from "@playwright/test";

import { COOKIES, expect, fakeUser, settle } from "./fixtures.js";
import { appStart, cookiesOn, hubAnswer, signInAtHub, test, tokenStatus } from "./hub-fixtures.js";
import { APP_HUB_CALLBACK, APP_OTHER_CALLBACK, HUB_URL, type HubStack } from "./hub-stack.js";
import { APP_ORIGIN } from "./stack.js";

test.use({ hubApp: "hub-only" });

const random = (bytes = 32): string => randomBytes(bytes).toString("base64url");

/** A PKCE pair: a verifier and its S256 challenge. */
function pkce(): { readonly verifier: string; readonly challenge: string } {
  const verifier = random();
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** An authorize request as a client of the hub writes it, with these parameters changed. */
function authorizeUrl(changes: Readonly<Record<string, string>>): URL {
  const url = new URL(`${HUB_URL}/oidc/authorize`);
  const params = {
    response_type: "code",
    client_id: APP_ORIGIN,
    redirect_uri: APP_HUB_CALLBACK,
    scope: "openid profile email",
    state: random(16),
    nonce: random(16),
    code_challenge_method: "S256",
    ...changes,
  };
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url;
}

/** A token request from the test's own HTTP client, as an app's server sends it: a form, no Origin, no cookie. */
async function redeem(code: string, redirectUri: string, verifier: string): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> {
  const response = await fetch(`${HUB_URL}/oidc/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: APP_ORIGIN, code_verifier: verifier }).toString(),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/** A code the hub issues to the test acting as the app, with its own redirect_uri and PKCE challenge. */
async function issuedCode(context: BrowserContext, redirectUri: string, challenge: string): Promise<string> {
  const back = await hubAnswer(context, authorizeUrl({ redirect_uri: redirectUri, code_challenge: challenge }));
  const code = back.searchParams.get("code");
  if (code === null) throw new Error(`the hub issued no code (it answered ${back.searchParams.get("error") ?? "without an error"})`);
  return code;
}

/** How many times the hub's deployment has logged a refusal at its token endpoint. */
function tokenRefusals(hub: HubStack): number {
  return hub.hubLog().split("hub.token_refused").length - 1;
}

/** The app shows oauth_failed on its sign-in page and holds no session. */
async function expectAppRefused(page: Page, context: BrowserContext): Promise<void> {
  await page.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === "/sign-in" && url.searchParams.get("error") === "oauth_failed", { timeout: 60_000 });
  await expect(page.getByRole("alert")).toContainText("Sign-in did not finish.");
  const appCookies = await cookiesOn(context, "localhost");
  expect(appCookies.has(COOKIES.session)).toBe(false);
  expect(appCookies.has(COOKIES.refresh)).toBe(false);
  expect(await tokenStatus(page)).toBe(401);
}

/**
 * A sign-in on the app whose authorize request is changed on its way to the hub: the app starts it, the change is made,
 * and the browser goes on to the hub with the changed request and from there back to the app, which shows the refusal.
 */
async function changedOnTheWay(page: Page, context: BrowserContext, change: (url: URL) => void): Promise<void> {
  const authorize = await appStart(context);
  change(authorize);
  await page.goto(authorize.href);
  await expectAppRefused(page, context);
}

test.describe("hub: the refusal cases", () => {
  test("1. a client the hub does not list is refused on the hub, with no redirect to it", async ({ page, context, hub }) => {
    await signInAtHub(page, hub, fakeUser(8201));
    const requested: string[] = [];
    context.on("request", (request) => requested.push(request.url()));
    // A site on the internet is never really asked: anything sent there is caught and recorded.
    await context.route("https://evil.example/**", (route) => route.abort());

    for (const client of ["http://127.0.0.1:3000", "https://evil.example"]) {
      const refusedBefore = hub.hubLog().split("hub.authorize_refused").length;
      const asked = authorizeUrl({ client_id: client, redirect_uri: `${client}/auth/evo/callback`, code_challenge: pkce().challenge });
      const response = await page.goto(asked.href);
      // The refused-site page, at the address asked: a 400 document on the hub, never a redirect.
      expect(response?.status()).toBe(400);
      expect(page.url()).toBe(asked.href);
      await expect(page.getByRole("heading", { name: "Sign-in refused" })).toBeVisible();
      await expect(page.locator(".refused-foot code")).toHaveText("invalid_request");
      expect(requested.filter((url) => new URL(url).origin === client), `nothing was sent to ${client}`).toEqual([]);
      await settle(page);
      await expect.poll(() => hub.hubLog().split("hub.authorize_refused").length).toBeGreaterThan(refusedBefore);
    }
  });

  test("2. a redirect_uri the token request does not repeat is refused at the token endpoint", async ({ page, context, hub }) => {
    await signInAtHub(page, hub, fakeUser(8202));
    // Both addresses are on the hub's list, so each authorize request below is answered with a code.
    const elsewhere = APP_OTHER_CALLBACK;

    // As a client: a code bound to one redirect_uri, presented with another, is refused; presented with its own, it works.
    const first = pkce();
    const refused = await redeem(await issuedCode(context, elsewhere, first.challenge), APP_HUB_CALLBACK, first.verifier);
    expect(refused).toEqual({ status: 400, body: { error: "invalid_grant" } });
    const control = pkce();
    const accepted = await redeem(await issuedCode(context, elsewhere, control.challenge), elsewhere, control.verifier);
    expect(accepted.status).toBe(200);
    expect(typeof accepted.body["id_token"]).toBe("string");

    // As the app: the authorize request's redirect_uri is changed on its way to the hub to the other listed address, and
    // the code sent there is carried to the app's real callback with its state. The app's own token request repeats
    // its real callback, the hub refuses it, and the app shows oauth_failed.
    const before = tokenRefusals(hub);
    const authorize = await appStart(context);
    authorize.searchParams.set("redirect_uri", elsewhere);
    const back = await hubAnswer(context, authorize);
    expect(`${back.origin}${back.pathname}`).toBe(elsewhere);
    expect(back.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const carried = new URL(APP_HUB_CALLBACK);
    carried.search = back.search;
    await page.goto(carried.href);
    await expectAppRefused(page, context);
    await expect.poll(() => tokenRefusals(hub)).toBeGreaterThan(before);
  });

  test("3. a code redeemed twice is refused at the token endpoint", async ({ page, context, hub }) => {
    await signInAtHub(page, hub, fakeUser(8203));

    // As a client: the first redemption succeeds, the second, identical one is refused.
    const pair = pkce();
    const code = await issuedCode(context, APP_HUB_CALLBACK, pair.challenge);
    expect((await redeem(code, APP_HUB_CALLBACK, pair.verifier)).status).toBe(200);
    expect(await redeem(code, APP_HUB_CALLBACK, pair.verifier)).toEqual({ status: 400, body: { error: "invalid_grant" } });

    // As the app: the code on its way back to the app is redeemed first by someone else, which uses it up; the app's own
    // redemption, with the right verifier, is then refused, and the app shows oauth_failed.
    const back = await hubAnswer(context, await appStart(context));
    const intercepted = back.searchParams.get("code") ?? "";
    expect(intercepted).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const before = tokenRefusals(hub);
    expect((await redeem(intercepted, APP_HUB_CALLBACK, pkce().verifier)).status).toBe(400);
    await page.goto(back.href);
    await expectAppRefused(page, context);
    // Two refusals: the first redemption's (its verifier was not the app's) and the app's, of a code already used.
    await expect.poll(() => tokenRefusals(hub)).toBeGreaterThanOrEqual(before + 2);
  });

  test("4. a wrong PKCE verifier is refused at the token endpoint", async ({ page, context, hub }) => {
    await signInAtHub(page, hub, fakeUser(8204));

    // As a client: a verifier that is not the challenge's is refused.
    const pair = pkce();
    const code = await issuedCode(context, APP_HUB_CALLBACK, pair.challenge);
    expect(await redeem(code, APP_HUB_CALLBACK, pkce().verifier)).toEqual({ status: 400, body: { error: "invalid_grant" } });

    // As the app: the challenge in the authorize request is swapped for another on its way to the hub; the app's own
    // verifier then does not match the code, the hub refuses it, and the app shows oauth_failed.
    const before = tokenRefusals(hub);
    await changedOnTheWay(page, context, (url) => url.searchParams.set("code_challenge", pkce().challenge));
    await expect.poll(() => tokenRefusals(hub)).toBeGreaterThan(before);
  });

  test("5. an authorize request with no nonce is refused before any code is issued", async ({ page, context, hub }) => {
    await signInAtHub(page, hub, fakeUser(8205));
    // The hub session is live: with a nonce, the same request is answered with a code.
    expect(await issuedCode(context, APP_HUB_CALLBACK, pkce().challenge)).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // As the app: the nonce is taken out of the authorize request on its way to the hub. The hub sends the app the
    // OpenID error and the state, and no code; the app shows oauth_failed.
    const authorize = await appStart(context);
    const state = authorize.searchParams.get("state");
    authorize.searchParams.delete("nonce");
    const back = await hubAnswer(context, authorize);
    expect(`${back.origin}${back.pathname}`).toBe(APP_HUB_CALLBACK);
    expect(back.searchParams.get("error")).toBe("invalid_request");
    expect(back.searchParams.get("state")).toBe(state);
    expect(back.searchParams.has("code")).toBe(false);
    await page.goto(back.href);
    await expectAppRefused(page, context);
  });

  test("6. an allowed site with a return address on another path of that site is refused on the hub, with no redirect", async ({ page, context, hub }) => {
    await signInAtHub(page, hub, fakeUser(8206));
    const requested: string[] = [];
    context.on("request", (request) => requested.push(request.url()));

    // A page on the allowed app's own origin that is not its listed callback, as a leaky page would be (review 14 16.3).
    for (const redirectUri of [`${APP_ORIGIN}/leaky-page`, `${APP_HUB_CALLBACK}?next=%2F`, `${APP_HUB_CALLBACK}/`]) {
      const refusedBefore = hub.hubLog().split("hub.authorize_refused").length;
      const asked = authorizeUrl({ redirect_uri: redirectUri, code_challenge: pkce().challenge });
      const response = await page.goto(asked.href);
      expect(response?.status(), redirectUri).toBe(400);
      expect(page.url()).toBe(asked.href);
      await expect(page.getByRole("heading", { name: "Sign-in refused" })).toBeVisible();
      await expect(page.locator(".refused-foot code")).toHaveText("invalid_request");
      expect(requested.filter((url) => new URL(url).origin === APP_ORIGIN), `nothing was sent to the app for ${redirectUri}`).toEqual([]);
      await settle(page);
      await expect.poll(() => hub.hubLog().split("hub.authorize_refused").length).toBeGreaterThan(refusedBefore);
    }
  });

  test("7. a request object is answered with its own error and the state, and a request_uri is never fetched", async ({ page, context, hub }) => {
    await signInAtHub(page, hub, fakeUser(8207));
    // A listener the test owns on the loopback address, which counts every request that reaches it.
    let fetched = 0;
    const listener = createServer((_request, response) => {
      fetched += 1;
      response.end();
    });
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
    try {
      const requestUri = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/request.jwt`;
      for (const [name, value, error] of [
        ["request", "eyJhbGciOiJub25lIn0.e30.", "request_not_supported"],
        ["request", "not a request object", "request_not_supported"],
        ["request_uri", requestUri, "request_uri_not_supported"],
      ] as const) {
        const asked = authorizeUrl({ [name]: value, code_challenge: pkce().challenge });
        const back = await hubAnswer(context, asked);
        expect(`${back.origin}${back.pathname}`).toBe(APP_HUB_CALLBACK);
        expect([...back.searchParams]).toEqual([
          ["error", error],
          ["state", asked.searchParams.get("state")],
        ]);
      }
      expect(fetched).toBe(0);
    } finally {
      await new Promise<void>((resolve) => listener.close(() => resolve()));
    }
  });
});
