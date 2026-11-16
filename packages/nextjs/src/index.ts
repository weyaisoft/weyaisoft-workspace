// SPDX-License-Identifier: MIT
// The entry point @evo-auth/nextjs (ARC-0147): server only. createEvoAuth and the types it names. The app's lib/auth.ts
// imports "server-only" before it imports this entry, so a client component that reaches it fails the build. Client
// code imports @evo-auth/nextjs/client.

export { createEvoAuth } from "./server/create-evo-auth.js";
export type { ActionAuthResult, EvoAuth, EvoAuthOptions, EvoAuthRouteHandler, EvoAuthRouteHandlers, EvoAuthSecrets } from "./server/create-evo-auth.js";
