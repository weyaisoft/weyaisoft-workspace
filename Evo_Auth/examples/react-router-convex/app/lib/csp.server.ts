// SPDX-License-Identifier: MIT
// The Convex deployment's origins for the page policy. The browser's Convex client sends requests and opens a WebSocket
// to the deployment, so auth.server.ts passes both origins to createEvoAuth's policy.connectSrc, and the package adds
// them after 'self' in connect-src on every page's policy. Nothing here edits the policy header.

import { checkedOrigin } from "./env.server.js";

/** The deployment's http(s) origin, as the browser's Convex client names it, and its ws(s) origin. */
export function convexOrigins(convexUrl: string | undefined): readonly [string, string] {
  const http = checkedOrigin("CONVEX_URL", convexUrl);
  const url = new URL(http);
  return [http, `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}`];
}
