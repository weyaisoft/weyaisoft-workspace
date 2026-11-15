// TST-0160's cases, written once and run on both example stacks (email-signin.spec.ts on Convex, server-email-signin.spec.ts
// on evo-auth-server): sign in with the code read from the mailbox page; sign in with the link after the button press;
// a link opened in another browser shows the open-it-where-you-asked message and signs nobody in; a used code and a used
// link are refused; five wrong codes void the challenge. Expiry is not run here: neither stack's clock can be moved from a
// browser case, and TST-0158 covers the refusal of an expired challenge on every adapter.

import type { BrowserContext, BrowserContextOptions, Page, TestType } from "@playwright/test";
import { expect } from "@playwright/test";
import { settle } from "./fixtures.js";
import { accountMenuOf, askForEmail, emailOf, hasSession, openLink, otherCode, postCode, readMailbox, typeCode } from "./email-fixtures.js";

interface Fixtures {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  readonly browserName: string;
  readonly guards: { readonly allowed: RegExp[] }[];
}

/**
 * The refused code or link a case sends on purpose answers 400, which each engine also prints as a failed load: those
 * lines are expected, in every context the case has opened so far.
 */
function refusalsExpected(guards: Fixtures["guards"]): void {
  for (const guard of guards) guard.allowed.push(/status of 400\b/);
}

// The fixtures each stack's test object gives; the cases use only these.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTest = TestType<any, any>;

export function emailSignInCases(test: AnyTest, label: string): void {
  test.describe(`${label}: signing in by email`, () => {
    test(`${label}: a code read from the mailbox page signs the person in, and the used code is refused`, async ({ page, context, browserName, guards }: Fixtures) => {
      const address = emailOf("code", browserName);
      await askForEmail(page, address);
      expect(await hasSession(page)).toBe(false);
      const message = await readMailbox(context, address);
      expect(message.code).toMatch(/^\d{6}$/);
      await typeCode(page, message.code as string);
      await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
      await settle(page);
      expect(await hasSession(page)).toBe(true);
      // The code has been used: sent again it is refused.
      refusalsExpected(guards);
      expect(await postCode(page, message.code as string)).toBe(400);
    });

    test(`${label}: the link signs the person in only when its button is pressed, and the used link no longer works`, async ({ page, context, browserName, guards }: Fixtures) => {
      const address = emailOf("link", browserName);
      await askForEmail(page, address);
      const message = await readMailbox(context, address);
      expect(message.url).not.toBeNull();
      const landing = await openLink(context, message.url as string);
      // Opening the link has signed nobody in.
      expect(await hasSession(landing)).toBe(false);
      await landing.getByRole("button", { name: "Finish signing in" }).click();
      await expect(accountMenuOf(landing, address)).toBeVisible({ timeout: 30_000 });
      await settle(landing);
      expect(await hasSession(landing)).toBe(true);
      await landing.close();

      // The same link again: used, so it no longer works.
      refusalsExpected(guards);
      const again = await openLink(context, message.url as string);
      await again.getByRole("button", { name: "Finish signing in" }).click();
      await expect(again.getByRole("heading", { name: "This link no longer works" })).toBeVisible();
      await again.close();
    });

    test(`${label}: a link opened in another browser says to open it where the address was entered and signs nobody in`, async ({ page, context, newContext, browserName, guards }: Fixtures) => {
      const address = emailOf("other", browserName);
      await askForEmail(page, address);
      const message = await readMailbox(context, address);
      const elsewhere = await newContext();
      refusalsExpected(guards);
      const landing = await openLink(elsewhere, message.url as string);
      await landing.getByRole("button", { name: "Finish signing in" }).click();
      await expect(landing.getByRole("heading", { name: "Open the link where you asked" })).toBeVisible();
      expect(await hasSession(landing)).toBe(false);
      await expect(accountMenuOf(landing, address)).toHaveCount(0);
      // The browser that asked can still use its code.
      await typeCode(page, message.code as string);
      await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
    });

    test(`${label}: five wrong codes void the challenge, so the right code is refused after them`, async ({ page, context, browserName, guards }: Fixtures) => {
      const address = emailOf("void", browserName);
      refusalsExpected(guards);
      await askForEmail(page, address);
      const message = await readMailbox(context, address);
      const wrong = otherCode(message.code as string);
      for (let attempt = 1; attempt <= 5; attempt++) {
        await typeCode(page, wrong);
        await expect(page.getByRole("alert")).toHaveText(attempt < 5 ? "That code isn't right. Check it and try again." : "Too many wrong codes, so this code no longer works. Send a new one.");
      }
      expect(await postCode(page, message.code as string)).toBe(400);
      expect(await hasSession(page)).toBe(false);
    });
  });
}
