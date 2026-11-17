// SPDX-License-Identifier: MIT
// The example's admin action (REQ-0025): ban is an internal mutation, so it is absent from the public api and runs only
// for someone with deployment access, for example `npx convex run admin:ban '{"userId":"..."}'`.

import { v } from "convex/values";
import type { AuthApi } from "@evo-auth/core";
import { createAuthApi, type AuthApiCtx } from "@evo-auth/convex";
import { authConfig } from "../shared/auth-config";
import { components, internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";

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
