// TST-0222 on the second example, on evo-auth-server (review 18 section 11 step 3; REQ-0204, REQ-0206): an administrator
// finds a person by the start of their username, clears it through the confirmation, and the person then signs in only
// with the address, in three browsers. The cases are in usernames-admin-cases.ts.

import { answerAs, test as base, signInWith } from "./server-fixtures.js";
import { type AdminStack, usernameAdminCases } from "./usernames-admin-cases.js";

const test = base.extend<{ admins: AdminStack }>({
  admins: async ({ server }, use) => {
    await use({
      signIn: (page, user, to) => signInWith(page, server, user, "GitHub", to),
      answerAs: (user) => answerAs(server.github, user),
      listAdmins: (userIds) => server.listAdmins(userIds),
    });
  },
});

test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

usernameAdminCases(test, "server");
