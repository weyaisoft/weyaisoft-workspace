// SPDX-License-Identifier: MIT
// The per-response nonce and the Content-Security-Policy that names it, the policy the TanStack examples ship
// (examples/tanstack-server/src/lib/csp.server.ts). Next.js reads the nonce from the request's policy and puts it on
// every inline script it renders, so script-src allows the nonce and the app's own files and nothing inline otherwise.
//
// The production policy:
//   default-src 'self'                anything not listed below comes from the app's own origin only;
//   script-src 'self' 'nonce-…'       the app's bundled scripts, and inline scripts carrying this response's nonce;
//   style-src 'self'                  the app's own stylesheets, @evo-auth/react/styles.css included; no inline style;
//   img-src 'self' https: data:       the app's images, avatars over https, and the providers' data: logos;
//   connect-src 'self'                the app's own origin only: the /auth route and the app's own requests;
//   object-src 'none'                 no plugin content;
//   base-uri 'none'                   no <base> element can move where relative script URLs load from;
//   form-action 'self'                a form can submit only to the app's own origin;
//   frame-ancestors 'none'            no other site can frame the pages.
// next dev needs 'unsafe-eval' for its scripts and 'unsafe-inline' for the styles it injects; it runs with NODE_ENV set
// to development, and only then are the two added (measured on 16.4.6, docs/spikes/nextjs.md).

/** 16 random bytes from Web Crypto, base64-encoded: a fresh nonce for one response. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** The Content-Security-Policy header value for a response whose inline scripts carry nonce. */
export function contentSecurityPolicy(nonce: string, development: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${development ? " 'unsafe-eval'" : ""}`,
    `style-src 'self'${development ? " 'unsafe-inline'" : ""}`,
    "img-src 'self' https: data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
