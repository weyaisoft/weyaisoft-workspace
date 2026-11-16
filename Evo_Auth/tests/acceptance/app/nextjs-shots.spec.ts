// TST-0235 and TST-0238, the screenshots of the Next.js examples' pages (examples/nextjs-server and, in the
// acceptance-nextjs-convex-* projects, examples/nextjs-convex), the TanStack examples' pages built with the existing
// components in the approved look, for the owner to look at. The Convex example swaps the users page for the organisation
// and settings pages. Not part of the automated suite: it runs only
// when EVO_NEXT_SHOTS names a folder. Desktop only, at 1440 by 900: in Chromium each page light and dark, in Firefox and
// WebKit light. The pages are shot on the example's pnpm dev (its custom server in development), so the development
// mailbox page and its header link are in the set; a person signs in with a password, as the example's own cards ask.
// Every address is made up, under example.test.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page } from "@playwright/test";

import { accountMenuOf, emailOf, hasSession, readMailbox } from "./email-fixtures.js";
import { clickWhenHydrated, settle } from "./fixtures.js";
import { expect, test } from "./nextjs-fixtures.js";
import { createOrganisation, expectActive } from "./organizations-fixtures.js";
import { choosePassword, passwordOf } from "./password-cases.js";
import { profileId } from "./second-factor-cases.js";

const FOLDER = process.env["EVO_NEXT_SHOTS"] ?? "";

test.skip(FOLDER === "", "screenshots are taken only when EVO_NEXT_SHOTS names a folder");
test.use({ nextSetup: "custom-dev", viewport: { width: 1440, height: 900 }, actionTimeout: 60_000, navigationTimeout: 90_000 });

/** Waits until every finite transition and animation on the page has finished, then two frames. */
async function still(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const finite = document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity);
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

// The file names start with the example's: nextjs-… for the standalone-server example, nextjs-convex-… for the Convex one.
let prefix = "nextjs";

/** Saves the page as `id`: light and dark in Chromium, light in the other engines. */
async function shot(page: Page, id: string): Promise<void> {
  const engine = page.context().browser()?.browserType().name() ?? "chromium";
  mkdirSync(FOLDER, { recursive: true });
  for (const scheme of engine === "chromium" ? (["light", "dark"] as const) : (["light"] as const)) {
    await page.emulateMedia({ colorScheme: scheme });
    await still(page);
    await page.screenshot({ path: join(FOLDER, `${prefix}-${id}-${scheme}${engine === "chromium" ? "" : `-${engine}`}.png`), fullPage: true });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/**
 * Waits until the mailbox lists a message to `address`, loading the page again until it does. The mailbox's empty state
 * has no Refresh, so a mailbox page that rendered before the email job stored the message never shows it, and
 * readMailbox, which presses Refresh, waits on it in vain.
 */
async function mailed(context: BrowserContext, address: string): Promise<void> {
  const page = await context.newPage();
  try {
    await expect
      .poll(
        async () => {
          await page.goto("/mailbox");
          await settle(page);
          return page.getByRole("region", { name: "Emails" }).locator("button.mailbox-row").filter({ hasText: address }).count();
        },
        { message: `the mailbox lists a message to ${address}`, timeout: 30_000 },
      )
      .toBeGreaterThan(0);
  } finally {
    await page.close();
  }
}

/** password-cases.ts's signUp, with the wait for the code's email before the mailbox is read. */
async function signUp(page: Page, context: BrowserContext, address: string, password: string): Promise<void> {
  await page.goto("/sign-up");
  await choosePassword(page);
  const field = page.getByLabel("Email address");
  await clickWhenHydrated(field);
  await field.fill(address);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible({ timeout: 30_000 });
  expect(await hasSession(page)).toBe(false);
  await mailed(context, address);
  const message = await readMailbox(context, address);
  expect(message.code).toMatch(/^\d{6}$/);
  await page.getByLabel("Code").fill(message.code as string);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(accountMenuOf(page, address)).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

/** Opens a page and waits for its heading and for it to settle. */
async function open(page: Page, path: string, heading: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

test("Next.js: screenshots of the example's pages", async ({ page, context, browserName, guards, next, nextExample }) => {
  test.setTimeout(300_000);
  for (const guard of guards) guard.allowed.push(/status of 40[13]\b/);
  const convex = nextExample === "convex";
  prefix = convex ? "nextjs-convex" : "nextjs";

  // Signed out.
  await open(page, "/", "Example app");
  await shot(page, "home-signed-out");
  await open(page, "/sign-in", "Sign in");
  await shot(page, "sign-in");
  await open(page, "/sign-up", "Create an account");
  await shot(page, "sign-up");

  // Signed in with a password.
  const address = emailOf("next-shots", browserName);
  await signUp(page, context, address, passwordOf("shots", browserName));
  await open(page, "/", "Example app");
  await shot(page, "home-signed-in");
  await open(page, "/protected", "Protected");
  await shot(page, "protected");
  if (!convex) {
    await open(page, "/users", "Users");
    await shot(page, "users");
  }
  await open(page, "/profile", "Profile");
  await shot(page, "profile");
  if (convex) {
    // The Convex example's organisation pages, with an organisation made from the switcher and active.
    const organisation = { name: "Acme Labs", slug: "acme-labs" };
    await createOrganisation(page, organisation);
    await expectActive(page, organisation.name);
    await open(page, "/organization", "Organisation");
    await shot(page, "organization");
    await open(page, "/settings", "Settings");
    await expect(page.getByLabel("Note for managers")).toBeVisible({ timeout: 30_000 });
    await shot(page, "settings");
  }
  await open(page, "/mailbox", "Mailbox");
  await shot(page, "mailbox");
  await clickWhenHydrated(page.getByRole("button", { name: /^Account menu for / }));
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  await shot(page, "account-menu");

  // The admin page, as an administrator: this user's id is listed as an operator would, and the auth side restarted
  // (evo-auth-server) or deployed again (Convex).
  const adminId = await profileId(page);
  expect(adminId).toMatch(/^[\x21-\x7e]{1,64}$/);
  await next.listAdmins([adminId]);
  await open(page, "/admin", "Admin");
  await expect(page.getByText("Not available")).toHaveCount(0);
  await shot(page, "admin");
});
