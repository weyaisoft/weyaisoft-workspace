// TST-0222's browser cases, written once and run on both example stacks (usernames-admin.spec.ts on Convex,
// server-usernames-admin.spec.ts on evo-auth-server), whose configs have usernames on (review 18 section 11 step 3;
// REQ-0204, REQ-0206): a person signs up with an address, a password and a username and signs out; an administrator,
// listed in the stack's copy as an operator would list them, finds the person on the admin page by the start of their
// username in another letter case, opens them, sees the name in the Username row, clears it through the confirmation
// (a provider reverification, then the dialog again) and sees "No username"; the person then cannot sign in with the
// name and can with the address. Every address is made up, under example.test.
//
// The 4xx this causes on purpose: the clear's first POST answers 403 reverification_required (fixtures.ts expects it),
// and the person's sign-in with the cleared name answers 400, allowed in the person's context only.

import type { BrowserContext, BrowserContextOptions, Page, TestType } from "@playwright/test";
import { expect } from "@playwright/test";
import { type FakeUser, clickWhenHydrated, fakeUser, settle } from "./fixtures.js";
import { emailOf, nameOf } from "./email-fixtures.js";
import { passwordOf, signInWithPassword, signOut } from "./password-cases.js";
import { profileId } from "./second-factor-cases.js";
import { refusedWith, usernameOf } from "./usernames-cases.js";
import { signUpWithUsername } from "./usernames-sign-up-cases.js";

/** What a stack gives these cases: the admin's GitHub sign-in, the fake GitHub's answer, and the admins list. */
export interface AdminStack {
  /** Signs the page in as this user through the example's "Sign in with GitHub", lands on `to` and waits for the header. */
  signIn(page: Page, user: FakeUser, to: string): Promise<void>;
  /** Sets the stack's fake GitHub to answer as this user from now on (the admin's reverification). */
  answerAs(user: FakeUser): void;
  /** Lists these user ids in admins.userIds in the stack's copy, as an operator would; empty puts the example's list back. */
  listAdmins(userIds: readonly string[]): Promise<void>;
}

interface Fixtures {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  readonly browserName: string;
  readonly guards: { readonly allowed: RegExp[] }[];
  readonly admins: AdminStack;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTest = TestType<any, any>;

/** The admin page's Username row value: the details' dd that follows the "Username" dt. */
export function usernameRowOf(page: Page): ReturnType<Page["locator"]> {
  return page.locator(".evo-admin-details > dd[data-evo-username-row]");
}

/** Opens /admin and waits for the signed-in admin's heading. */
export async function openAdmin(page: Page): Promise<void> {
  await page.goto("/admin");
  await settle(page);
  await expect(page.getByRole("heading", { name: "Admin", exact: true })).toBeVisible({ timeout: 60_000 });
}

/** Chooses the search's "Username" option on the open list and searches for `typed`. */
export async function searchByUsername(page: Page, typed: string): Promise<void> {
  await clickWhenHydrated(page.getByRole("button", { name: /^by / }));
  await page.getByRole("menuitemradio", { name: "Username" }).click();
  const box = page.getByLabel("Search users by username");
  await expect(box).toHaveAttribute("placeholder", "Start of a username, such as ada");
  await box.fill(typed);
  await box.press("Enter");
}

/**
 * `tag` sets this run's person apart when one spec file runs the case twice on one server database (the Next.js spec's
 * development and webpack runs): a second sign-up to the first run's address gets the already-registered note, no code.
 */
export function usernameAdminCases(test: AnyTest, label: string, tag = ""): void {
  test.describe(`${label}: usernames on the admin page`, () => {
    test(`${label}: an administrator finds a person by username, clears the name, and the person signs in only with the address`, async ({ page, context, newContext, browserName, guards, admins }: Fixtures) => {
      test.setTimeout(420_000);
      const address = emailOf(`admin-clear${tag}`, browserName);
      const password = passwordOf(`admin-clear${tag}`, browserName);
      const name = usernameOf(`cleared${tag}`, browserName);
      const person = nameOf(address);

      // The person signs up holding the name, and signs out.
      await signUpWithUsername(page, context, address, password, name, false);
      await signOut(page, person);

      // The admin signs in with GitHub and copies their own id from the profile page.
      const admin = fakeUser(7311);
      const adminContext = await newContext();
      const adminPage = await adminContext.newPage();
      await admins.signIn(adminPage, admin, "/profile");
      const adminId = await profileId(adminPage);
      expect(adminId).toMatch(/^[\x21-\x7e]{1,64}$/);

      // Listing the admins rewrites the copy's config, and the development server then reloads every open page: both
      // pages are parked on about:blank first, so no reload cuts a load short.
      const park = async (): Promise<void> => {
        await settle(adminPage);
        await adminPage.goto("about:blank");
        await page.goto("about:blank");
      };
      try {
        await park();
        await admins.listAdmins([adminId]);

        // The search's Username option finds the person by the start of the name, in another letter case.
        await openAdmin(adminPage);
        const prefix = name.slice(0, -2).toUpperCase();
        await searchByUsername(adminPage, prefix);
        await expect(adminPage.locator(".evo-admin-result-bar")).toContainText(`1 user whose username starts with ${prefix}`);
        const row = adminPage.getByRole("row", { name: `Open ${person}` });
        await expect(row.locator("[data-evo-username]")).toHaveText(name);
        await row.click();
        await expect(adminPage.locator(".evo-admin-user-name")).toContainText(person);
        const value = usernameRowOf(adminPage);
        await expect(value.locator("[data-evo-username]")).toHaveText(name);

        // Clear: the first confirm goes to the provider and back, the dialog opens again, and a second click clears.
        admins.answerAs(admin);
        await value.getByRole("button", { name: `Clear ${person}'s username` }).click();
        const dialog = adminPage.getByRole("alertdialog");
        await expect(dialog.getByRole("heading", { name: `Clear the username ${name}?` })).toBeVisible();
        await expect(dialog).toContainText("They can choose a new one from their account page.");
        await dialog.getByRole("button", { name: "Clear", exact: true }).click();
        await adminPage.waitForURL((url) => url.pathname === "/admin" && !url.search.includes("evo_reverified"), { timeout: 60_000 });
        await expect(dialog).toContainText(`You confirmed with GitHub. Confirm once more to clear the username ${name}.`, { timeout: 30_000 });
        await dialog.getByRole("button", { name: "Clear", exact: true }).click();
        await expect(adminPage.locator(".evo-admin [data-evo-toast-region]")).toHaveText("Username cleared", { timeout: 30_000 });
        await expect(value).toHaveText("No username");
        await expect(value.getByRole("button")).toHaveCount(0);

        // The cleared name no longer finds anyone.
        await openAdmin(adminPage);
        await searchByUsername(adminPage, prefix);
        await expect(adminPage.getByRole("heading", { name: "No user matches" })).toBeVisible({ timeout: 30_000 });
      } finally {
        await park();
        await admins.listAdmins([]);
      }

      // The person cannot sign in with the cleared name (the server's one refusal, a 400) and can with the address.
      for (const guard of guards) guard.allowed.push(/status of 400\b/);
      await refusedWith(page, name, password);
      await signInWithPassword(page, address, password);
    });
  });
}
