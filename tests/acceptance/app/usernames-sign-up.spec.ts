// TST-0218 on the Convex example (review 18 section 11 step 2; REQ-0202, REQ-0205): a username chosen at sign-up, a taken
// one meeting state U1 with its Save and its Skip, and the card's refusal, in three browsers. The cases are in
// usernames-sign-up-cases.ts.

import { test } from "./fixtures.js";
import { usernameSignUpCases } from "./usernames-sign-up-cases.js";

test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

usernameSignUpCases(test, "convex");
