// SPDX-License-Identifier: MIT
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
import { internal } from "./_generated/api";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";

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
