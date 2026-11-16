// TST-0222 on the Next.js server example, on evo-auth-server (review 19 section 17): an administrator finds a person by the
// start of their username, clears it through the confirmation, and the person then signs in only with the address. The
// cases are in usernames-admin-cases.ts. They run on the example's custom server in development in three browsers, and
// in Chromium under webpack, where a "use client" re-export of an installed package has failed before (review 19 section
// 12 point 9) and @evo-auth/nextjs/admin is that kind of entry. The cases sign a person up by email and read the code from
// the development mailbox (/mailbox), which no production build serves, so the webpack run of the whole case is
// `next dev --webpack`; the webpack production build (`next start`) renders the admin page signed out, which is the
// entry loaded by that build's bundles.

import { test as base, expect, signInWithGithub } from "./nextjs-fixtures.js";
import { answerAs } from "./server-fixtures.js";
import { type AdminStack, usernameAdminCases } from "./usernames-admin-cases.js";

const test = base.extend<{ admins: AdminStack }>({
  admins: async ({ next }, use) => {
    await use({
      signIn: (page, user, to) => signInWithGithub(page, next, user, to),
      answerAs: (user) => answerAs(next.github, user),
      listAdmins: (userIds) => next.listAdmins(userIds),
    });
  },
});

test.use({ nextSetup: "custom-dev", actionTimeout: 60_000, navigationTimeout: 90_000 });

usernameAdminCases(test, "nextjs");

test.describe("webpack", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "the webpack setups are run in Chromium only");

  test.describe("next-dev-webpack", () => {
    test.use({ nextSetup: "next-dev-webpack" });

    usernameAdminCases(test, "nextjs (next-dev-webpack)", "-webpack");
  });

  test.describe("next-start-webpack", () => {
    test.use({ nextSetup: "next-start-webpack" });

    test("nextjs (next-start-webpack): the admin page of the webpack build renders, and shows only \"Not available\" signed out", async ({ page, guards }) => {
      for (const guard of guards) guard.allowed.push(/status of 40[13]\b/);
      await page.goto("/admin");
      await expect(page.getByText("Not available")).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("heading", { name: "Admin", exact: true })).toHaveCount(0);
    });
  });
});
