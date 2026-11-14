// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0025 REQ-0036 ARC-0013 ARC-0024 IMP-0023
// The hooks (ARC-0013): internal mutations the component runs inside its own transaction, passed to registerRoutes and
// createAuthApi as references. They are internal so no client can call them. A hook receives the stored user row, so
// its id is user._id; auth.api returns the API's view of a user, whose id is user.id.
//
// onInvitationCreated is different: an internal action, which registerRoutes runs in its HTTP action once the
// invitation is stored, with the link. An app delivers the link from here, calling its mail service directly. Never
// hand the link to ctx.scheduler, whose scheduled functions keep their arguments, so the link, which lets whoever holds
// it join, would be stored. This example sends nothing, because the inviter copies the link from the screen, and
// neither logs nor stores it: it records only who invited.

import { evoOrganizationValidator, evoSessionIdValidator, evoUserValidator } from "@evo-auth/convex";
import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server.js";

async function record(ctx: MutationCtx, hook: string, userId: string): Promise<void> {
  await ctx.db.insert("hookLog", { hook, userId });
}

export const onUserCreated = internalMutation({
  args: { user: evoUserValidator },
  handler: (ctx, { user }) => record(ctx, "onUserCreated", user._id),
});

export const onUserUpdated = internalMutation({
  args: { user: evoUserValidator },
  handler: (ctx, { user }) => record(ctx, "onUserUpdated", user._id),
});

export const onUserDeleted = internalMutation({
  args: { user: evoUserValidator },
  handler: (ctx, { user }) => record(ctx, "onUserDeleted", user._id),
});

export const onSignIn = internalMutation({
  args: { user: evoUserValidator, sessionId: evoSessionIdValidator },
  handler: (ctx, { user }) => record(ctx, "onSignIn", user._id),
});

export const onInvitationCreated = internalAction({
  args: { organization: evoOrganizationValidator, role: v.string(), url: v.string(), invitedBy: v.string() },
  handler: async (ctx, { invitedBy }) => {
    // An app would send `url` to the person it invites here. The example only records the inviter.
    await ctx.runMutation(internal.hooks.recordInvitation, { invitedBy });
  },
});

export const recordInvitation = internalMutation({
  args: { invitedBy: v.string() },
  handler: (ctx, { invitedBy }) => record(ctx, "onInvitationCreated", invitedBy),
});
