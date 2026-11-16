// TST-0214's cases, written once and run on both example stacks (usernames.spec.ts on Convex, server-usernames.spec.ts on
// evo-auth-server), whose configs have usernames on (review 18 section 11 step 1): a person signs up with an address and
// a password, adds a username in the profile, signs out and signs in with the username; a wrong password and an unknown
// name get the same refusal; the address still signs in; the name is changed and removed, the confirm-identity dialog
// opening only if the server asks, and the old name no longer signs in. Every address is made up, under example.test.

import type { BrowserContext, BrowserContextOptions, Locator, Page, TestType } from "@playwright/test";
import { expect } from "@playwright/test";
import { clickWhenHydrated, settle } from "./fixtures.js";
import { USERNAME_REFUSED, accountMenuOf, emailOf, hasSession, nameOf, signInField } from "./email-fixtures.js";
import { passwordOf, signInWithPassword, signOut, signUp } from "./password-cases.js";

interface Fixtures {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  readonly browserName: string;
  readonly guards: { readonly allowed: RegExp[] }[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTest = TestType<any, any>;

export { USERNAME_REFUSED };

/** A username for one case: letters, a dot and the engine, so no engine meets another's name. */
export const usernameOf = (step: string, engine: string): string => `${step}.${engine}`;

/**
 * A refused password answers 400 on purpose, and a change or removal the server wants confirmed answers 403; each engine
 * also prints those as failed loads: expected, in every context the case has opened so far.
 */
function refusalsExpected(guards: Fixtures["guards"]): void {
  for (const guard of guards) guard.allowed.push(/status of 40[03]\b/);
}

/** The profile's Username section. */
export function usernameSection(page: Page): Locator {
  return page.locator(".evo-section").filter({ has: page.getByRole("heading", { name: "Username", exact: true }) });
}

/** Opens the profile and waits for its Username section. */
export async function openProfile(page: Page): Promise<void> {
  await page.goto("/profile");
  await expect(usernameSection(page)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** Opens the sign-in page, types `typed` in the field, Continue, and stops on the password step. */
export async function toUsernameStep(page: Page, typed: string): Promise<void> {
  await page.goto("/sign-in");
  const field = signInField(page);
  await clickWhenHydrated(field);
  await expect(page.getByLabel("Email or username", { exact: true })).toBeVisible();
  await field.fill(typed);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Enter your password" })).toBeVisible({ timeout: 30_000 });
}

/** Signs in with a username and password and waits for the header of the user with this address. */
export async function signInWithUsername(page: Page, typed: string, password: string, address: string): Promise<void> {
  await toUsernameStep(page, typed);
  await expect(page.getByRole("button", { name: "Email me a code" })).toHaveCount(0);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** A username and password the server refuses: the one refusal, and still signed out. */
export async function refusedWith(page: Page, typed: string, password: string): Promise<void> {
  await toUsernameStep(page, typed);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // The card's own refusal: a Next.js app has a second role="alert" element, its route announcer.
  await expect(page.getByRole("alert").and(page.locator("[data-evo-refusal]"))).toHaveText(USERNAME_REFUSED, { timeout: 30_000 });
  expect(await hasSession(page)).toBe(false);
}

/** In the open confirm-identity dialog, or the remove dialog showing its choices: "Use your password", the password, Confirm. */
async function confirmWithPassword(page: Page, password: string): Promise<void> {
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  await dialog.getByRole("button", { name: "Use your password" }).click();
  await dialog.getByLabel("Password", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
}

/** The editor open, `name` typed and Save pressed; the dialog answered with the password if the server asks. */
export async function saveUsername(page: Page, name: string, password: string): Promise<void> {
  const section = usernameSection(page);
  await section.getByLabel("Username", { exact: true }).fill(name);
  await section.getByRole("button", { name: "Save", exact: true }).click();
  const shown = section.locator(".evo-row-label").filter({ hasText: name });
  const asked = page.getByRole("dialog").filter({ hasText: "Confirm it's you to continue." });
  await expect(shown.or(asked)).toBeVisible({ timeout: 30_000 });
  if (await asked.isVisible()) await confirmWithPassword(page, password);
  await expect(shown).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

export function usernameCases(test: AnyTest, label: string): void {
  test.describe(`${label}: signing in with a username`, () => {
    test(`${label}: a person adds a username, signs in with it, meets one refusal for a wrong password and an unknown name, and changes and removes it`, async ({ page, context, browserName, guards }: Fixtures) => {
      test.setTimeout(300_000);
      const address = emailOf("username", browserName);
      const password = passwordOf("username", browserName);
      const name = usernameOf("ada", browserName);
      const changed = usernameOf("lovelace", browserName);
      await signUp(page, context, address, password);

      // The first name: "Add a username" asks for nothing and saves at once.
      await openProfile(page);
      const section = usernameSection(page);
      await expect(section).toContainText("No username yet");
      await clickWhenHydrated(section.getByRole("button", { name: "Add a username" }));
      await section.getByLabel("Username", { exact: true }).fill(name);
      await section.getByRole("button", { name: "Save", exact: true }).click();
      await expect(section.locator(".evo-row-label")).toHaveText(name, { timeout: 30_000 });
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // Signed out, the name in capitals signs the person in: the card lower-cases it.
      await signOut(page, nameOf(address));
      await signInWithUsername(page, ` ${name.toUpperCase()} `, password, address);
      await signOut(page, nameOf(address));

      // A wrong password and an unknown name: the same refusal.
      refusalsExpected(guards);
      await refusedWith(page, name, passwordOf("wrong", browserName));
      await refusedWith(page, usernameOf("nobody", browserName), password);

      // The address and the password still sign in.
      await signInWithPassword(page, address, password);

      // Changing the name: the dialog opens only if the server asks for a recent confirmation.
      await openProfile(page);
      await clickWhenHydrated(usernameSection(page).getByRole("button", { name: "Change", exact: true }));
      await saveUsername(page, changed, password);

      // Removing it: its dialog, then the confirm choices only if the server asks.
      await usernameSection(page).getByRole("button", { name: `Remove ${changed}` }).click();
      const removal = page.getByRole("alertdialog");
      await expect(removal).toContainText("Remove your username?");
      await removal.getByRole("button", { name: "Remove", exact: true }).click();
      const empty = usernameSection(page).getByText("No username yet");
      const asked = removal.getByRole("button", { name: "Use your password" });
      await expect(empty.or(asked)).toBeVisible({ timeout: 30_000 });
      if (await asked.isVisible()) await confirmWithPassword(page, password);
      await expect(empty).toBeVisible({ timeout: 30_000 });

      // The removed name and the first one no longer sign in.
      await signOut(page, nameOf(address));
      await refusedWith(page, changed, password);
      await refusedWith(page, name, password);
    });

    test(`${label}: a name the rule refuses is refused on the card and nothing is sent`, async ({ page }: Fixtures) => {
      const sent: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST") sent.push(new URL(request.url()).pathname);
      });
      await page.goto("/sign-in");
      const field = signInField(page);
      await clickWhenHydrated(field);
      for (const typed of ["ab", "a..b", "12345"]) {
        await field.fill(typed);
        await page.getByRole("button", { name: "Continue" }).click();
        await expect(page.locator("[data-evo-email-form] [data-evo-error]")).toHaveText(USERNAME_REFUSED);
      }
      await expect(page.getByRole("heading", { name: "Enter your password" })).toHaveCount(0);
      expect(sent).toEqual([]);
    });
  });
}
