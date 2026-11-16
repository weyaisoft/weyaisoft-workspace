// TST-0203's cases (REQ-0193, REQ-0194, REQ-0197, ARC-0133), written once and run on both example stacks
// (passkey-sign-up.spec.ts on Convex, server-passkey-sign-up.spec.ts on evo-auth-server), with Playwright's virtual
// authenticator in each browser context as the passkey cases use it, and the code and link read from the example's
// development mailbox page. A person signs up with an address and a passkey and is signed in, signs out and back in with
// the passkey, and adds a second passkey from another browser, which joins the same account under the same user handle;
// an address that already has an account is sent the notice while the card answers as for a new one; a cancelled prompt
// returns to S3 and a second press succeeds; the emailed link shows the other-browser message in a second browser and,
// in the browser that asked, opens S3 and finishes the sign-up. Every address is made up, under example.test.

import type { BrowserContext, BrowserContextOptions, Page, TestType } from "@playwright/test";
import { expect } from "@playwright/test";
import { clickWhenHydrated, settle } from "./fixtures.js";
import { accountMenuOf, emailOf, hasSession, nameOf, readMailbox } from "./email-fixtures.js";
import { passwordOf, signOut, signUp } from "./password-cases.js";

interface Fixtures {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  readonly browserName: string;
  readonly guards: { readonly allowed: RegExp[] }[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTest = TestType<any, any>;

const ADDED = "Passkey added. You can sign in with it now.";

/**
 * A wrong code and a link in the other browser answer 400 on purpose, a token refresh while signed out 401, an add that
 * needs a confirmation 403, and the sign-in card's cancel of a pending second step 404 when there is none: each engine
 * prints these as failed loads.
 */
function refusalsExpected(guards: Fixtures["guards"]): void {
  for (const guard of guards) guard.allowed.push(/status of 40[0134]\b/);
}

/** S1 on /sign-up: the address and "Continue with a passkey"; waits for S2. */
export async function startPasskeySignUp(page: Page, address: string): Promise<void> {
  await page.goto("/sign-up");
  const field = page.getByLabel("Email address");
  await clickWhenHydrated(field);
  await expect(page.getByText("A passkey lets you sign in with your fingerprint, face or screen lock.")).toBeVisible();
  await field.fill(address);
  await page.getByRole("button", { name: "Continue with a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(`We sent a code to ${address}. Enter it to continue creating your account.`)).toBeVisible();
}

/** S2: the code and Continue; waits for S3 with its default name. */
export async function proveWithCode(page: Page, code: string): Promise<void> {
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Create your passkey" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Name your new passkey")).toHaveValue(/^Passkey( on .+)?$/);
}

/** S3: "Create passkey", the virtual authenticator's answer, and the signed-in header. */
export async function createPasskey(page: Page, address: string): Promise<void> {
  await page.getByRole("button", { name: "Create passkey" }).click();
  await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
  await settle(page);
  expect(await hasSession(page)).toBe(true);
}

/** The one credential the context's authenticator holds for localhost, with its user handle as text. */
async function heldCredential(context: BrowserContext): Promise<{ readonly id: string; readonly handle: string }> {
  const held = await context.credentials.get({ rpId: "localhost" });
  expect(held).toHaveLength(1);
  const credential = held[0] as (typeof held)[number];
  return { id: credential.id, handle: Buffer.from(credential.userHandle ?? "", "base64").toString("utf8") };
}

/** Signs in on /sign-in with "Sign in with a passkey" and waits for the header. */
async function signInWithPasskey(page: Page, address: string): Promise<void> {
  await page.goto("/sign-in");
  await clickWhenHydrated(page.getByRole("button", { name: "Sign in with a passkey" }));
  await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** Signs in with an emailed code: the address, Continue, "Email me a code", the code read from the mailbox. */
async function signInWithEmailCode(page: Page, context: BrowserContext, address: string, messages: number): Promise<void> {
  await page.goto("/sign-in");
  const field = page.getByLabel("Email address");
  await clickWhenHydrated(field);
  await field.fill(address);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Enter your password" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  const message = await readMailbox(context, address, messages);
  await page.getByLabel("Code").fill(message.code as string);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

export function passkeySignUpCases(test: AnyTest, label: string): void {
  test.describe(`${label}: passkey sign-up`, () => {
    test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

    test(`${label}: signs up with an address and a passkey, signs back in with it, and a passkey from another browser joins the same account`, async ({
      page,
      context,
      newContext,
      browserName,
      guards,
    }: Fixtures) => {
      test.setTimeout(360_000);
      refusalsExpected(guards);
      await context.credentials.install();
      const address = emailOf("passkey-signup", browserName);
      await startPasskeySignUp(page, address);
      expect(await hasSession(page)).toBe(false);
      const message = await readMailbox(context, address);
      expect(message.subject).toContain("sign-up code");
      expect(message.url).toContain("evo_passkey_sign_up=");
      await proveWithCode(page, message.code as string);
      await createPasskey(page, address);

      // The passkey carries the account's user handle: 22 base64url characters, not the user's id.
      const first = await heldCredential(context);
      expect(first.handle).toMatch(/^[A-Za-z0-9_-]{22}$/);

      await signOut(page, nameOf(address));
      await signInWithPasskey(page, address);

      // Another browser: signed in by an emailed code, it adds its own passkey after confirming by email.
      const other = await newContext();
      refusalsExpected(guards);
      await other.credentials.install();
      const otherPage = await other.newPage();
      await signInWithEmailCode(otherPage, other, address, 2);
      await otherPage.goto("/profile");
      await settle(otherPage);
      await clickWhenHydrated(otherPage.getByRole("button", { name: "Add a passkey" }));
      const dialog = otherPage.getByRole("dialog");
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      await dialog.getByRole("button", { name: "Email me a code" }).click();
      const confirm = await readMailbox(other, address, 3);
      await dialog.getByLabel("Code", { exact: true }).fill(confirm.code as string);
      await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
      await expect(dialog).toBeHidden({ timeout: 30_000 });
      await otherPage.getByLabel("Name your new passkey").fill("Second laptop");
      await otherPage.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(otherPage.getByRole("status").filter({ hasText: ADDED })).toBeVisible({ timeout: 30_000 });
      await expect(otherPage.locator(".evo-passkey-row")).toHaveCount(2);
      const second = await heldCredential(other);
      expect(second.id).not.toBe(first.id);
      expect(second.handle).toBe(first.handle);
    });

    test(`${label}: an address that already has an account is sent the notice, and the card answers as for a new address`, async ({
      page,
      context,
      newContext,
      browserName,
      guards,
    }: Fixtures) => {
      test.setTimeout(300_000);
      refusalsExpected(guards);
      const address = emailOf("passkey-known", browserName);
      await signUp(page, context, address, passwordOf("passkey-known", browserName));

      const other = await newContext();
      refusalsExpected(guards);
      await other.credentials.install();
      const otherPage = await other.newPage();
      await startPasskeySignUp(otherPage, address);
      const notice = await readMailbox(other, address, 2);
      expect(notice.subject).toContain("account already exists");
      expect(notice.code).toBeNull();
      await otherPage.getByLabel("Code").fill("000000");
      await otherPage.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(otherPage.getByText("That code isn't right. Check it and try again.")).toBeVisible({ timeout: 30_000 });
      expect(await hasSession(otherPage)).toBe(false);
    });

    test(`${label}: a cancelled prompt returns to S3, and a second press creates the passkey`, async ({ page, context, browserName, guards }: Fixtures) => {
      test.setTimeout(300_000);
      refusalsExpected(guards);
      await context.credentials.install();
      const address = emailOf("passkey-cancel", browserName);
      await startPasskeySignUp(page, address);
      await proveWithCode(page, (await readMailbox(context, address)).code as string);
      // The person closes the browser's prompt once: create() rejects with NotAllowedError, as a browser does then.
      await page.evaluate(() => {
        const credentials = navigator.credentials;
        const create = credentials.create.bind(credentials);
        credentials.create = async () => {
          credentials.create = create;
          throw new DOMException("The operation either timed out or was not allowed.", "NotAllowedError");
        };
      });
      await page.getByRole("button", { name: "Create passkey" }).click();
      await expect(page.getByRole("button", { name: "Create passkey" })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("heading", { name: "Create your passkey" })).toBeVisible();
      await expect(page.locator("[data-evo-refusal]")).toHaveCount(0);
      expect(await context.credentials.get({ rpId: "localhost" })).toHaveLength(0);
      await createPasskey(page, address);
    });

    test(`${label}: the emailed link shows the other-browser message elsewhere, and in the browser that asked opens S3 and finishes`, async ({
      page,
      context,
      newContext,
      browserName,
      guards,
    }: Fixtures) => {
      test.setTimeout(300_000);
      refusalsExpected(guards);
      await context.credentials.install();
      const address = emailOf("passkey-link", browserName);
      await startPasskeySignUp(page, address);
      const url = (await readMailbox(context, address)).url as string;
      expect(url).toContain("evo_passkey_sign_up=");

      const other = await newContext();
      refusalsExpected(guards);
      const elsewhere = await other.newPage();
      await elsewhere.goto(url);
      await expect(elsewhere.getByRole("heading", { name: "Finish creating your account" })).toBeVisible({ timeout: 30_000 });
      expect(elsewhere.url()).not.toContain("evo_passkey_sign_up");
      await expect(elsewhere.getByText("Continue to confirm your address and create your passkey.")).toBeVisible();
      await clickWhenHydrated(elsewhere.getByRole("button", { name: "Continue", exact: true }));
      await expect(elsewhere.getByRole("heading", { name: "Open the link where you asked" })).toBeVisible({ timeout: 30_000 });

      const here = await context.newPage();
      await here.goto(url);
      await expect(here.getByRole("heading", { name: "Finish creating your account" })).toBeVisible({ timeout: 30_000 });
      await expect(here.getByText(`Continue to confirm ${address} and create your passkey.`)).toBeVisible();
      await clickWhenHydrated(here.getByRole("button", { name: "Continue", exact: true }));
      await expect(here.getByRole("heading", { name: "Create your passkey" })).toBeVisible({ timeout: 30_000 });
      await createPasskey(here, address);
    });
  });
}
