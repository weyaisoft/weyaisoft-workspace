// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0019 REQ-0020 REQ-0026 REQ-0051 TST-0014
// The test app's hooks, as an app would write them: internal mutations the component calls through function handles.
// Each validates the event exactly, so a hook that received anything but core's {user} or {user, sessionId} fails;
// writes a hookLog row in the app's own table; and hands the event to the running case's JavaScript hook.

import { internalMutationGeneric as internalMutation } from "convex/server";
import { v } from "convex/values";
import { organizationDoc, userDoc } from "../../../src/component/validators.js";
import { runHook } from "../bridge.js";

export const onUserCreated = internalMutation({
  args: { user: userDoc },
  handler: async (ctx, event) => {
    await ctx.db.insert("hookLog", { hook: "onUserCreated", userId: event.user._id });
    await runHook("onUserCreated", event);
  },
});

export const onUserUpdated = internalMutation({
  args: { user: userDoc },
  handler: async (ctx, event) => {
    await ctx.db.insert("hookLog", { hook: "onUserUpdated", userId: event.user._id });
    await runHook("onUserUpdated", event);
  },
});

export const onUserDeleted = internalMutation({
  args: { user: userDoc },
  handler: async (ctx, event) => {
    await ctx.db.insert("hookLog", { hook: "onUserDeleted", userId: event.user._id });
    await runHook("onUserDeleted", event);
  },
});

export const onSignIn = internalMutation({
  args: { user: userDoc, sessionId: v.string() },
  handler: async (ctx, event) => {
    await ctx.db.insert("hookLog", { hook: "onSignIn", userId: event.user._id });
    await runHook("onSignIn", event);
  },
});

export const onInvitationCreated = internalMutation({
  args: { organization: organizationDoc, role: v.string(), url: v.string(), invitedBy: v.string() },
  handler: async (ctx, event) => {
    await ctx.db.insert("hookLog", { hook: "onInvitationCreated", userId: event.invitedBy });
    await runHook("onInvitationCreated", event);
  },
});
