// TST-0196 on the Convex example (REQ-0180 to REQ-0185, REQ-0189, REQ-0190): two-step sign-in in three browsers, with
// the cases in second-factor-cases.ts. Here an admin removes the user's factor on the admin page, which only this
// example has: a second person signs up (through set-up, under required), is listed as an admin in the stack's copy,
// opens the user's page and removes it, confirming with their own authenticator's code.

import { clickWhenHydrated, expect, settle, test as base } from "./fixtures.js";
import { emailOf, nameOf } from "./email-fixtures.js";
import { passwordOf } from "./password-cases.js";
import { type SecondFactorStack, profileId, secondFactorCases, signUpThroughSetUp } from "./second-factor-cases.js";

const test = base.extend<{ twoStep: SecondFactorStack }>({
  twoStep: async ({ stack, newContext, browserName }, use) => {
    await use({
      requireSecondFactor: (required) => stack.requireSecondFactor(required),
      async removeAsAdmin(user) {
        const adminContext = await newContext();
        const admin = await adminContext.newPage();
        const adminAddress = emailOf("twostep-admin", browserName);
        const { authenticator } = await signUpThroughSetUp(admin, adminContext, adminAddress, passwordOf("twostep-admin", browserName));
        const id = await profileId(admin);
        // Listing the admins deploys the copy again and the development server reloads open pages: park them first.
        await admin.goto("about:blank");
        await user.page.goto("about:blank");
        await stack.listAdmins([id]);
        try {
          await admin.goto("/admin");
          await settle(admin);
          await expect(admin.getByRole("heading", { name: "Admin", exact: true })).toBeVisible({ timeout: 60_000 });
          const name = nameOf(user.address);
          await clickWhenHydrated(admin.getByRole("row", { name: `Open ${name}` }));
          await admin.getByRole("button", { name: `Remove ${name}'s two-step sign-in` }).click();
          const dialog = admin.getByRole("alertdialog");
          await expect(dialog).toContainText("They'll be signed out everywhere.");
          await dialog.getByRole("button", { name: "Remove two-step sign-in" }).click();
          // The admin has an authenticator, so the confirmation asks for its code or a backup code, inside the dialog.
          await dialog.getByRole("button", { name: "Use your authenticator app" }).click();
          await dialog.getByLabel("Code", { exact: true }).fill(await authenticator.next());
          await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
          await expect(admin.locator(".evo-admin-toast")).toHaveText("Two-step sign-in removed", { timeout: 30_000 });
          // The toast is one line, not squeezed to a letter per line by its region's transform.
          const toastBox = await admin.locator(".evo-admin-toast").boundingBox();
          expect(toastBox?.height).toBeLessThanOrEqual(48);
          expect(toastBox?.width).toBeGreaterThan(150);
          await expect(admin.locator("[data-evo-removed-line]")).toContainText(`Removed. ${name} was signed out everywhere`);
        } finally {
          await admin.goto("about:blank");
          await stack.listAdmins([]);
        }
      },
    });
  },
});

secondFactorCases(test, "convex");
