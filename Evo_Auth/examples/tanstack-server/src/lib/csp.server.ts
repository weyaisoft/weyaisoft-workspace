// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0078 BRN-0079 BRN-0082 BRN-0083 BRN-0084 BRN-0094 BRN-0095 BRN-0096 REQ-0117 REQ-0118 REQ-0120 REQ-0122 ARC-0068 IMP-0079
// The per-response nonce and the Content-Security-Policy that names it. Start's server render adds inline scripts to
// every page; the router stamps each with the nonce it is given, so script-src allows the nonce and the app's own files
// and nothing inline otherwise. Server only (the .server suffix).
//
// The production policy, the one to ship:
//   default-src 'self'                anything not listed below comes from the app's own origin only;
//   script-src 'self' 'nonce-…'       the app's bundled scripts, and inline scripts carrying this response's nonce;
//   style-src 'self'                  the app's own stylesheets, @evo-auth/react/styles.css included; no inline style;
//   img-src 'self' https: data:       the app's images, avatars, which come from the provider over https, and the
//                                     providers' button logos, which are data: images;
//   connect-src 'self'                the app's own origin only: the /auth proxy and server functions. The browser
//                                     never talks to the Evo Auth server directly;
//   object-src 'none'                 no plugin content;
//   base-uri 'none'                   no <base> element can move where relative script URLs load from;
//   form-action 'self'                a form on these pages can submit only to the app's own origin. No page posts a
//                                     form: sign-in is a top-level navigation and the account actions use fetch;
//   frame-ancestors 'none'            no other site can frame the pages, so account actions cannot be clickjacked.
// The development server allows inline styles as well, and nothing else: Vite's dev client injects <style> elements
// that arrive without the nonce. What decides it is import.meta.hot, which Vite defines only in a module its
// development server compiles: every build compiles this module without it, and vite preview serves that build
// unchanged.

/** 16 random bytes from Web Crypto, base64-encoded: a fresh nonce for one response. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

function productionPolicy(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self'",
    "img-src 'self' https: data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** The development server's policy: the production one, plus the inline styles Vite's dev client injects. */
function developmentPolicy(nonce: string): string {
  return productionPolicy(nonce).replace("style-src 'self'", "style-src 'self' 'unsafe-inline'");
}

/** The Content-Security-Policy header value for a response whose inline scripts carry nonce. */
export function contentSecurityPolicy(nonce: string): string {
  return import.meta.hot ? developmentPolicy(nonce) : productionPolicy(nonce);
}
