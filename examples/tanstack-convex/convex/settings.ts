// SPDX-License-Identifier: MIT
// An organisation's settings, the data behind the settings page: one note per organisation. The page shows them only
// inside <Protect>, which hides and protects nothing, so each function here checks the permission itself with
// requireMembership. That reads the caller's membership from the component now, not from the access token, so a member
// who was demoted or removed a moment ago is refused at once. A caller who is not a member, or whose role lacks the
// permission, gets a ConvexError whose data is { code: "forbidden" }; a caller who is not signed in, { code:
// "unauthenticated" }.

import { requireMembership } from "@evo-auth/convex";
import { ConvexError, v } from "convex/values";
import { authConfig } from "../shared/auth-config.js";
import { NOTE_MAX, SETTINGS_PERMISSION } from "../shared/settings.js";
import { components } from "./_generated/api.js";
import { mutation, query } from "./_generated/server.js";

export const get = query({
  args: { organizationId: v.string() },
  handler: async (ctx, { organizationId }) => {
    await requireMembership(ctx, components.evoauth, organizationId, SETTINGS_PERMISSION, authConfig);
    const row = await ctx.db
      .query("organizationSettings")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique();
    return { note: row?.note ?? "" };
  },
});

export const save = mutation({
  args: { organizationId: v.string(), note: v.string() },
  handler: async (ctx, { organizationId, note }) => {
    await requireMembership(ctx, components.evoauth, organizationId, SETTINGS_PERMISSION, authConfig);
    if ([...note].length > NOTE_MAX) throw new ConvexError({ code: "note_too_long" });
    const row = await ctx.db
      .query("organizationSettings")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique();
    if (row === null) await ctx.db.insert("organizationSettings", { organizationId, note });
    else await ctx.db.patch(row._id, { note });
  },
});
