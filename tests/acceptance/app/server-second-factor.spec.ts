// TST-0196 on the second example, on evo-auth-server (REQ-0180 to REQ-0185, REQ-0189, REQ-0190): two-step sign-in in
// three browsers, with the cases in second-factor-cases.ts. The example has no admin page, so the admin's removal is the
// server's own command, evo-auth-server users second-factor remove, as an operator runs it.

import { expect } from "@playwright/test";
import { type SecondFactorStack, profileId, secondFactorCases } from "./second-factor-cases.js";
import { test as base } from "./server-fixtures.js";

const test = base.extend<{ twoStep: SecondFactorStack }>({
  twoStep: async ({ server }, use) => {
    await use({
      requireSecondFactor: (required) => server.requireSecondFactor(required),
      async removeAsAdmin(user) {
        const id = await profileId(user.page);
        expect(id).toMatch(/^[\x21-\x7e]{1,64}$/);
        await server.removeSecondFactor(id);
      },
    });
  },
});

secondFactorCases(test, "server");
