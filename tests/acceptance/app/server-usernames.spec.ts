// TST-0214 on the second example, on evo-auth-server (review 18 section 11 step 1; REQ-0201, REQ-0203, REQ-0205,
// REQ-0206): a username added in the profile, signing in with it, the one refusal, and changing and removing it, in three
// browsers. The cases are in usernames-cases.ts.

import { test } from "./server-fixtures.js";
import { usernameCases } from "./usernames-cases.js";

test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

usernameCases(test, "server");
