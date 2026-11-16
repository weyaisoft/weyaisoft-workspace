// TST-0196's cases (REQ-0180 to REQ-0185, REQ-0189, REQ-0190), written once and run on both example stacks
// (second-factor.spec.ts on Convex, server-second-factor.spec.ts on evo-auth-server). A person sets up an authenticator
// from the profile by reading the key off the screen and computing the code with totp.ts, signs out and back in with the
// password and a computed code, with a backup code once (and is refused the second time), and with a passkey as the
// second step; makes new codes and is refused an old one; replaces the authenticator and signs in with the new one;
// turns it off. Under required, a new person is taken through set-up before any session, and an admin's removal (the
// admin page on Convex, the server's own command on the server example, which has no admin page) signs them out and
// asks for set-up again at their next sign-in. Every address is made up, under example.test.

import type { BrowserContext, BrowserContextOptions, Locator, Page, TestType } from "@playwright/test";
import { expect } from "@playwright/test";
import { clickWhenHydrated, settle } from "./fixtures.js";
import { accountMenuOf, emailOf, hasSession, nameOf, readMailbox } from "./email-fixtures.js";
import { choosePassword, passwordOf, signOut, signUp, toPasswordStep } from "./password-cases.js";
import { Authenticator } from "./totp.js";

interface Fixtures {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  readonly browserName: string;
  readonly guards: { readonly allowed: RegExp[] }[];
  /** The stack's part of these cases, a fixture each spec gives. */
  readonly twoStep: SecondFactorStack;
}

/** What a stack does for these cases beyond the browser: the test-only required switch, and an admin's removal. */
export interface SecondFactorStack {
  /** Sets secondFactor.required in the stack's copy (false puts the example's setting back). */
  requireSecondFactor(required: boolean): Promise<void>;
  /** Removes the user's second factor as an admin would on this stack. */
  removeAsAdmin(user: { readonly page: Page; readonly address: string }): Promise<void>;
}

// The fixtures each stack's test object gives; the cases use only these and the stack the spec hands over.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTest = TestType<any, any>;

/**
 * A wrong code, a used backup code and a confirmation the server asks for answer 400, 401 or 403 on purpose, which each
 * engine also prints as a failed load: those lines are expected, in every context the case has opened so far.
 */
export function refusalsExpected(guards: Fixtures["guards"]): void {
  for (const guard of guards) guard.allowed.push(/status of 40[0134]\b/);
}

/** The profile's Two-step sign-in section. */
export const twoStepSection = (page: Page): Locator => page.locator(".evo-section").filter({ has: page.getByRole("heading", { name: "Two-step sign-in", exact: true }) });

/** "Can't scan?", then the key as the screen shows it, in groups of four; the authenticator for it. */
export async function readKey(scope: Locator): Promise<Authenticator> {
  await scope.getByRole("button", { name: "Can't scan?" }).click();
  const key = (await scope.locator("[data-evo-secret] code").textContent()) ?? "";
  expect(key).toMatch(/^[A-Z2-7]{16,128}$/);
  return new Authenticator(key);
}

/** The ten backup codes the screen shows once. */
export async function readCodes(scope: Locator): Promise<string[]> {
  const items = scope.locator("[data-evo-codes] li");
  await expect(items).toHaveCount(10, { timeout: 30_000 });
  return items.allTextContents();
}

/** In the open confirm-identity dialog: one choice, then what it asks for, then Confirm; waits for the dialog to close. */
export async function confirmIn(page: Page, choice: "password" | "authenticator", answer: string): Promise<void> {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  if (choice === "password") {
    await dialog.getByRole("button", { name: "Use your password" }).click();
    await dialog.getByLabel("Password", { exact: true }).fill(answer);
  } else {
    await dialog.getByRole("button", { name: "Use your authenticator app" }).click();
    await dialog.getByLabel("Code", { exact: true }).fill(answer);
  }
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

/** On the profile of a person with no authenticator: Set up, the dialog by password, the key, a code; the codes. */
export async function setUpFromProfile(page: Page, password: string): Promise<{ authenticator: Authenticator; codes: string[] }> {
  await page.goto("/profile");
  const section = twoStepSection(page);
  await expect(section).toContainText("Two-step sign-in is off", { timeout: 30_000 });
  await settle(page);
  await clickWhenHydrated(section.getByRole("button", { name: "Set up", exact: true }));
  await confirmIn(page, "password", password);
  const editor = section.locator("[data-evo-two-step-editor]");
  await expect(editor.locator("[data-evo-qr] img")).toBeVisible({ timeout: 30_000 });
  const authenticator = await readKey(editor);
  await editor.getByLabel("Enter the 6-digit code it shows").fill(await authenticator.next());
  await editor.getByRole("button", { name: "Turn on", exact: true }).click();
  const codes = await readCodes(section);
  await section.getByRole("button", { name: "Done", exact: true }).click();
  await expect(section).toContainText("10 backup codes left", { timeout: 30_000 });
  return { authenticator, codes };
}

/** The password step answered with the second step: whom it is for, and no session yet. */
export async function toSecondStep(page: Page, address: string, password: string): Promise<void> {
  await toPasswordStep(page, address);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Two-step sign-in", exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await hasSession(page)).toBe(false);
}

/** On the second step: a code from the authenticator, Sign in, and the signed-in header. */
export async function finishWithCode(page: Page, address: string, code: string): Promise<void> {
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** On the second step: "Use a backup code", the code as typed, Sign in. */
export async function tryBackupCode(page: Page, code: string): Promise<void> {
  await page.getByRole("button", { name: "Use a backup code" }).click();
  await page.getByLabel("Backup code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Signs up under required: the address, the password and the emailed code, then set-up before any session. */
export async function signUpThroughSetUp(page: Page, context: BrowserContext, address: string, password: string): Promise<{ authenticator: Authenticator; codes: string[] }> {
  await page.goto("/sign-up");
  await choosePassword(page);
  const field = page.getByLabel("Email address");
  await clickWhenHydrated(field);
  await field.fill(address);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  const message = await readMailbox(context, address);
  await page.getByLabel("Code").fill(message.code as string);
  await page.getByRole("button", { name: "Create account" }).click();
  return setUpAtSignIn(page, address);
}

/** The set-up screen during sign-in: no session yet, the key, a code, the codes shown, Continue, signed in. */
export async function setUpAtSignIn(page: Page, address: string): Promise<{ authenticator: Authenticator; codes: string[] }> {
  await expect(page.getByRole("heading", { name: "Set up two-step sign-in" })).toBeVisible({ timeout: 30_000 });
  expect(await hasSession(page)).toBe(false);
  const card = page.locator("[data-evo-setup-form]");
  await expect(card.locator("[data-evo-qr] img")).toBeVisible({ timeout: 30_000 });
  await expect(card.locator("figcaption")).toContainText(address);
  const authenticator = await readKey(card);
  await card.getByLabel("Enter the 6-digit code it shows").fill(await authenticator.next());
  await card.getByRole("button", { name: "Turn on two-step sign-in" }).click();
  const codes = await readCodes(page.locator("body"));
  expect(await hasSession(page)).toBe(true);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
  await settle(page);
  return { authenticator, codes };
}

export function secondFactorCases(test: AnyTest, label: string): void {
  test.describe(`${label}: two-step sign-in`, () => {
    test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

    test(`${label}: set up from the profile, then sign in with a computed code, a backup code once, and a passkey`, async ({ page, context, browserName, guards }: Fixtures) => {
      test.setTimeout(360_000);
      // Playwright's virtual authenticator, so every engine can make and use the passkey.
      await context.credentials.install();
      refusalsExpected(guards);
      const address = emailOf("twostep", browserName);
      const password = passwordOf("twostep", browserName);
      await signUp(page, context, address, password);
      const { authenticator, codes } = await setUpFromProfile(page, password);

      // The password, then a computed code; nothing is signed in between.
      await signOut(page, nameOf(address));
      await toSecondStep(page, address, password);
      await finishWithCode(page, address, await authenticator.next());

      // A backup code signs in once; the same code is refused the second time.
      await signOut(page, nameOf(address));
      await toSecondStep(page, address, password);
      await tryBackupCode(page, codes[0] as string);
      await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
      await settle(page);
      await signOut(page, nameOf(address));
      await toSecondStep(page, address, password);
      await tryBackupCode(page, codes[0] as string);
      await expect(page.getByRole("alert")).toContainText("That backup code isn't right, or it has been used.");
      expect(await hasSession(page)).toBe(false);
      // Back to the authenticator's field, whose code still signs in.
      await page.getByRole("button", { name: "Use your authenticator" }).click();
      await finishWithCode(page, address, await authenticator.next());

      // A passkey, added after confirming with the authenticator, is offered as the second step and signs in.
      await page.goto("/profile");
      await settle(page);
      await clickWhenHydrated(page.getByRole("button", { name: "Add a passkey" }));
      await confirmIn(page, "authenticator", await authenticator.next());
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: "Passkey added. You can sign in with it now." })).toBeVisible({ timeout: 30_000 });
      await signOut(page, nameOf(address));
      await toSecondStep(page, address, password);
      await page.getByRole("button", { name: "Use a passkey" }).click();
      await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
      expect(await hasSession(page)).toBe(true);
    });

    test(`${label}: new codes stop the old ones, a replaced authenticator signs in, and turned off the password alone does`, async ({ page, context, browserName, guards }: Fixtures) => {
      test.setTimeout(360_000);
      refusalsExpected(guards);
      const address = emailOf("newcodes", browserName);
      const password = passwordOf("newcodes", browserName);
      await signUp(page, context, address, password);
      const first = await setUpFromProfile(page, password);
      const section = twoStepSection(page);

      // New backup codes, after confirming with the authenticator: shown once, the old ones stop.
      await section.getByRole("button", { name: "New backup codes" }).click();
      await confirmIn(page, "authenticator", await first.authenticator.next());
      await expect(section).toContainText("Your old backup codes no longer work.");
      const fresh = await readCodes(section);
      expect(fresh).not.toContain(first.codes[1]);
      await section.getByRole("button", { name: "Done", exact: true }).click();

      // Replacing the authenticator: a new key, its code, and the replaced line.
      await section.getByRole("button", { name: "Replace authenticator" }).click();
      await confirmIn(page, "authenticator", await first.authenticator.next());
      const editor = section.locator("[data-evo-two-step-editor]");
      await expect(editor).toContainText("Your current authenticator keeps working until you confirm the new one.");
      const second = await readKey(editor);
      await editor.getByLabel("Enter the 6-digit code it shows").fill(await second.next());
      await editor.getByRole("button", { name: "Replace authenticator" }).click();
      await expect(section).toContainText("Authenticator replaced.", { timeout: 30_000 });

      // An old backup code is refused; the new authenticator's code signs in.
      await signOut(page, nameOf(address));
      await toSecondStep(page, address, password);
      await tryBackupCode(page, first.codes[1] as string);
      await expect(page.getByRole("alert")).toContainText("That backup code isn't right, or it has been used.");
      await page.getByRole("button", { name: "Use your authenticator" }).click();
      await finishWithCode(page, address, await second.next());

      // Turning off: its dialog, then the confirmation inside it, then the line; the password alone signs in after.
      await page.goto("/profile");
      await settle(page);
      await clickWhenHydrated(twoStepSection(page).getByRole("button", { name: "Turn off", exact: true }));
      const off = page.getByRole("alertdialog");
      await expect(off).toContainText("Your other devices will be signed out.");
      await off.getByRole("button", { name: "Turn off", exact: true }).click();
      await off.getByRole("button", { name: "Use your authenticator app" }).click();
      await off.getByLabel("Code", { exact: true }).fill(await second.next());
      await off.getByRole("button", { name: "Confirm", exact: true }).click();
      await expect(twoStepSection(page)).toContainText("Two-step sign-in turned off.", { timeout: 30_000 });
      await signOut(page, nameOf(address));
      await toPasswordStep(page, address);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
    });

    test(`${label}: under required a new person sets up before any session, and an admin's removal signs them out and asks again`, async ({ page, context, browserName, guards, twoStep }: Fixtures) => {
      test.setTimeout(480_000);
      refusalsExpected(guards);
      // Changing the config reloads open pages: park this one first.
      await page.goto("about:blank");
      await twoStep.requireSecondFactor(true);
      try {
        const address = emailOf("required", browserName);
        const password = passwordOf("required", browserName);
        await signUpThroughSetUp(page, context, address, password);
        expect(await hasSession(page)).toBe(true);
        const origin = new URL(page.url()).origin;

        await twoStep.removeAsAdmin({ page, address });

        // Their session ended with the removal: the refresh is refused at once, asked here through the context's own
        // request client (its cookies, and the refusal's cleared cookies, are the browser's). A page still holding an
        // unexpired access token would learn it only at its next refresh, so the page is opened after this. The page's
        // own refresh then answers 401 with a body that does not finish on the Convex stack, so the network never goes
        // quiet there: the signed-out header is what is waited for, and the next sign-in asks for set-up again.
        expect((await context.request.post(`${origin}/auth/token`, { headers: { Origin: origin } })).status()).toBe(401);
        await page.goto("/");
        const signInLink = page.getByRole("banner").getByRole("link", { name: "Sign in", exact: true });
        await expect(signInLink).toBeVisible({ timeout: 30_000 });
        // WebKit reports a page error when a navigation cuts the page's module loads short: leave once it is hydrated.
        await expect.poll(() => signInLink.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps$")))).toBe(true);
        await toPasswordStep(page, address);
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await setUpAtSignIn(page, address);
      } finally {
        await page.goto("about:blank");
        await twoStep.requireSecondFactor(false);
      }
    });
  });
}

/** The signed-in person's user id, as UserProfile shows it under the name. */
export async function profileId(page: Page): Promise<string> {
  await page.goto("/profile");
  const line = page.locator(".evo-profile-id");
  await expect(line).toBeVisible({ timeout: 30_000 });
  await settle(page);
  return (await line.locator("span").nth(1).textContent()) ?? "";
}
