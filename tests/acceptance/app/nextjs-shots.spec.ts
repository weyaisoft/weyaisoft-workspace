// TST-0235, the screenshots of examples/nextjs-server's pages, the TanStack server example's pages built with the
// existing components in the approved look, for the owner to look at. Not part of the automated suite: it runs only
// when EVO_NEXT_SHOTS names a folder. Desktop only, at 1440 by 900: in Chromium each page light and dark, in Firefox and
// WebKit light. The pages are shot on the example's pnpm dev (its custom server in development), so the development
// mailbox page and its header link are in the set; a person signs in with a password, as the example's own cards ask.
// Every address is made up, under example.test.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";

import { emailOf } from "./email-fixtures.js";
import { clickWhenHydrated, settle } from "./fixtures.js";
import { expect, test } from "./nextjs-fixtures.js";
import { passwordOf, signUp } from "./password-cases.js";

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

/** Saves the page as `id`: light and dark in Chromium, light in the other engines. */
async function shot(page: Page, id: string): Promise<void> {
  const engine = page.context().browser()?.browserType().name() ?? "chromium";
  mkdirSync(FOLDER, { recursive: true });
  for (const scheme of engine === "chromium" ? (["light", "dark"] as const) : (["light"] as const)) {
    await page.emulateMedia({ colorScheme: scheme });
    await still(page);
    await page.screenshot({ path: join(FOLDER, `nextjs-${id}-${scheme}${engine === "chromium" ? "" : `-${engine}`}.png`), fullPage: true });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** Opens a page and waits for its heading and for it to settle. */
async function open(page: Page, path: string, heading: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await settle(page);
}

test("Next.js: screenshots of the example's pages", async ({ page, context, browserName, guards }) => {
  test.setTimeout(300_000);
  for (const guard of guards) guard.allowed.push(/status of 40[13]\b/);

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
  await open(page, "/users", "Users");
  await shot(page, "users");
  await open(page, "/profile", "Profile");
  await shot(page, "profile");
  await open(page, "/mailbox", "Mailbox");
  await shot(page, "mailbox");
  await clickWhenHydrated(page.getByRole("button", { name: /^Account menu for / }));
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  await shot(page, "account-menu");
});
