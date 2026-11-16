// SPDX-License-Identifier: MIT
// The proxy file: for every page request it sets the page headers, sends a page load with an expired session through
// the handshake once, and makes this response's nonce and Content-Security-Policy (evo.proxy). It overwrites x-evo-url and
// x-nonce on the request, whatever the client sent. The one thing this file adds is the policy's connect-src: the browser
// talks to the Convex deployment as well as to the app, so the policy names the deployment's origins (lib/csp.ts).
//
// The matcher must be a literal: Next.js reads it from this file without running it. Its auth segment is the config's
// basePath (/auth): it ends at a slash or the end, so /authors still gets the proxy while /auth and /auth/... do not, and
// the two missing clauses keep every prefetch out of the proxy. evo.proxy also leaves /auth/... alone by itself.

import type { NextRequest } from "next/server";

import { evo } from "./lib/auth";
import { allowConvex } from "./lib/csp";

export async function proxy(request: NextRequest): Promise<Response> {
  const response = await evo.proxy(request);
  const policy = response.headers.get("content-security-policy");
  if (policy !== null) response.headers.set("content-security-policy", allowConvex(policy, process.env.NEXT_PUBLIC_CONVEX_URL));
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!auth(?:/|$)|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
