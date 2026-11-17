// SPDX-License-Identifier: MIT
// The example's app tables. hookLog: each data hook writes a row here, in the same transaction as the sign-in or admin
// action that fired it, so a hook that throws leaves no row (ARC-0013); the invitation hook writes one after the
// invitation is stored. organizationSettings: an organisation's settings, the note its settings page edits.
// devMailbox: the development mailbox's messages (devMailbox.ts), written only in the development cookie mode.

import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  hookLog: defineTable({ hook: v.string(), userId: v.string() }),
  organizationSettings: defineTable({ organizationId: v.string(), note: v.string() }).index("by_organizationId", ["organizationId"]),
  devMailbox: defineTable({
    type: v.string(),
    to: v.string(),
    subject: v.string(),
    text: v.string(),
    html: v.string(),
    code: v.optional(v.string()),
    url: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
  }),
});
