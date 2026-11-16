// TST-0203 on the Convex example (REQ-0193, REQ-0194, REQ-0197): passkey sign-up in three browsers, with the cases in
// passkey-sign-up-cases.ts.

import { test } from "./fixtures.js";
import { passkeySignUpCases } from "./passkey-sign-up-cases.js";

passkeySignUpCases(test, "convex");
