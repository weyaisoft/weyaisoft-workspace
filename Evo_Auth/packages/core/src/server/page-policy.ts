// SPDX-License-Identifier: MIT
// The per-response nonce and the Content-Security-Policy that names it, shared by every framework package and example
// (ARC-0155). Each framework passes its own development needs; this module reads no environment, so what it returns
// depends only on its arguments.
//
// The production policy (no option set):
//   default-src 'self'                anything not listed below comes from the app's own origin only;
//   script-src 'self' 'nonce-…'       the app's bundled scripts, and inline scripts carrying this response's nonce;
//   style-src 'self'                  the app's own stylesheets, @evo-auth/react/styles.css included; no inline style;
//   img-src 'self' https: data:       the app's images, avatars over https, and the providers' data: logos;
//   connect-src 'self'                the app's own origin only: the auth route and the app's own requests;
//   object-src 'none'                 no plugin content;
//   base-uri 'none'                   no <base> element can move where relative script URLs load from;
//   form-action 'self'                a form can submit only to the app's own origin;
//   frame-ancestors 'none'            no other site can frame the pages.
// scriptEval adds 'unsafe-eval' to script-src, inlineStyles adds 'unsafe-inline' to style-src, and each connectSrc source
// follows 'self' in connect-src; nothing else changes.

/** What a framework turns on beyond the production policy. All off when left out. */
export interface PagePolicyOptions {
  /** Add 'unsafe-eval' to script-src (Next.js's development server). */
  readonly scriptEval?: boolean;
  /** Add 'unsafe-inline' to style-src (the styles a development server injects). */
  readonly inlineStyles?: boolean;
  /** Extra connect-src sources, each added after 'self' in the order given, such as a development socket's origin. */
  readonly connectSrc?: readonly string[];
}

/** 16 random bytes from Web Crypto, base64-encoded: a fresh nonce for one response. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** The Content-Security-Policy header value for a response whose inline scripts carry `nonce`. */
export function pagePolicy(nonce: string, options: PagePolicyOptions = {}): string {
  const { scriptEval = false, inlineStyles = false, connectSrc = [] } = options;
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${scriptEval ? " 'unsafe-eval'" : ""}`,
    `style-src 'self'${inlineStyles ? " 'unsafe-inline'" : ""}`,
    "img-src 'self' https: data:",
    ["connect-src 'self'", ...connectSrc].join(" "),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
