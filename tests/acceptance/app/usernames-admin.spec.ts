// TST-0222 on the Convex example (review 18 section 11 step 3; REQ-0204, REQ-0206): an administrator finds a person by
// the start of their username, clears it through the confirmation, and the person then signs in only with the address,
// in three browsers. The cases are in usernames-admin-cases.ts.

import { test as base, signIn } from "./fixtures.js";
import { AVATAR_URL } from "./stack.js";
import { type AdminStack, usernameAdminCases } from "./usernames-admin-cases.js";

const test = base.extend<{ admins: AdminStack }>({
  admins: async ({ stack }, use) => {
    await use({
      signIn: (page, user, to) => signIn(page, stack, user, to),
      answerAs: (user) => stack.fake.setProfile({ id: user.id, login: user.login, name: user.name, avatar_url: AVATAR_URL }),
      listAdmins: (userIds) => stack.listAdmins(userIds),
    });
  },
});

test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

usernameAdminCases(test, "convex");
