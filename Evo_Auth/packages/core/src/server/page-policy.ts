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
//
// Each connectSrc entry is checked before any text is made (review 19 section 18 V3): it must be one exact http, https,
// ws or wss origin, so no entry can add a directive, change another one, or allow more than one origin. new URL alone
// is not enough: new URL("https://*.convex.cloud").origin equals its input, so the host is checked as well. A refused
// entry throws a TypeError naming its position and never its value, and no policy is returned.

/** What a framework turns on beyond the production policy. All off when left out. */
export interface PagePolicyOptions {
  /** Add 'unsafe-eval' to script-src (Next.js's development server). */
  readonly scriptEval?: boolean;
  /** Add 'unsafe-inline' to style-src (the styles a development server injects). */
  readonly inlineStyles?: boolean;
  /**
   * Extra connect-src sources, each added after 'self' in the order given, such as a development socket's origin. Each
   * must be an exact http, https, ws or wss origin, as URL.origin writes it; anything else throws a TypeError.
   */
  readonly connectSrc?: readonly string[];
}

/** 16 random bytes from Web Crypto, base64-encoded: a fresh nonce for one response. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

const ORIGIN_SCHEMES = new Set(["https:", "wss:", "http:", "ws:"]);
// A host name of letters, digits, dots and hyphens, or a bracketed IPv6 address as URL writes it.
const HOST = /^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])$/;

/** True when entry is one exact http, https, ws or wss origin, written as URL.origin writes it. */
function isExactOrigin(entry: unknown): entry is string {
  if (typeof entry !== "string") return false;
  let url: URL;
  try {
    url = new URL(entry);
  } catch {
    return false;
  }
  return ORIGIN_SCHEMES.has(url.protocol) && url.origin === entry && HOST.test(url.hostname);
}

/** The checked sources, each entry read once; throws a TypeError naming the first refused entry's position, never its value. */
function checkedSources(connectSrc: unknown): readonly string[] {
  if (!Array.isArray(connectSrc)) throw new TypeError("pagePolicy: connectSrc must be an array of origins");
  const sources: string[] = [];
  for (let index = 0; index < connectSrc.length; index += 1) {
    const entry: unknown = connectSrc[index];
    if (!isExactOrigin(entry)) {
      throw new TypeError(`pagePolicy: connectSrc[${index}] must be an exact http, https, ws or wss origin, such as https://example.com`);
    }
    sources.push(entry);
  }
  return sources;
}

/** The Content-Security-Policy header value for a response whose inline scripts carry `nonce`. */
export function pagePolicy(nonce: string, options: PagePolicyOptions = {}): string {
  const { scriptEval = false, inlineStyles = false, connectSrc = [] } = options;
  const sources = checkedSources(connectSrc);
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${scriptEval ? " 'unsafe-eval'" : ""}`,
    `style-src 'self'${inlineStyles ? " 'unsafe-inline'" : ""}`,
    "img-src 'self' https: data:",
    ["connect-src 'self'", ...sources].join(" "),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
