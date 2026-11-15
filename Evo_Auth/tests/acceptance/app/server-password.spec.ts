// TST-0168 on the second example, on evo-auth-server (REQ-0170, REQ-0171): signing up, signing in with a password, the
// reset and the profile's changes in three browsers. The cases are in password-cases.ts.

import { passwordCases } from "./password-cases.js";
import { test } from "./server-fixtures.js";

passwordCases(test, "server");
