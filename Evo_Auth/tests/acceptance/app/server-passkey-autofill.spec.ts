// TST-0207 on the second example, on evo-auth-server (REQ-0195): passkey autofill in three browsers, with the cases in
// passkey-autofill-cases.ts.

import { passkeyAutofillCases } from "./passkey-autofill-cases.js";
import { test } from "./server-fixtures.js";

passkeyAutofillCases(test, "server");
