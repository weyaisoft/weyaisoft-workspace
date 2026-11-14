// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0055 REQ-0057 REQ-0079 REQ-0083 ARC-0004 ARC-0016 IMP-0044
// The proxy's two addresses (ARC-0016, REQ-0083): the target origin it sends every request to, checked once at
// start-up, and the path and query it appends, checked on every request. The upstream URL is joined as text, never
// resolved as a relative URL, so nothing in the request can move it to another host or out of {basePath}.

const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const ENCODED_SLASH = /%2f|%5c/i;

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]" || LOOPBACK_V4.test(hostname);
}

const TARGET_RULE =
  "createAuthProxy: options.target must be an origin (an absolute https URL, or http on localhost, 127.0.0.0/8 or [::1]) with no path, query, fragment, user name or password";

/**
 * The target's origin. The proxy sends the proxy secret there on every request, so plain http is allowed only to a
 * loopback host and anything beyond scheme, host and port is refused rather than dropped: a typing mistake must not
 * send the secret to another machine or to a path the integrator did not mean. The error never quotes the value.
 */
export function targetOrigin(target: unknown): string {
  if (typeof target !== "string") throw new TypeError(TARGET_RULE);
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    throw new TypeError(TARGET_RULE);
  }
  const secure = url.protocol === "https:";
  const local = url.protocol === "http:" && isLoopbackHost(url.hostname);
  // The parser drops an empty query or fragment, so the text is checked for ? and # as well.
  if (
    (!secure && !local) ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== "" ||
    target.includes("?") ||
    target.includes("#")
  ) {
    throw new TypeError(TARGET_RULE);
  }
  return url.origin;
}

/** The query of a serialized URL as written, from its first ? up to any fragment; empty when it has none. */
function queryText(href: string): string {
  const hash = href.indexOf("#");
  const withoutFragment = hash < 0 ? href : href.slice(0, hash);
  const question = withoutFragment.indexOf("?");
  return question < 0 ? "" : withoutFragment.slice(question);
}

/**
 * The request's pathname and query, exactly as the request URL carries them, or null when the path must get 404.
 * The runtime has already parsed the request URL, which resolves . and .. segments (%2e%2e included) and turns \ into
 * / for http and https; the checks below hold for any text that reaches them all the same. Refused:
 *   - a raw pathname that does not start with {basePath}/, so {basePath} alone, another site path and //host/...;
 *   - %2f or %5c in either case, a raw \ and a doubled slash anywhere in the raw pathname;
 *   - a pathname that does not decode, or whose decoded form does not start with {basePath}/ or has a . or .. segment.
 * Anything else is forwarded unchanged, never rewritten; the auth endpoints answer 404 for a path they do not know.
 */
export function upstreamPath(requestUrl: string, basePath: string): string | null {
  let url: URL;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  const raw = url.pathname;
  const prefix = `${basePath}/`;
  if (!raw.startsWith(prefix) || ENCODED_SLASH.test(raw) || raw.includes("\\") || raw.includes("//")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!decoded.startsWith(prefix)) return null;
  for (const segment of decoded.split("/")) {
    if (segment === "." || segment === "..") return null;
  }
  return raw + queryText(url.href);
}
