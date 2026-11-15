// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0025 REQ-0036 ARC-0013 ARC-0024 IMP-0023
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
