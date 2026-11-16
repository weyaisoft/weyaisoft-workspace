// SPDX-License-Identifier: MIT
// The proxy file: for every page request it sets the page headers, sends a page load with an expired session through
// the handshake once, and makes this response's nonce and Content-Security-Policy. It overwrites x-evo-url and x-nonce
// on the request, whatever the client sent. The policy names the Convex deployment's origins because lib/auth.ts passes
// them to createEvoAuth; this file does not edit the header.
//
// The matcher must be a literal: Next.js reads it from this file without running it. Its auth segment is the config's
// basePath (/auth): it ends at a slash or the end, so /authors still gets the proxy while /auth and /auth/... do not, and
// the two missing clauses keep every prefetch out of the proxy. evo.proxy also leaves /auth/... alone by itself.

import { evo } from "./lib/auth";

export const proxy = evo.proxy;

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
