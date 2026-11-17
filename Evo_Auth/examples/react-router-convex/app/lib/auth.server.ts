// SPDX-License-Identifier: MIT
// The app server's auth object, made once when the server first loads this module, and the browser's part of the config.
// Server only: the .server suffix makes React Router refuse to put it in the browser bundle, so neither the config
// module nor core reaches client code; the root loader hands browserConfig and convexUrl to the page instead.
//
// The auth route relays /auth/* to the Convex deployment's HTTP actions: CONVEX_SITE_URL, the origin the Convex command
// line prints beside the deployment's API address, never an origin derived from publicUrl. The client address is the
// socket's (server/app.ts). Nothing secret is read here: the middleware reads EVO_AUTH_PUBLIC_KEYS and the auth route
// EVO_AUTH_PROXY_SECRET on first use. CONVEX_URL and CONVEX_SITE_URL are addresses, not secrets, and are read when the
// server first loads this module, so `react-router build` runs without them; the root loader hands CONVEX_URL to the
// browser's Convex client, so the browser bundle holds no address of its own.
//
// The browser's Convex client talks to the deployment as well as to the app, so the page policy's connect-src names the
// deployment's two origins: policy.connectSrc takes them, and core's pagePolicy checks each one when the middleware first
// makes the policy. The page policy is core's production policy. Under Vite's development server it also allows inline
// styles, which Vite injects without the nonce, and Vite's live-reload socket; import.meta.env.DEV is false in every build.

import { publicConfig } from "@evo-auth/core";
import { createEvoAuth } from "@evo-auth/react-router";

import { authConfig } from "../../shared/auth-config.js";
import { convexOrigins } from "./csp.server.js";
import { checkedOrigin } from "./env.server.js";

// Vite's live-reload socket in development.
const HMR_SOCKET = "ws://localhost:24678";

/** The deployment's API origin, which the browser's Convex client connects to. */
export const convexUrl = checkedOrigin("CONVEX_URL", process.env["CONVEX_URL"]);

export const evo = createEvoAuth(authConfig, {
  target: checkedOrigin("CONVEX_SITE_URL", process.env["CONVEX_SITE_URL"]),
  policy: {
    connectSrc: [...convexOrigins(convexUrl), ...(import.meta.env.DEV ? [HMR_SOCKET] : [])],
    ...(import.meta.env.DEV ? { inlineStyles: true } : {}),
  },
});

/** The browser's part of the config, which the root loader hands to AuthProvider. */
export const browserConfig = publicConfig(authConfig);
