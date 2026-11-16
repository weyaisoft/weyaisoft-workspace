// SPDX-License-Identifier: MIT
// The example's sign-in providers, built in this one module so a copy of the app can swap them by replacing this file
// alone. The Evo Auth server and the app share them through shared/auth-config.ts.

import { github } from "@evo-auth/core";

export const providers = [github()];

// Have I Been Pwned's password list is the other outside service the example calls: with passwordBreachCheck true, a new
// password is checked against it (password.breachCheck in shared/auth-config.ts). A test copy turns it off here, so a
// test sends nothing to the service.
export const passwordBreachCheck = true;
