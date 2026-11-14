// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0046 REQ-0051 REQ-0072 TST-0034 TST-0049 TST-0067
// The client test app's hooks, as an app would write them: internal mutations the component calls through the function
// handles registerRoutes and createAuthApi make from their references. Each validates the event exactly with the
// package's exported validators, writes a hookLog row in the app's own table, and throws after that write when the
// running case names it. onInvitationCreated is an internal action, which registerRoutes' HTTP action runs after the
// invitation's mutation has committed: it reads the invitation back by its token's hash through the component, with the
// organisation policy of the case's config, records what it read with recordInvitationHook, and throws after that when
// the running case names it.

import {
  internalActionGeneric as internalAction,
  internalMutationGeneric as internalMutation,
  type GenericMutationCtx,
  type GenericDataModel,
} from "convex/server";
import { v } from "convex/values";
import type { AuthConfig } from "@evo-auth/core";
import { evoOrganizationValidator, evoSessionIdValidator, evoUserValidator } from "../../../src/client/index.js";
import { control } from "../control.js";
import { components, internal } from "./_generated/api.js";

async function record(ctx: GenericMutationCtx<GenericDataModel>, hook: string, userId: string): Promise<void> {
  await ctx.db.insert("hookLog", { hook, userId });
  if (control.throwIn === hook) throw new Error(`the app's ${hook} hook refused`);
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

export const recordInvitationHook = internalMutation({
  args: { hook: v.string(), userId: v.string() },
  handler: async (ctx, { hook, userId }) => {
    await ctx.db.insert("hookLog", { hook, userId });
  },
});

export const onInvitationCreated = internalAction({
  args: { organization: evoOrganizationValidator, role: v.string(), url: v.string(), invitedBy: v.string() },
  handler: async (ctx, { organization, url, invitedBy }) => {
    const token = new URL(url, "https://app.example.com").searchParams.get("evo_invitation") ?? "";
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
    const tokenHash = btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const config = control.config as AuthConfig;
    const roles: Record<string, string[]> = {};
    for (const [key, role] of Object.entries(config.organizations.roles)) roles[key] = [...role.permissions];
    const { limit, windowSeconds } = config.rateLimits.organization_create;
    const policy = { roles, creatorRole: config.organizations.creatorRole, creation: config.organizations.creation, adminUserIds: [...config.admins.userIds], createLimit: { limit, windowSeconds } };
    const preview = (await ctx.runQuery(components.evoauth.queries.previewInvitation, { tokenHash, policy })) as { outcome: string };
    await ctx.runMutation(internal["hooks"]?.["recordInvitationHook"] as never, { hook: `onInvitationCreated ${organization.name} ${preview.outcome}`, userId: invitedBy });
    if (control.throwIn === "onInvitationCreated") throw new Error("the app's onInvitationCreated hook refused");
  },
});
