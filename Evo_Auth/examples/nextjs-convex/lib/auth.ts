// SPDX-License-Identifier: MIT
// The app server's auth object, made once when the server first loads this module. Server only: "server-only" fails the
// build if a client component reaches it. proxy.ts, the auth route, the layout, the pages and the server actions all use
// this one object.
//
// The route handlers relay /auth/* to the Convex deployment's HTTP actions: CONVEX_SITE_URL, the origin the Convex command
// line prints beside the deployment's API address, never an origin derived from publicUrl. The client address is the
// recipe of lib/client-address.ts. Nothing secret is read here: getAuth reads EVO_AUTH_PUBLIC_KEYS and the route handlers
// EVO_AUTH_PROXY_SECRET on first use. CONVEX_SITE_URL is an address, not a secret, so a build needs it set, as it needs
// NEXT_PUBLIC_CONVEX_URL (the browser's Convex client reads that one, and Next.js writes it into the build).
//
// The browser's Convex client talks to the deployment as well as to the app, so the page policy's connect-src names the
// deployment's two origins: policy.connectSrc takes them, and the package checks each one when this module loads.

import "server-only";

import { createEvoAuth } from "@evo-auth/nextjs";

import { authConfig } from "../shared/auth-config";
import { clientAddress } from "./client-address";
import { convexOrigins } from "./csp";
import { checkedOrigin } from "./env";

export const evo = createEvoAuth(authConfig, {
  target: checkedOrigin("CONVEX_SITE_URL", process.env.CONVEX_SITE_URL),
  clientAddress,
  policy: { connectSrc: convexOrigins(process.env.NEXT_PUBLIC_CONVEX_URL) },
});
