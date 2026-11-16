// SPDX-License-Identifier: MIT
// The signed-in user as a Convex function sees them (REQ-0036 check 1): the identity, or null when signed out.

import { getEvoIdentity } from "@evo-auth/convex";
import { authConfig } from "../shared/auth-config";
import { query } from "./_generated/server";

export const whoami = query({
  args: {},
  handler: (ctx) => getEvoIdentity(ctx, authConfig),
});
