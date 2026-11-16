// TST-0168's cases, written once and run on both example stacks (password.spec.ts on Convex, server-password.spec.ts on
// evo-auth-server): a person signs up with an address and a password and the emailed code, signs out and back in with
// the password; resets it by email from another browser, which signs the first one out; and changes their name,
// address and password on the profile, the confirm-identity dialog asking before each of the two changes that need it,
// and again before adding a passkey, where it offers the password to a person whose only sign-in is the address.
// On Convex the admin page then shows whether a password is set. Every address is made up, under example.test; each
// example's copy has the breach check off, so nothing is sent to Have I Been Pwned.

import type { BrowserContext, BrowserContextOptions, Page, TestType } from "@playwright/test";
import { expect } from "@playwright/test";
import { clickWhenHydrated, settle } from "./fixtures.js";
import { accountMenuOf, emailOf, hasSession, nameOf, readMailbox } from "./email-fixtures.js";

interface Fixtures {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  readonly browserName: string;
  readonly guards: { readonly allowed: RegExp[] }[];
}

// The fixtures each stack's test object gives; the cases use only these.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTest = TestType<any, any>;

/** A password for one case: long enough for the default minimum of 15, and different per engine and step. */
export const passwordOf = (step: string, engine: string): string => `correct horse ${step} ${engine} staple`;

/**
 * A refused password or a session that has ended answers 400 or 401 on purpose, which each engine also prints as a
 * failed load: those lines are expected, in every context the case has opened so far.
 */
function refusalsExpected(guards: Fixtures["guards"]): void {
  for (const guard of guards) guard.allowed.push(/status of 40[01]\b/);
}

/**
 * On the sign-up card: its password state. Both examples have passkey sign-up on, so the card opens on the passkey's
 * first screen; "Use a password instead" opens the password state, keeping the address.
 */
export async function choosePassword(page: Page): Promise<void> {
  await clickWhenHydrated(page.getByRole("button", { name: "Use a password instead" }));
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
}

/** Opens /sign-up, makes the account with the emailed code and waits for the signed-in header. */
export async function signUp(page: Page, context: BrowserContext, address: string, password: string): Promise<void> {
  await page.goto("/sign-up");
  await choosePassword(page);
  const field = page.getByLabel("Email address");
  await clickWhenHydrated(field);
  await field.fill(address);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  expect(await hasSession(page)).toBe(false);
  const message = await readMailbox(context, address);
  expect(message.code).toMatch(/^\d{6}$/);
  await page.getByLabel("Code").fill(message.code as string);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** Opens the sign-in page, types the address, Continue, and stops on the password step. */
export async function toPasswordStep(page: Page, address: string): Promise<void> {
  await page.goto("/sign-in");
  const field = page.getByLabel("Email address");
  await clickWhenHydrated(field);
  await field.fill(address);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Enter your password" })).toBeVisible({ timeout: 30_000 });
}

/** Signs in with the address and password and waits for the header of the user named `name`. */
export async function signInWithPassword(page: Page, address: string, password: string, name = nameOf(address)): Promise<void> {
  await toPasswordStep(page, address);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: `Account menu for ${name}` })).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** Signs the page out through the account menu of the user named `name`. */
export async function signOut(page: Page, name: string): Promise<void> {
  await clickWhenHydrated(page.getByRole("button", { name: `Account menu for ${name}` }));
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByText("You are signed out.")).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** In the open confirm-identity dialog: "Use your password", the password, Confirm; waits for the dialog to close. */
async function confirmWithPassword(page: Page, password: string): Promise<void> {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Use your password" }).click();
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

export function passwordCases(test: AnyTest, label: string): void {
  test.describe(`${label}: signing up and in with a password`, () => {
    test(`${label}: a person signs up with the emailed code, signs out, and signs back in with the password`, async ({ page, context, browserName, guards }: Fixtures) => {
      const address = emailOf("signup", browserName);
      const password = passwordOf("first", browserName);
      await signUp(page, context, address, password);
      expect(await hasSession(page)).toBe(true);
      await signOut(page, nameOf(address));
      expect(await hasSession(page)).toBe(false);

      // A wrong password is refused without saying which of the two was wrong.
      refusalsExpected(guards);
      await toPasswordStep(page, address);
      await page.getByLabel("Password", { exact: true }).fill(passwordOf("wrong", browserName));
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("That email address and password didn't work.");

      await signInWithPassword(page, address, password);
      expect(await hasSession(page)).toBe(true);
    });

    test(`${label}: a reset by email from another browser saves the new password and signs the first browser out`, async ({ page, context, newContext, browserName, guards }: Fixtures) => {
      const address = emailOf("reset", browserName);
      const first = passwordOf("before", browserName);
      const second = passwordOf("after", browserName);
      await signUp(page, context, address, first);

      const elsewhere = await newContext();
      refusalsExpected(guards);
      const other = await elsewhere.newPage();
      await toPasswordStep(other, address);
      await other.getByRole("button", { name: "Forgot password?" }).click();
      await expect(other.getByRole("heading", { name: "Reset your password" })).toBeVisible();
      await other.getByRole("button", { name: "Send code" }).click();
      await expect(other.getByRole("heading", { name: "Choose a new password" })).toBeVisible({ timeout: 30_000 });
      const message = await readMailbox(elsewhere, address, 2);
      expect(message.code).toMatch(/^\d{6}$/);
      await other.getByLabel("Code").fill(message.code as string);
      await other.getByLabel("New password", { exact: true }).fill(second);
      await other.getByRole("button", { name: "Save password" }).click();
      await expect(other.getByRole("heading", { name: "Password saved" })).toBeVisible({ timeout: 30_000 });
      await expect(other.getByText("Other devices that were signed in to your account have been signed out.")).toBeVisible();
      await other.getByRole("button", { name: "Continue to Example app" }).click();
      await expect(accountMenuOf(other, address)).toBeVisible({ timeout: 30_000 });
      await settle(other);

      // The first browser's session ended with the reset.
      expect(await hasSession(page)).toBe(false);
      // The old password no longer works; the new one does.
      await toPasswordStep(page, address);
      await page.getByLabel("Password", { exact: true }).fill(first);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("That email address and password didn't work.");
      await signInWithPassword(page, address, second);
      await other.close();
    });

    test(`${label}: the profile changes the name with no dialog, and the address, the password and a new passkey each after the dialog`, async ({ page, context, browserName }: Fixtures) => {
      test.setTimeout(240_000);
      // Playwright's virtual authenticator, as passkeys.spec.ts uses it, so every engine can make the passkey.
      await context.credentials.install();
      const address = emailOf("profile", browserName);
      const moved = emailOf("moved", browserName);
      const first = passwordOf("profile", browserName);
      const second = passwordOf("changed", browserName);
      const name = `Ada ${browserName}`;
      await signUp(page, context, address, first);
      await page.goto("/profile");
      await expect(page.getByRole("heading", { name: "Name", exact: true })).toBeVisible({ timeout: 30_000 });
      await settle(page);

      // The name: saved at once, with no confirmation.
      await clickWhenHydrated(page.getByRole("button", { name: "Change your name" }));
      await page.getByLabel("Your name").fill(name);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Name saved.")).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // The address: the dialog first, then the new address and its code.
      await page.getByRole("button", { name: "Change address" }).click();
      await expect(page.getByRole("dialog")).toContainText("Confirm it's you first. Then enter the new address.");
      await confirmWithPassword(page, first);
      await page.getByLabel("New email address").fill(moved);
      await page.getByRole("button", { name: "Send code" }).click();
      const message = await readMailbox(context, moved);
      await page.getByLabel(`Enter the code we sent to ${moved}`).fill(message.code as string);
      await page.getByRole("button", { name: "Confirm", exact: true }).click();
      await expect(page.getByText("Address changed. Other devices signed in to your account were signed out.")).toBeVisible({ timeout: 30_000 });

      // The password: the dialog asks again, since one confirmation covers one change.
      await page.getByRole("button", { name: "Change password" }).click();
      await expect(page.getByRole("dialog")).toContainText("Confirm it's you first. Then choose the new password.");
      await confirmWithPassword(page, first);
      await page.getByLabel("New password", { exact: true }).fill(second);
      await page.getByRole("button", { name: "Save password" }).click();
      await expect(page.getByText("Password changed. Other devices signed in to your account were signed out.")).toBeVisible({ timeout: 30_000 });
      expect(await hasSession(page)).toBe(true);

      // A passkey: that change used the confirmation up, so the dialog asks again and offers the password, since the
      // person has no provider. Confirmed, the naming row says so and the browser makes the passkey.
      await clickWhenHydrated(page.getByRole("button", { name: "Add a passkey" }));
      await expect(page.getByRole("dialog")).toContainText("Use your password");
      await confirmWithPassword(page, second);
      await expect(page.getByText("Confirmed with your password")).toBeVisible();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: "Passkey added. You can sign in with it now." })).toBeVisible({ timeout: 30_000 });

      // Signed out, the new address and the new password sign the person in under the new name.
      await signOut(page, name);
      await signInWithPassword(page, moved, second, name);
    });
  });
}

/** Signs `page` up and returns the new user's id, as UserProfile shows it under the name. */
export async function signedUpId(page: Page, context: BrowserContext, address: string, password: string): Promise<string> {
  await signUp(page, context, address, password);
  await page.goto("/profile");
  const line = page.locator(".evo-profile-id");
  await expect(line).toBeVisible({ timeout: 30_000 });
  await settle(page);
  return (await line.locator("span").nth(1).textContent()) ?? "";
}
