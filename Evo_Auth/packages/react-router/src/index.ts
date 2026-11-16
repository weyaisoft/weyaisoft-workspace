// SPDX-License-Identifier: MIT
// The entry point @evo-auth/react-router (ARC-0157): server only. createEvoAuth and the types it names. The app imports
// it from server modules (app/lib/auth.server.ts, entry.server.tsx, server.ts); client code imports
// @evo-auth/react-router/client and the components from @evo-auth/react. clientAddressContext is also exported on its
// own, the same key as createEvoAuth's member: the app's server (server.ts) runs outside the app's build, where the
// createEvoAuth object lives, and fills it in getLoadContext.

export { clientAddressContext, createEvoAuth } from "./server/create-evo-auth.js";
export type {
  ActionAuthResult,
  DocumentSetup,
  EvoAuth,
  EvoAuthArgs,
  EvoAuthContext,
  EvoAuthOptions,
  EvoAuthRouteFunction,
  EvoAuthSecrets,
} from "./server/create-evo-auth.js";
