// SPDX-License-Identifier: MIT
// Mounts the auth endpoints under the config's basePath (ARC-0024). One registerRoutes call, with the hooks as
// references to the internal functions in hooks.ts, and the email job of auth.ts, which sends sign-in codes and links.

import { httpRouter } from "convex/server";
import { registerRoutes } from "@evo-auth/convex";
import { authConfig } from "../shared/auth-config";
import { components, internal } from "./_generated/api";

const http = httpRouter();

registerRoutes(http, components.evoauth, {
  config: authConfig,
  hooks: {
    onUserCreated: internal.hooks.onUserCreated,
    onUserUpdated: internal.hooks.onUserUpdated,
    onUserDeleted: internal.hooks.onUserDeleted,
    onSignIn: internal.hooks.onSignIn,
    onInvitationCreated: internal.hooks.onInvitationCreated,
  },
  emailJob: internal.auth.emailJob,
});

export default http;
