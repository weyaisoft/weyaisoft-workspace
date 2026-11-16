// TST-0222 on the Next.js server example, on evo-auth-server (review 19 section 17): an administrator finds a person by the
// start of their username, clears it through the confirmation, and the person then signs in only with the address. The
// cases are in usernames-admin-cases.ts. They run on the example's custom server in three browsers, and in Chromium on
// `next start` over a webpack build, where a "use client" re-export of an installed package has failed before (review 19
// section 12 point 9) and @evo-auth/nextjs/admin is that kind of entry.

import { test as base, signInWithGithub } from "./nextjs-fixtures.js";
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

// The cases sign a person up by email and read the code from the development mailbox (/mailbox), which a production
// build does not serve, so the default setup is the example's custom server in development, as nextjs-signin.spec.ts runs.
test.use({ nextSetup: "custom-dev", actionTimeout: 60_000, navigationTimeout: 90_000 });

usernameAdminCases(test, "nextjs");

test.describe("next-start-webpack", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "the webpack build is run in Chromium only");
  test.use({ nextSetup: "next-start-webpack" });

  usernameAdminCases(test, "nextjs (next-start-webpack)");
});
