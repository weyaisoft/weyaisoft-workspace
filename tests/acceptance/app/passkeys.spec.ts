// Passkeys in three browsers (TST-0128, ARC-0080, REQ-0129, REQ-0131, REQ-0132, REQ-0134): the example with passkeys
// on, and Playwright's virtual authenticator in each browser context. The authenticator replaces navigator.credentials
// in the page (docs/spikes/webauthn.md): it always registers ES256, always reports user present and verified, and accepts
// a credential for another rpId, so the cases that need a credential the page cannot make seed one through it.
//
// Each case signs a fresh fake GitHub user in, confirms with GitHub (the profile's own reverify route) so that adding a
// passkey needs no dialog, and adds a passkey from the profile. Adding uses that confirmation up, so a later removal or
// deletion asks again and the dialog offers the passkey.

import type { BrowserContext, Page } from "@playwright/test";

import { type FakeUser, type Guard, clickWhenHydrated, expect, fakeUser, settle, signIn, test } from "./fixtures.js";
import type { Stack } from "./stack.js";

test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

const ADDED = "Passkey added. You can sign in with it now.";
const REFUSED = "Couldn't sign you in with a passkey. Try again, or use another way to sign in.";

/** A refused passkey sign-in answers 400 or 401, which the browser writes as a console error: expected in these cases. */
function allowRefusals(guards: Guard[]): void {
  for (const guard of guards) guard.allowed.push(/status of 40[01]\b/);
}

/** Signs the user in with GitHub, confirms with GitHub, and adds a passkey with this name from the profile. */
async function signInAndAddPasskey(page: Page, stack: Stack, user: FakeUser, name: string): Promise<void> {
  await signIn(page, stack, user, "/profile");
  await page.goto("/auth/github/start?intent=reverify&redirect=%2Fprofile");
  await page.waitForURL((url) => url.pathname === "/profile", { timeout: 60_000 });
  await settle(page);
  await clickWhenHydrated(page.getByRole("button", { name: "Add a passkey" }));
  const field = page.getByLabel("Name your new passkey");
  await field.fill(name);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: ADDED })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".evo-passkey-row").filter({ hasText: name })).toHaveCount(1);
  await settle(page);
}

/** Signs out through the account menu on the profile page. */
async function signOut(page: Page, user: FakeUser): Promise<void> {
  await page.goto("/profile");
  await clickWhenHydrated(page.getByRole("button", { name: `Account menu for ${user.name}` }));
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByText("You are signed out.")).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** Opens the sign-in page and clicks "Sign in with a passkey". */
async function startPasskeySignIn(page: Page, to = "/profile"): Promise<void> {
  await page.goto(`/sign-in?redirect=${encodeURIComponent(to)}`);
  await clickWhenHydrated(page.getByRole("button", { name: "Sign in with a passkey" }));
}

/** Signs in with the passkey alone and lands on the profile, signed in as the user. */
async function signInWithPasskey(page: Page, user: FakeUser): Promise<void> {
  await startPasskeySignIn(page);
  await page.waitForURL((url) => url.pathname === "/profile", { timeout: 60_000 });
  await expect(page.getByRole("button", { name: `Account menu for ${user.name}` })).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** A passkey sign-in the server refuses: the card's refusal line, and still signed out. */
async function expectSignInRefused(page: Page): Promise<void> {
  await startPasskeySignIn(page);
  await expect(page.getByRole("alert")).toContainText(REFUSED, { timeout: 30_000 });
  expect(new URL(page.url()).pathname).toBe("/sign-in");
  await expect(page.getByRole("button", { name: /^Account menu for / })).toHaveCount(0);
  await settle(page);
}

/** The one credential the context's authenticator holds for localhost. */
async function onlyCredential(context: BrowserContext): Promise<Awaited<ReturnType<BrowserContext["credentials"]["get"]>>[number]> {
  const held = await context.credentials.get({ rpId: "localhost" });
  expect(held).toHaveLength(1);
  return held[0] as (typeof held)[number];
}

/** Puts the same credential back into the authenticator for rpId with this counter, as a clone or another site would hold it. */
async function reseed(context: BrowserContext, credential: Awaited<ReturnType<typeof onlyCredential>>, rpId: string, signCount: number): Promise<void> {
  await context.credentials.delete(credential.id);
  await context.credentials.create(rpId, { id: credential.id, userHandle: credential.userHandle, privateKey: credential.privateKey, publicKey: credential.publicKey, signCount });
}

test.beforeEach(async ({ context }) => {
  await context.credentials.install();
});

test("register from the profile, sign out, sign in with only the passkey, confirm with it, rename, remove and be refused", async ({ page, context, stack, guards }) => {
  test.setTimeout(300_000);
  allowRefusals(guards);
  const user = fakeUser(8801);
  await signInAndAddPasskey(page, stack, user, "Test key");
  const credential = await onlyCredential(context);
  // Registered for the app's host, as the browser saw it: one discoverable credential, its counter still 0.
  expect(credential.rpId).toBe("localhost");
  expect(credential.signCount).toBe(0);

  // Sign out, then in again with the passkey alone: GitHub is not asked.
  await signOut(page, user);
  const asked = stack.fake.authorizeRequests.length;
  await signInWithPasskey(page, user);
  expect(stack.fake.authorizeRequests.length).toBe(asked);
  await expect(page.locator(".evo-passkey-row").filter({ hasText: "Test key" })).not.toContainText("Never used");

  // Rename.
  await clickWhenHydrated(page.getByRole("button", { name: "Rename Test key" }));
  await page.getByLabel("Rename this passkey").fill("Work key");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Passkey renamed." })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".evo-passkey-row").filter({ hasText: "Work key" })).toHaveCount(1);

  // Remove: the session's sign-in by passkey is no recent confirmation, so the dialog asks, offers the passkey, and the
  // confirmation with that same passkey lets the removal through.
  await page.getByRole("button", { name: "Remove Work key" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("heading", { name: "Remove “Work key”?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Remove passkey" }).click();
  await expect(dialog).toContainText("Confirm it's you to continue.", { timeout: 30_000 });
  await dialog.getByRole("button", { name: "Use a passkey" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Passkey removed." })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".evo-passkey-row")).toHaveCount(0);
  // The confirmation was a real assertion: the authenticator's counter moved on from the sign-in's 1.
  expect((await onlyCredential(context)).signCount).toBe(2);

  // The device still holds the credential; the server no longer knows it.
  await signOut(page, user);
  await expectSignInRefused(page);
});

test("a passkey made for another rpId is refused", async ({ page, context, stack, guards }) => {
  test.setTimeout(240_000);
  allowRefusals(guards);
  const user = fakeUser(8802);
  await signInAndAddPasskey(page, stack, user, "Moved key");
  await signOut(page, user);

  // The same key pair and credential id, held for another site, and sign-in options that name that site, as a page of
  // another site would ask: the browser signs for that rpId and the server's rpIdHash check refuses it.
  await reseed(context, await onlyCredential(context), "example.com", 0);
  await page.route("**/auth/passkeys/signin/options", async (route) => {
    const response = await route.fetch();
    const options = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...options, rpId: "example.com" } });
  });
  await expectSignInRefused(page);
  expect((await context.credentials.get({ rpId: "example.com" }))[0]?.signCount).toBe(1);
});

test("a counter that went backwards is refused, and the same key with a higher counter signs in", async ({ page, context, stack, guards }) => {
  test.setTimeout(300_000);
  allowRefusals(guards);
  const user = fakeUser(8803);
  await signInAndAddPasskey(page, stack, user, "Counted key");
  await signOut(page, user);
  await signInWithPasskey(page, user);
  await signOut(page, user);
  await signInWithPasskey(page, user);
  await signOut(page, user);
  const credential = await onlyCredential(context);
  expect(credential.signCount).toBe(2);

  // A copy of the key whose counter is behind: its next assertion reports 1, not above the stored 2.
  await reseed(context, credential, "localhost", 0);
  await expectSignInRefused(page);

  // The same key with a counter ahead signs in, so the refusal was the counter's.
  await reseed(context, credential, "localhost", 10);
  await signInWithPasskey(page, user);
});

test("a banned user is refused at passkey sign-in", async ({ page, stack, guards }) => {
  test.setTimeout(240_000);
  allowRefusals(guards);
  const user = fakeUser(8804);
  await signInAndAddPasskey(page, stack, user, "Banned key");
  const id = (await page.locator(".evo-profile-id span").nth(1).textContent()) ?? "";
  expect(id).toMatch(/^[\x21-\x7e]{1,64}$/);
  await signOut(page, user);
  await stack.ban(id);
  await expectSignInRefused(page);
});

test("a deleted user is refused at passkey sign-in, after confirming the deletion with the passkey", async ({ page, stack, guards }) => {
  test.setTimeout(240_000);
  allowRefusals(guards);
  const user = fakeUser(8805);
  await signInAndAddPasskey(page, stack, user, "Deleted key");

  // Delete the account: adding the passkey used the confirmation up, so the dialog asks again and offers the passkey.
  await clickWhenHydrated(page.getByRole("button", { name: "Delete account" }));
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("heading", { name: "Delete your account?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Delete my account" }).click();
  await dialog.getByRole("button", { name: "Use a passkey" }).click();
  await expect(page.getByText("You are signed out.")).toBeVisible({ timeout: 30_000 });
  await settle(page);

  await expectSignInRefused(page);
});
