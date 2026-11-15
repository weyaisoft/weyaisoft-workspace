// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0046 REQ-0051 REQ-0072 TST-0034 TST-0049 TST-0067
// The client test app's functions, as an app would write them: whoami reads the caller with getEvoIdentity and the
// case's config; apiWrite writes an appLog row and then calls one server API method from a mutation's ctx, so a hook
// that throws can be seen to discard the app's own write; apiRead calls one from a query's ctx; apiWriteKey sets publicMetadata to one key the
// case names, built inside the function, because a key Convex refuses could not be sent in from the test; requireMember
// runs requireMembership with the case's config and answers the membership or the refusal's code; requireRecent runs
// requireRecentVerification with the case's config and window and answers ok or the refusal's data (ARC-0121).

import { internalMutationGeneric, internalQueryGeneric, queryGeneric } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { AuthConfig } from "@evo-auth/core";
import { getEvoIdentity, requireMembership, requireRecentVerification, type AuthApiCtx } from "../../../src/client/index.js";
import { components } from "./_generated/api.js";
import { control } from "../control.js";

function callApi(ctx: AuthApiCtx, op: string, args: unknown[]): Promise<unknown> {
  if (control.api === null) throw new Error("test app: the case made no server API");
  const method = (control.api(ctx) as unknown as Record<string, (...rest: unknown[]) => Promise<unknown>>)[op];
  if (typeof method !== "function") throw new Error(`test app: the server API has no ${op}`);
  return method(...args);
}

export const whoami = queryGeneric({
  args: {},
  handler: (ctx) => getEvoIdentity(ctx, control.config as AuthConfig),
});

export const apiWrite = internalMutationGeneric({
  args: { entry: v.string(), op: v.string(), args: v.array(v.any()) },
  handler: async (ctx, { entry, op, args }) => {
    await ctx.db.insert("appLog", { entry });
    return await callApi(ctx, op, args);
  },
});

export const apiRead = internalQueryGeneric({
  args: { op: v.string(), args: v.array(v.any()) },
  handler: (ctx, { op, args }) => callApi(ctx, op, args),
});

export const apiWriteKey = internalMutationGeneric({
  args: { entry: v.string(), userId: v.string(), key: v.string() },
  handler: async (ctx, { entry, userId, key }) => {
    await ctx.db.insert("appLog", { entry });
    return await callApi(ctx, "setPublicMetadata", [userId, { [key]: 1 }]);
  },
});

export const requireMember = queryGeneric({
  args: { organizationId: v.string(), permission: v.string() },
  handler: async (ctx, { organizationId, permission }) => {
    try {
      return { membership: await requireMembership(ctx, components.evoauth, organizationId, permission, control.config as AuthConfig) };
    } catch (error) {
      if (error instanceof ConvexError) return { refused: (error.data as { code: string }).code };
      throw error;
    }
  },
});

export const requireRecent = queryGeneric({
  args: { maxAgeSeconds: v.number() },
  handler: async (ctx, { maxAgeSeconds }) => {
    try {
      await requireRecentVerification(ctx, control.config as AuthConfig, { maxAgeSeconds });
      return { ok: true };
    } catch (error) {
      if (error instanceof ConvexError) return { refused: error.data as unknown };
      if (error instanceof TypeError) return { typeError: error.message };
      throw error;
    }
  },
});
