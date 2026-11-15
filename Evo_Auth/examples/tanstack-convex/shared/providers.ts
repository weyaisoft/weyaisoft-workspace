// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0025 REQ-0036 ARC-0013 ARC-0024 IMP-0023
// The example's sign-in providers (ARC-0024), built in this one module so a copy of the app can swap them by replacing
// this file alone.
//
// GitHub alone, so the example deploys with the seven variables of .env.example. To add Google (ARC-0072): make a Google
// client (docs/providers.md, google()), set EVO_AUTH_GOOGLE_CLIENT_ID and EVO_AUTH_GOOGLE_CLIENT_SECRET on the Convex
// deployment, import google beside github and make the list [github(), google()], then deploy. The app server needs
// neither variable: its sign-in page shows a button for each provider in this list.
//
// The list reads no environment variable on purpose. Convex evaluates the auth config, which imports this module, when
// it accepts a push, and refuses the push if that evaluation reads a variable the deployment does not have.

import { github } from "@evo-auth/core";

export const providers = [github()];

// Have I Been Pwned's password list is the other outside service the example calls: with passwordBreachCheck true, a new
// password is checked against it (password.breachCheck in shared/auth-config.ts). A test copy turns it off here, so a
// test sends nothing to the service.
export const passwordBreachCheck = true;
