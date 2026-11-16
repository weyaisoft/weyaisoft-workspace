// SPDX-License-Identifier: MIT
// The Evo Auth server's settings for local use, in one module: the auth config it shares with the app, where it
// listens and the app's webhook endpoint. evo-auth.server.mjs, the options file evo-auth-server reads, exports them.
// Secrets are never here: the server reads them from its environment (see .env.example).

import { authConfig } from "../shared/auth-config.js";

/** The auth config, the same object the app's proxy and getAuth use. */
export const config = authConfig;

/** Where the server listens: the loopback address only, on 3011, beside the app on 3010 (ARC-0068). */
export const listen = { host: "127.0.0.1", port: 3011 } as const;

/** The origin the app's /auth proxy relays to. */
export const serverOrigin = `http://${listen.host}:${listen.port}`;

/**
 * The app's webhook receiver (src/routes/webhooks/evo-auth.ts), the server's one webhook endpoint. Its secret is
 * EVO_AUTH_WEBHOOK_APP_SECRET, the same value in the server's environment and the app's.
 */
export const webhookEndpoint = { id: "app", url: "http://localhost:3010/webhooks/evo-auth" } as const;
