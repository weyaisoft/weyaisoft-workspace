// SPDX-License-Identifier: MIT
// The Content-Security-Policy of a page that talks to Convex. @evo-auth/nextjs's proxy makes the nonce policy, whose
// connect-src is 'self' alone: the app's own origin, where /auth and the server actions live. The browser's Convex client
// also opens requests and a WebSocket to the deployment, which that policy would refuse, so proxy.ts passes the policy
// through allowConvex, which adds the deployment's http(s) origin and its ws(s) origin to connect-src and changes nothing
// else. It throws, never passes the policy on unchanged, when the policy has no connect-src 'self' to extend.
//
// Only the response's policy is changed. The policy on the request, which Next.js reads the nonce from, stays as the
// package made it.

import { checkedOrigin } from "./env";

const CONNECT_SELF = /(^|; )connect-src 'self'(?=;|$)/;

/** The deployment's API origin, as the browser's Convex client names it, and its WebSocket origin. */
export function convexOrigins(convexUrl: string | undefined): { readonly http: string; readonly socket: string } {
  const http = checkedOrigin("NEXT_PUBLIC_CONVEX_URL", convexUrl);
  const url = new URL(http);
  return { http, socket: `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}` };
}

/** policy with the Convex deployment's two origins added to its connect-src. */
export function allowConvex(policy: string, convexUrl: string | undefined): string {
  const { http, socket } = convexOrigins(convexUrl);
  if (!CONNECT_SELF.test(policy)) throw new Error("the Content-Security-Policy has no connect-src 'self' to add the Convex origins to");
  return policy.replace(CONNECT_SELF, `$1connect-src 'self' ${http} ${socket}`);
}
