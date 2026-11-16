// TST-0203 on the second example, on evo-auth-server (REQ-0193, REQ-0194, REQ-0197): passkey sign-up in three browsers,
// with the cases in passkey-sign-up-cases.ts.

import { passkeySignUpCases } from "./passkey-sign-up-cases.js";
import { test } from "./server-fixtures.js";

passkeySignUpCases(test, "server");
