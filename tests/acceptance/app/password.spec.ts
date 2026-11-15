// TST-0168 on the Convex example (REQ-0170, REQ-0171): signing up, signing in with a password, the reset and the
// profile's changes in three browsers, with the cases in password-cases.ts. Here also the admin page, which only this
// example has: the signed-up person, listed as an admin in the stack's copy, opens their own page and reads that their
// email account has a password set, and no hash.

import { clickWhenHydrated, expect, settle, test } from "./fixtures.js";
import { emailOf, nameOf } from "./email-fixtures.js";
import { passwordCases, passwordOf, signedUpId } from "./password-cases.js";

passwordCases(test, "convex");

test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

test("convex: the admin page shows that the email account has a password set, and no hash", async ({ page, context, stack, browserName }) => {
  test.setTimeout(300_000);
  const address = emailOf("admin", browserName);
  const id = await signedUpId(page, context, address, passwordOf("admin", browserName));
  expect(id).toMatch(/^[\x21-\x7e]{1,64}$/);
  // Listing the admins rewrites the copy's config and the development server reloads open pages: park this one first.
  await page.goto("about:blank");
  await stack.listAdmins([id]);
  try {
    await page.goto("/admin");
    await settle(page);
    await expect(page.getByRole("heading", { name: "Admin", exact: true })).toBeVisible({ timeout: 60_000 });
    const row = page.getByRole("row", { name: `Open ${nameOf(address)}` });
    await expect(row).toContainText(address);
    await clickWhenHydrated(row);
    const account = page.locator("[data-evo-accounts] li").filter({ hasText: "Email" });
    await expect(account).toContainText(address);
    await expect(account.locator("[data-evo-password-state]")).toHaveText("Password set");
    await expect(page.locator(".evo-admin")).not.toContainText(/hash|pbkdf2|\$[0-9a-z]+\$/i);
  } finally {
    await page.goto("about:blank");
    await stack.listAdmins([]);
  }
});
