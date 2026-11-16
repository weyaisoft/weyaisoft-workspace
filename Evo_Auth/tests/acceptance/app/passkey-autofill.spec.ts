// TST-0207 on the Convex example (REQ-0195): passkey autofill in three browsers, with the cases in
// passkey-autofill-cases.ts.

import { test } from "./fixtures.js";
import { passkeyAutofillCases } from "./passkey-autofill-cases.js";

passkeyAutofillCases(test, "convex");
