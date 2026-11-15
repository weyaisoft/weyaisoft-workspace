// @vitest-environment edge-runtime
// TST-0179, TST-0180 and the sealing half of TST-0181 in the edge runtime (@edge-runtime/vm), with its Web Crypto,
// TextEncoder and typed arrays in place of Node's, as Convex's default runtime has.

import { defineSecondFactorSuite } from "./suite.js";

defineSecondFactorSuite("edge-runtime");
