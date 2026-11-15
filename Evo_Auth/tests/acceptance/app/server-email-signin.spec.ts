// TST-0160 on the second example, on evo-auth-server (REQ-0160, REQ-0163): signing in by email in three browsers,
// reading the codes and links from the example's development mailbox page. The cases are in email-cases.ts.

import { emailSignInCases } from "./email-cases.js";
import { test } from "./server-fixtures.js";

emailSignInCases(test, "server");
