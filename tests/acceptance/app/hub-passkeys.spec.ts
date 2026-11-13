// Passkeys at the shared sign-in server in three browsers (TST-0128, ARC-0080, review 14 sections 7 and 10): a hub with
// passkeys on and the fake GitHub as its one provider (hubPasskeys), and the app on localhost:3000 whose only provider is
// the hub. A person makes their hub account passkey-only: they sign in at the hub with GitHub, add a passkey from the
// hub's profile and disconnect GitHub, confirming with the passkey. Then:
//
// - from a fresh browser, with only that passkey, they sign in to the app through the hub: the chooser shows (one
//   provider plus the passkey is more than one way in), its passkey link opens the hub's sign-in page, the passkey signs
//   them in there, and the browser goes back to authorize and lands in the app signed in;
// - signed in at the hub, a client asking for a re-confirmation (prompt=login, max_age=0) sends them to the hub's sign-in
//   page with intent=reverify, which confirms them with the passkey and goes back, and the client gets a code whose
//   id_token carries a fresh auth_time; a second request whose prompt is cancelled leaves "Try again" and "Cancel", and
//   Cancel gives the client login_required.
//
// The client's side of the re-confirmation is played by the test: its authorize request with its own PKCE pair, and its
// callback answered by the test, so the code and the error are read there and the code is redeemed by the test alone.
//
// With EVO_AUTH_HUB_PAGE_SHOTS set to a folder, the Chromium run also saves the chooser with its passkey link and the
// hub's "Confirm it's you" card after a cancelled prompt there, at 1440 by 900. Nothing else reads it.

import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import type { BrowserContext, Page } from "@playwright/test";

import { type FakeUser, type Guard, clickWhenHydrated, fakeUser, settle } from "./fixtures.js";
import { HUB_BUTTON, expect, expectSignedIn, meOf, signInAtHub, test } from "./hub-fixtures.js";
import { APP_HUB_CALLBACK, HUB_ORIGIN, HUB_PROVIDER, HUB_URL, type HubStack } from "./hub-stack.js";
import { APP_ORIGIN } from "./stack.js";

test.use({ hubApp: "hub-only", hubProviders: "github", hubPasskeys: true, actionTimeout: 60_000, navigationTimeout: 90_000 });

/** The hub's host name, the rpId its passkeys are made for. */
const HUB_RP_ID = new URL(HUB_ORIGIN).hostname;

/** Saves the page as the running hub served it, when EVO_AUTH_HUB_PAGE_SHOTS names a folder; Chromium only. */
async function shot(page: Page, browserName: string, name: string): Promise<void> {
  const folder = process.env["EVO_AUTH_HUB_PAGE_SHOTS"];
  if (folder === undefined || folder === "" || browserName !== "chromium") return;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: join(folder, name) });
}

/** Refusals the cases cause on purpose (a cancelled confirmation's page, the 403 before a confirmation) are expected. */
function allowRefusals(guards: Guard[]): void {
  for (const guard of guards) guard.allowed.push(/status of 40[013]\b/);
}

/**
 * Makes the user's hub account passkey-only, in this page: GitHub sign-in at the hub, a GitHub confirmation, a passkey
 * added from the hub's profile, then GitHub disconnected with the passkey as the confirmation. Leaves the page signed in
 * at the hub on its profile, and returns the one credential the context's authenticator holds for the hub.
 */
async function passkeyOnlyAtHub(page: Page, hub: HubStack, user: FakeUser): Promise<Awaited<ReturnType<BrowserContext["credentials"]["get"]>>[number]> {
  await signInAtHub(page, hub, user);
  await page.goto(`${HUB_ORIGIN}/auth/github/start?intent=reverify&redirect=%2Fprofile`);
  await page.waitForURL((url) => url.origin === HUB_ORIGIN && url.pathname === "/profile", { timeout: 60_000 });
  await settle(page);
  await clickWhenHydrated(page.getByRole("button", { name: "Add a passkey" }));
  await page.getByLabel("Name your new passkey").fill("Hub key");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Passkey added. You can sign in with it now." })).toBeVisible({ timeout: 30_000 });

  // Adding used the confirmation up, so disconnecting asks again and offers the passkey.
  await page.getByRole("button", { name: `Disconnect ${user.login} on GitHub` }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Disconnect", exact: true }).click();
  await dialog.getByRole("button", { name: "Use a passkey" }).click();
  await expect(page.getByRole("button", { name: `Disconnect ${user.login} on GitHub` })).toHaveCount(0, { timeout: 30_000 });
  await settle(page);
  expect((await meOf(page)).accounts).toEqual([]);

  const held = await page.context().credentials.get({ rpId: HUB_RP_ID });
  expect(held).toHaveLength(1);
  return held[0] as (typeof held)[number];
}

/** A client's authorize request asking the hub to re-confirm the person, with its PKCE verifier and state. */
function rerunRequest(): { readonly url: string; readonly verifier: string; readonly state: string } {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  const url = new URL(`${HUB_URL}/oidc/authorize`);
  for (const [name, value] of Object.entries({
    response_type: "code",
    client_id: APP_ORIGIN,
    redirect_uri: APP_HUB_CALLBACK,
    scope: "openid profile email",
    state,
    nonce: randomBytes(16).toString("base64url"),
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    prompt: "login",
    max_age: "0",
  })) {
    url.searchParams.set(name, value);
  }
  return { url: url.href, verifier, state };
}

/**
 * Resolves with the next address the hub sends the browser to at the client's callback. The hub reaches it by a
 * redirect, which a route cannot intercept in every engine, so the request is watched instead. The app's callback then
 * refuses it before any use of the code, since this browser holds no flow cookie of the app's, so the code is left for
 * the test to redeem.
 */
function nextCallback(page: Page): Promise<URL> {
  return new Promise<URL>((resolve) => {
    const seen = (request: import("@playwright/test").Request): void => {
      if (!request.url().startsWith(`${APP_HUB_CALLBACK}?`)) return;
      page.off("request", seen);
      resolve(new URL(request.url()));
    };
    page.on("request", seen);
  });
}

/** Redeems a code at the hub's token endpoint as the client would, and returns the id_token's claims. */
async function claimsFor(code: string, verifier: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${HUB_URL}/oidc/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: APP_HUB_CALLBACK, client_id: APP_ORIGIN, code_verifier: verifier }).toString(),
  });
  expect(response.status, "the hub answers the token request").toBe(200);
  const idToken = ((await response.json()) as { id_token: string }).id_token;
  return JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
}

test.beforeEach(async ({ context }) => {
  await context.credentials.install();
});

test("a person whose only way in is a passkey signs in to the app through the hub's chooser", async ({ page, hub, newContext, guards, browserName }) => {
  test.setTimeout(360_000);
  allowRefusals(guards);
  const user = fakeUser(9601);
  const credential = await passkeyOnlyAtHub(page, hub, user);

  // A fresh browser that holds the same passkey and has no session anywhere.
  const fresh = await newContext();
  await fresh.credentials.install();
  await fresh.credentials.create(HUB_RP_ID, { id: credential.id, userHandle: credential.userHandle, privateKey: credential.privateKey, publicKey: credential.publicKey, signCount: credential.signCount });
  const other = await fresh.newPage();
  const asked = hub.hubGithub.authorizeRequests.length;

  // The app's hub button leads to the hub's chooser: GitHub, then the passkey link.
  await other.goto(`${APP_ORIGIN}/sign-in?redirect=%2F`);
  await clickWhenHydrated(other.getByRole("button", { name: HUB_BUTTON }));
  await expect(other.getByRole("heading", { name: "Sign in to continue to" })).toBeVisible({ timeout: 60_000 });
  const link = other.getByRole("link", { name: "Sign in with a passkey" });
  const href = new URL((await link.getAttribute("href")) ?? "");
  expect(`${href.origin}${href.pathname}`).toBe(`${HUB_ORIGIN}/sign-in`);
  expect(href.searchParams.get("redirect")).toMatch(/^\/auth\/oidc\/authorize\?/);
  expect(href.searchParams.has("intent")).toBe(false);
  await shot(other, browserName, "hub-chooser-passkey.png");

  // The hub's sign-in page runs the passkey sign-in and goes back to authorize, which sends the code to the app.
  await link.click();
  await other.waitForURL((url) => url.origin === HUB_ORIGIN && url.pathname === "/sign-in", { timeout: 60_000 });
  await clickWhenHydrated(other.getByRole("button", { name: "Sign in with a passkey" }));
  await other.waitForURL((url) => url.origin === APP_ORIGIN && url.pathname === "/", { timeout: 60_000 });
  await expectSignedIn(other, user);
  expect(hub.hubGithub.authorizeRequests.length).toBe(asked);
  const me = await meOf(other);
  expect(me.accounts).toEqual([expect.objectContaining({ provider: HUB_PROVIDER.id })]);
});

test("a passkey-only hub user re-confirms for a client with a fresh auth_time, and a cancelled prompt gives login_required", async ({ page, context, hub, guards, browserName }) => {
  test.setTimeout(360_000);
  allowRefusals(guards);
  const user = fakeUser(9602);
  const credential = await passkeyOnlyAtHub(page, hub, user);
  // The client asks for a re-confirmation: the hub's sign-in page confirms with the passkey by itself and goes back.
  const first = rerunRequest();
  const before = Math.floor(Date.now() / 1000);
  const reached = nextCallback(page);
  await page.goto(first.url);
  const answered = await reached;
  expect(answered.searchParams.get("state")).toBe(first.state);
  const code = answered.searchParams.get("code");
  expect(code, `the hub answered ${answered.search}`).not.toBeNull();
  const claims = await claimsFor(code as string, first.verifier);
  expect(typeof claims["auth_time"]).toBe("number");
  expect(claims["auth_time"] as number).toBeGreaterThanOrEqual(before);
  expect((await context.credentials.get({ id: credential.id }))[0]?.signCount).toBeGreaterThan(credential.signCount);
  // The app's own callback, without a sign-in of its own in this browser, refused the visit; its page has loaded.
  await page.waitForURL((url) => url.origin === APP_ORIGIN, { timeout: 60_000 });
  await settle(page);

  // A second request whose prompt is cancelled: the device no longer offers the passkey, which the browser reports as a
  // cancel. The page stays with Try again and Cancel and no refusal line; Cancel goes back, and the client gets
  // login_required.
  await context.credentials.delete(credential.id);
  const second = rerunRequest();
  await page.goto(second.url);
  await page.waitForURL((url) => url.origin === HUB_ORIGIN && url.pathname === "/sign-in" && url.searchParams.get("intent") === "reverify", { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: "Confirm it's you" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await shot(page, browserName, "hub-confirm-cancelled.png");
  const reachedAgain = nextCallback(page);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const refused = await reachedAgain;
  expect(refused.searchParams.get("error")).toBe("login_required");
  expect(refused.searchParams.get("state")).toBe(second.state);
  expect(refused.searchParams.has("code")).toBe(false);
});
