// SPDX-License-Identifier: MIT
// The app server's auth object, made once when the server first loads this module, and the browser's part of the config.
// Server only: the .server suffix makes React Router refuse to put it in the browser bundle, so neither the config
// module nor core reaches client code; the root loader hands browserConfig to the page instead.
//
// The auth route relays /auth/* to the Evo Auth server (server/settings.ts), never to an origin derived from publicUrl,
// with the client's socket address server/app.ts puts in the context. Nothing secret is read here: the middleware reads
// EVO_AUTH_PUBLIC_KEYS and the auth route EVO_AUTH_PROXY_SECRET on first use, so `react-router build` runs without them.
//
// The page policy is core's production policy. Under Vite's development server it also allows inline styles, which
// Vite injects without the nonce, and Vite's live-reload socket; import.meta.env.DEV is false in every build.

import { publicConfig } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/react-router";

import { serverOrigin } from "../../server/settings.js";
import { authConfig } from "../../shared/auth-config.js";

// Vite's live-reload socket in development (review 22 section 8 D5).
const HMR_SOCKET = "ws://localhost:24678";

export const evo = createEvoAuth(authConfig, {
  target: serverOrigin,
  policy: import.meta.env.DEV ? { inlineStyles: true, connectSrc: [HMR_SOCKET] } : {},
});

/** The browser's part of the config, which the root loader hands to AuthProvider. */
export const browserConfig = publicConfig(authConfig);
