// TST-0218's cases, written once and run on both example stacks (usernames-sign-up.spec.ts on Convex,
// server-usernames-sign-up.spec.ts on evo-auth-server), whose configs have usernames on (review 18 section 11 step 2): a
// person signs up with an address, a password and a free username, enters the code, is signed in holding it and later
// signs in with it; a second person signs up with the same name, enters the code, is signed in and meets state U1, saves
// another name and signs in with that; a third meets U1, skips it and reaches the app with no username; and a name the
// rule refuses is refused under the sign-up card's field with nothing sent. Every address is made up, under example.test.
//
// Nothing here makes a request that answers 4xx (pitfalls.json's fifth entry): the taken name is said only at completion,
// in a 200, U1's Save is POST /token then POST /account/username for a free name, both 200, leaving U1 by the header's
// Profile link is the provider's own POST /token, 200, and the card refuses a name
// the rule refuses before anything is sent. A reserved name can only be refused by the server, with a 400, so that state
// is left to the React tests (TST-0217) and the screenshots, whose spec expects its own 4xx.

import type { BrowserContext, BrowserContextOptions, Page, TestType } from "@playwright/test";
import { expect } from "@playwright/test";
import { clickWhenHydrated, settle } from "./fixtures.js";
import { accountMenuOf, emailOf, hasSession, nameOf, readMailbox } from "./email-fixtures.js";
import { choosePassword, passwordOf, signOut } from "./password-cases.js";
import { openProfile, signInWithUsername, usernameOf, usernameSection } from "./usernames-cases.js";

interface Fixtures {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  readonly browserName: string;
  readonly guards: { readonly allowed: RegExp[] }[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTest = TestType<any, any>;

/** State U1's title. */
export const U1_TITLE = "Choose another username";
/** The sign-up card's refusal for a name the rule refuses, and U1's. */
export const USERNAME_INVALID = "Use 3 to 30 letters, numbers, dots, dashes or underscores. Start and end with a letter or number.";

/** U1's body for the chosen name. */
export const u1Body = (username: string): string => `Your account is ready, but ${username} was taken. Choose another, or skip and add one later from your account page.`;
/** U1's body when this browser cannot recall the chosen name (review 18 section 15 A3). */
export const U1_BODY_UNNAMED = "The username you chose is already taken. Choose another, or skip. You can add one in your profile.";

/** Opens /sign-up on its password state and fills the address, the username (when given) and the password. */
export async function fillSignUp(page: Page, address: string, password: string, username: string | null): Promise<void> {
  await page.goto("/sign-up");
  await choosePassword(page);
  const field = page.getByLabel("Email address");
  await clickWhenHydrated(field);
  await field.fill(address);
  if (username !== null) await page.getByLabel("Username (optional)", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
}

/**
 * Signs up with the username and the emailed code, and stops once the code is accepted: on the signed-in page when the
 * name was free, or on U1 when it was taken, as `expect` says.
 */
export async function signUpWithUsername(page: Page, context: BrowserContext, address: string, password: string, username: string, expectTaken: boolean): Promise<void> {
  await fillSignUp(page, address, password, username);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  expect(await hasSession(page)).toBe(false);
  const message = await readMailbox(context, address);
  expect(message.code).toMatch(/^\d{6}$/);
  await page.getByLabel("Code").fill(message.code as string);
  await page.getByRole("button", { name: "Create account" }).click();
  if (expectTaken) {
    // Signed in already (the cookies are set), with U1 shown before the redirect.
    await expect(page.getByRole("heading", { name: U1_TITLE })).toBeVisible({ timeout: 30_000 });
    expect(await hasSession(page)).toBe(true);
    await settle(page);
    return;
  }
  await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** The profile's Username section shows this name, or "No username yet" for null. */
async function profileHolds(page: Page, username: string | null): Promise<void> {
  await openProfile(page);
  const section = usernameSection(page);
  if (username === null) await expect(section).toContainText("No username yet");
  else await expect(section.locator(".evo-row-label")).toHaveText(username, { timeout: 30_000 });
}

export function usernameSignUpCases(test: AnyTest, label: string): void {
  test.describe(`${label}: choosing a username at sign-up`, () => {
    test(`${label}: a person signs up with a free username, holds it, and signs in with it`, async ({ page, context, browserName }: Fixtures) => {
      test.setTimeout(300_000);
      const address = emailOf("signup-free", browserName);
      const password = passwordOf("signup-free", browserName);
      const name = usernameOf("free", browserName);
      // Typed with capitals and spaces: the card trims and lower-cases it.
      await signUpWithUsername(page, context, address, password, ` ${name.toUpperCase()} `, false);
      await profileHolds(page, name);
      await signOut(page, nameOf(address));
      await signInWithUsername(page, name, password, address);
    });

    test(`${label}: a second person signs up with a taken name, meets U1, saves another name and signs in with it`, async ({ page, context, browserName }: Fixtures) => {
      test.setTimeout(300_000);
      const name = usernameOf("taken", browserName);
      const holder = emailOf("signup-holder", browserName);
      const holderPassword = passwordOf("signup-holder", browserName);
      await signUpWithUsername(page, context, holder, holderPassword, name, false);
      await signOut(page, nameOf(holder));

      const address = emailOf("signup-second", browserName);
      const password = passwordOf("signup-second", browserName);
      const other = usernameOf("other", browserName);
      await signUpWithUsername(page, context, address, password, name, true);
      await expect(page.locator("[data-evo-lede]")).toHaveText(u1Body(name));
      // A name the rule refuses is refused on U1 too, with nothing sent.
      const posts: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST") posts.push(new URL(request.url()).pathname);
      });
      const field = page.getByLabel("Username", { exact: true });
      await field.fill("ab");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.locator("[data-evo-username-form] [data-evo-error]")).toHaveText(USERNAME_INVALID);
      expect(posts).toEqual([]);
      // Another name saves with no confirmation and goes on into the app.
      await field.fill(other);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
      await settle(page);
      await profileHolds(page, other);
      await signOut(page, nameOf(address));
      await signInWithUsername(page, other, password, address);
      // The first name still belongs to its holder.
      await signOut(page, nameOf(address));
      await signInWithUsername(page, name, holderPassword, holder);
    });

    test(`${label}: a person who meets U1 skips it and reaches the app with no username`, async ({ page, context, browserName }: Fixtures) => {
      test.setTimeout(300_000);
      const name = usernameOf("skipped", browserName);
      const holder = emailOf("signup-skip-holder", browserName);
      await signUpWithUsername(page, context, holder, passwordOf("signup-skip-holder", browserName), name, false);
      await signOut(page, nameOf(holder));

      const address = emailOf("signup-skip", browserName);
      await signUpWithUsername(page, context, address, passwordOf("signup-skip", browserName), name, true);
      await page.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
      await settle(page);
      await profileHolds(page, null);
    });

    test(`${label}: a person who leaves U1 by the header's Profile link sees the profile signed in, with no username`, async ({ page, context, browserName }: Fixtures) => {
      test.setTimeout(300_000);
      const name = usernameOf("left", browserName);
      const holder = emailOf("signup-left-holder", browserName);
      await signUpWithUsername(page, context, holder, passwordOf("signup-left-holder", browserName), name, false);
      await signOut(page, nameOf(holder));

      const address = emailOf("signup-left", browserName);
      await signUpWithUsername(page, context, address, passwordOf("signup-left", browserName), name, true);
      // The header still offers "Sign in" while U1 is open (review 18 section 15 P5); the Profile link leaves U1 in-app.
      await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Profile", exact: true }).click();
      await expect(page).toHaveURL(/\/profile$/);
      await expect(usernameSection(page)).toBeVisible({ timeout: 30_000 });
      await expect(usernameSection(page)).toContainText("No username yet");
      await expect(accountMenuOf(page, address)).toBeVisible();
    });

    test(`${label}: a name the rule refuses is refused under the sign-up card's field and nothing is sent`, async ({ page, browserName }: Fixtures) => {
      const sent: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST") sent.push(new URL(request.url()).pathname);
      });
      await fillSignUp(page, emailOf("signup-refused", browserName), passwordOf("signup-refused", browserName), null);
      const field = page.getByLabel("Username (optional)", { exact: true });
      await expect(page.getByText("3 to 30 letters, numbers, dots, dashes or underscores. You can sign in with it instead of your email address.")).toBeVisible();
      for (const typed of ["ab", "a..b", "12345", "-ada"]) {
        await field.fill(typed);
        await page.getByRole("button", { name: "Create account" }).click();
        await expect(page.locator("[data-evo-password-form] [data-evo-error]")).toHaveText(USERNAME_INVALID);
        await expect(field).toHaveAttribute("aria-invalid", "true");
      }
      await expect(page.getByRole("heading", { name: "Check your email" })).toHaveCount(0);
      expect(sent).toEqual([]);
    });
  });
}
