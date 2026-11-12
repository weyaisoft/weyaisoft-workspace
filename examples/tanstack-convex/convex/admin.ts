// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0025 REQ-0036 ARC-0013 ARC-0024 IMP-0023
// The example's admin action (REQ-0025): ban is an internal mutation, so it is absent from the public api and runs only
// for someone with deployment access, for example `npx convex run admin:ban '{"userId":"..."}'`.

import { v } from "convex/values";
import type { AuthApi } from "@evo-auth/core";
import { createAuthApi, type AuthApiCtx } from "@evo-auth/convex";
import { authConfig } from "../shared/auth-config.js";
import { components, internal } from "./_generated/api.js";
import { internalMutation } from "./_generated/server.js";

// The annotation breaks a type cycle: the generated api names this module, and this module names the generated api.
const authApi: (ctx: AuthApiCtx) => AuthApi = createAuthApi(components.evoauth, {
  config: authConfig,
  hooks: {
    onUserCreated: internal.hooks.onUserCreated,
    onUserUpdated: internal.hooks.onUserUpdated,
    onUserDeleted: internal.hooks.onUserDeleted,
    onSignIn: internal.hooks.onSignIn,
  },
});

export const ban = internalMutation({
  args: { userId: v.string() },
  handler: (ctx, { userId }) => authApi(ctx).banUser(userId),
});
