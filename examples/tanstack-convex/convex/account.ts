// SPDX-License-Identifier: MIT
// An action of the app's own that asks for a recent confirmation of identity (docs/convex.md, "Recent confirmation in
// your own functions"): the export of what the app holds about the signed-in person. requireRecentVerification reads
// the identity's verifiedAt (the token's vat claim) and throws a ConvexError whose data is { code:
// "reverification_required", maxAgeSeconds } when the person last confirmed it was them longer ago than that, or never;
// the protected page's button catches it with useReverification, which opens the confirm-identity dialog and asks
// again. It writes nothing, so it never uses the confirmation up.

import { getEvoIdentity, requireRecentVerification } from "@evo-auth/convex";
import { ConvexError } from "convex/values";
import { authConfig } from "../shared/auth-config.js";
import { EXPORT_MAX_AGE_SECONDS } from "../shared/export.js";
import { query } from "./_generated/server.js";

export const exportData = query({
  args: {},
  handler: async (ctx) => {
    await requireRecentVerification(ctx, authConfig, { maxAgeSeconds: EXPORT_MAX_AGE_SECONDS });
    const identity = await getEvoIdentity(ctx, authConfig);
    if (identity === null) throw new ConvexError({ code: "unauthenticated" });
    return { name: identity.name, userId: identity.userId };
  },
});
