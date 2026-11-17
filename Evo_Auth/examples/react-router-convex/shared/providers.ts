// SPDX-License-Identifier: MIT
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
