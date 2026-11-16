// What the email sign-in cases (TST-0160) share on both example stacks: asking for a message on the sign-in page,
// reading it from the example's development mailbox page as a person would, typing the code, and opening the link.
// Nothing here needs a mail account: each example's sender keeps its messages for its /mailbox page. Every address is
// made up, under example.test.

import { type BrowserContext, type Locator, type Page, expect } from "@playwright/test";
import { clickWhenHydrated, settle } from "./fixtures.js";

/** A fresh address for one case, so no case meets another's challenge, limit or account. */
export function emailOf(name: string, engine: string): string {
  return `${name}.${engine}@example.test`;
}

/** The display name a new email user gets: the address's local part. */
export const nameOf = (address: string): string => address.slice(0, address.indexOf("@"));

/** The signed-in header of the user with this address. */
export function accountMenuOf(page: Page, address: string): Locator {
  return page.getByRole("button", { name: `Account menu for ${nameOf(address)}` });
}

/**
 * The sign-in card's field: "Email address", or "Email or username" while usernames are on (review 18 section 7). Both
 * examples have them on; the label is matched whole, so the sign-up card's own "Email address" field is the only other
 * match, and the two cards are never on one page.
 */
export function signInField(page: Page): Locator {
  return page.getByLabel(/^(Email address|Email or username)$/);
}

/**
 * The one refusal for a username, an address or a password (review 18 section 7). Both examples have usernames on, so
 * the password step refuses an address with it too, and the cases assert it exactly (review 18 section 14 point D6).
 */
export const USERNAME_REFUSED = "That username, email address or password isn't right.";

/**
 * Opens the sign-in page, types the address, presses Continue and waits for the step after it. Both examples sign in
 * with passwords too, so Continue opens the password step and sends nothing; "Email me a code" there asks for the
 * message, whose email holds the link as well.
 */
export async function askForEmail(page: Page, address: string): Promise<void> {
  await page.goto("/sign-in");
  const field = signInField(page);
  await clickWhenHydrated(field);
  await field.fill(address);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Enter your password" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
}

/** What a message on the mailbox page held, read from its plain-text part. */
export interface ReadMessage {
  readonly subject: string;
  readonly code: string | null;
  readonly url: string | null;
}

/** The mailbox page's rows for one address. */
function rowsTo(page: Page, address: string): Locator {
  return page.getByRole("region", { name: "Emails" }).locator("button.mailbox-row").filter({ hasText: address });
}

/**
 * Opens the mailbox page in a page of its own in `context`, waits until it lists `count` messages to the address (the
 * email job sends a moment after the route has answered; the Convex page updates by itself, the server's page is
 * refreshed), opens the newest and reads its plain-text part. The page is closed again.
 */
export async function readMailbox(context: BrowserContext, address: string, count = 1): Promise<ReadMessage> {
  const page = await context.newPage();
  try {
    await page.goto("/mailbox");
    await expect(page.getByRole("heading", { name: "Mailbox" })).toBeVisible();
    await settle(page);
    await expect
      .poll(
        async () => {
          if ((await rowsTo(page, address).count()) >= count) return true;
          const refresh = page.getByRole("button", { name: "Refresh" });
          if ((await refresh.count()) > 0) {
            await refresh.click();
            await settle(page);
          }
          return (await rowsTo(page, address).count()) >= count;
        },
        { message: `the mailbox lists ${count} message(s) to ${address}`, timeout: 30_000 },
      )
      .toBe(true);
    await clickWhenHydrated(rowsTo(page, address).first());
    const subject = (await page.locator(".mailbox-read-top > h2").textContent()) ?? "";
    await page.getByRole("tab", { name: "Plain text" }).click();
    const text = (await page.getByLabel("The plain-text part").textContent()) ?? "";
    return { subject, code: /^(\d{6})$/m.exec(text)?.[1] ?? null, url: /^(https?:\/\/\S*(?:evo_email_link|evo_passkey_sign_up)=\S+)$/m.exec(text)?.[1] ?? null };
  } finally {
    await page.close();
  }
}

/** Types the code into the code step and presses Sign in. */
export async function typeCode(page: Page, code: string): Promise<void> {
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** POSTs a code to the verify route from the page, as the code step would, and gives the answer's status. */
export function postCode(page: Page, code: string): Promise<number> {
  return page.evaluate(async (value) => {
    const response = await fetch("/auth/email/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: value }), credentials: "same-origin" });
    return response.status;
  }, code);
}

/** POSTs a link's token to the link's verify route from the page, as its button would, and gives the answer's status. */
export function postLink(page: Page, token: string): Promise<number> {
  return page.evaluate(async (value) => {
    const response = await fetch("/auth/email/verify-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: value }), credentials: "same-origin" });
    return response.status;
  }, token);
}

/**
 * Whether this context holds a session: the refresh route answers 200 only with one. The body is read to its end:
 * Chromium keeps a fetch whose body is never read in flight, so a later settle() on the same page (U1, which shows with
 * no page load after it) would never see the network go idle.
 */
export function hasSession(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const response = await fetch("/auth/token", { method: "POST", credentials: "same-origin" });
    await response.arrayBuffer();
    return response.status === 200;
  });
}

/** A code of six digits that is not this one. */
export function otherCode(code: string): string {
  return code.split("").map((digit) => String((Number(digit) + 1) % 10)).join("");
}

/** Opens the link in a new page of `context`, checks the token is gone from the address bar, and returns the page. */
export async function openLink(context: BrowserContext, url: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(url);
  const button = page.getByRole("button", { name: "Finish signing in" });
  await expect(button).toBeVisible({ timeout: 30_000 });
  expect(page.url()).not.toContain("evo_email_link");
  return page;
}
