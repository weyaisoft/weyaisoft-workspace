// TST-0233's sign-in cases on examples/nextjs-server and evo-auth-server (REQ-0218, REQ-0222, review 19 section 9): a
// person signs in by the fake provider, by password, by passkey and with the second step, each time starting from the
// protected page while signed out and ending on it; and reverification, a guarded action that asks for a recent
// confirmation and then runs on the confirmation the server reads from the new access token. The cases run on the
// example's pnpm dev (its custom server in development), whose development mailbox holds the emailed codes. Passkeys are
// Playwright's virtual authenticator in the browser context. Every address is made up, under example.test; the copy's
// breach check is off, so nothing is sent to Have I Been Pwned.

import type { Page } from "@playwright/test";
import { accountMenuOf, emailOf, hasSession, nameOf, readMailbox } from "./email-fixtures.js";
import { clickWhenHydrated, fakeUser, settle } from "./fixtures.js";
import { expect, signInWithGithub, test } from "./nextjs-fixtures.js";
import { createPasskey, proveWithCode, startPasskeySignUp } from "./passkey-sign-up-cases.js";
import { passwordOf, signOut, signUp } from "./password-cases.js";
import { confirmIn, setUpFromProfile } from "./second-factor-cases.js";

/** The protected page's signed-in content: its heading and the facts the app server rendered. */
async function expectProtected(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("heading", { name: "Protected", level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("main dl.facts").first()).toContainText(name);
  expect(new URL(page.url()).pathname).toBe("/protected");
}

/** Opens the protected page signed out: the server sends the browser to sign in, with redirect naming the page. */
async function fromProtected(page: Page): Promise<void> {
  await page.goto("/protected");
  await page.waitForURL((url) => url.pathname === "/sign-in" && url.searchParams.get("redirect") === "/protected");
  await settle(page);
}

/** On the sign-in page: the address, Continue, the password, Sign in. */
async function passwordStep(page: Page, address: string, password: string): Promise<void> {
  const field = page.getByLabel("Email address");
  await clickWhenHydrated(field);
  await field.fill(address);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Enter your password" })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.describe("Next.js: signing in", () => {
  test.use({ nextSetup: "custom-dev", actionTimeout: 60_000, navigationTimeout: 90_000 });

  test("Next.js: signs in with the fake provider and lands on the protected page", async ({ page, next }) => {
    const user = fakeUser(9401);
    await fromProtected(page);
    await signInWithGithub(page, next, user, "/protected");
    await expectProtected(page, user.name);
    expect(next.github.authorizeRequests.at(-1)?.redirectUri).toBe(`${next.origin}/auth/github/callback`);
  });

  test("Next.js: signs in with a password and lands on the protected page", async ({ page, context, browserName, guards }) => {
    for (const guard of guards) guard.allowed.push(/status of 401\b/);
    const address = emailOf("next-password", browserName);
    const password = passwordOf("signin", browserName);
    await signUp(page, context, address, password);
    await signOut(page, nameOf(address));

    await fromProtected(page);
    await passwordStep(page, address, password);
    await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
    await expectProtected(page, nameOf(address));
  });

  test("Next.js: signs in with a passkey and lands on the protected page", async ({ page, context, browserName, guards }) => {
    test.setTimeout(180_000);
    for (const guard of guards) guard.allowed.push(/status of 40[014]\b/);
    await context.credentials.install();
    const address = emailOf("next-passkey", browserName);
    await startPasskeySignUp(page, address);
    const message = await readMailbox(context, address);
    await proveWithCode(page, message.code as string);
    await createPasskey(page, address);
    await signOut(page, nameOf(address));

    await fromProtected(page);
    await clickWhenHydrated(page.getByRole("button", { name: "Sign in with a passkey" }));
    await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
    await expectProtected(page, nameOf(address));
  });

  test("Next.js: signs in with the second step and lands on the protected page", async ({ page, context, browserName, guards }) => {
    test.setTimeout(180_000);
    for (const guard of guards) guard.allowed.push(/status of 40[013]\b/);
    const address = emailOf("next-two-step", browserName);
    const password = passwordOf("two-step", browserName);
    await signUp(page, context, address, password);
    const { authenticator } = await setUpFromProfile(page, password);
    await signOut(page, nameOf(address));

    await fromProtected(page);
    await passwordStep(page, address, password);
    await expect(page.getByRole("heading", { name: "Two-step sign-in", exact: true })).toBeVisible({ timeout: 30_000 });
    expect(await hasSession(page)).toBe(false);
    await page.getByLabel("Code", { exact: true }).fill(await authenticator.next());
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
    await expectProtected(page, nameOf(address));
  });

  test("Next.js: reverification: the guarded export asks for a confirmation, refuses without one, and runs on the new one", async ({ page, context, browserName, guards }) => {
    test.setTimeout(180_000);
    for (const guard of guards) guard.allowed.push(/status of 40[13]\b/);
    const address = emailOf("next-reverify", browserName);
    const password = passwordOf("reverify", browserName);
    await signUp(page, context, address, password);
    await page.goto("/protected");
    await expectProtected(page, nameOf(address));
    const userId = ((await page.locator("main dl.facts").first().locator("dd").nth(1).textContent()) ?? "").trim();
    expect(userId).not.toBe("");
    const exportButton = page.getByRole("button", { name: "Export my data" });
    const dialog = page.getByRole("dialog");

    // A sign-in is not a confirmation: the server action answers reverification_required and the dialog opens with the
    // app's own title. Cancelled, the first refusal comes back.
    await clickWhenHydrated(exportButton);
    await expect(dialog).toContainText("Confirm it's you to export your data", { timeout: 30_000 });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Not exported: it needs a recent confirmation that it's you." })).toBeVisible();

    // Confirmed with the password: the new access token carries the confirmation, the server reads it, and the export runs.
    await exportButton.click();
    await confirmIn(page, "password", password);
    await expect(page.locator(".export .facts")).toContainText(userId, { timeout: 30_000 });
  });
});
