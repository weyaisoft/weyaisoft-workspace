// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0055 REQ-0057 REQ-0079 REQ-0083 ARC-0004 ARC-0016 IMP-0044
// What crosses the proxy in each direction (ARC-0016, REQ-0083). Requests: a new header set built from an allowlist,
// with Cookie cut down to the evo cookies. Responses: the upstream's headers without Set-Cookie, hop-by-hop headers
// and, where the runtime decoded the body, Content-Encoding and Content-Length; then each evo Set-Cookie value alone.

/**
 * Request headers forwarded exactly as sent, besides Cookie (cut down): the exact names the auth endpoints read, so a
 * new browser header does not pass unreviewed. Sec-Purpose and Purpose carry the prefetch marker the handshake refuses.
 * Nothing is sent in place of an absent one. Node's fetch always replaces Sec-Fetch-Mode with its own request mode
 * (cors) and adds Accept, User-Agent and Accept-Language when absent, so no endpoint decision reads those, and an
 * absent Sec-Fetch-Dest or Sec-Fetch-Site means the browser sent none.
 */
const FORWARDED_REQUEST_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "origin",
  "content-type",
  "accept",
  "user-agent",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "sec-fetch-user",
  "sec-purpose",
  "purpose",
]);

/**
 * Headers that describe one connection, not the message, never relayed. Most entries are from RFC 9110 section 7.6.1;
 * `proxy-authenticate`, `proxy-authorization` and `trailer` come from the hop-by-hop list of RFC 2616 section 13.5.1
 * (which writes the last one "Trailers"; the field is `Trailer`).
 */
const HOP_BY_HOP: ReadonlySet<string> = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/**
 * The content codings fetch decodes before handing the body over. Node's fetch decodes a Content-Encoding list only
 * when every coding in it, compared case-insensitively after trimming, is one of these; with any other coding (an
 * empty one or identity included) it decodes nothing and hands over the body as sent.
 */
const DECODED_CODINGS: ReadonlySet<string> = new Set(["gzip", "x-gzip", "deflate", "br", "zstd"]);

// Trims ASCII space and tab only, the cookie reader's rule (ARC-0032), so the proxy and the auth endpoints agree on
// what a cookie name is.
function trimSpaceTab(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && (text[start] === " " || text[start] === "\t")) start++;
  while (end > start && (text[end - 1] === " " || text[end - 1] === "\t")) end--;
  return text.slice(start, end);
}

/**
 * The pairs of a Cookie header whose name is an evo cookie name, split and compared as the cookie reader does: on ;,
 * at the first =, names byte for byte after trimming ASCII space and tab. Each pair keeps its text (without the
 * space or tab around it) and its place, duplicates included. Null when there is none.
 */
export function evoCookieHeader(header: string | null, names: ReadonlySet<string>): string | null {
  if (header === null) return null;
  const kept: string[] = [];
  for (const pair of header.split(";")) {
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    if (names.has(trimSpaceTab(pair.slice(0, eq)))) kept.push(trimSpaceTab(pair));
  }
  return kept.length === 0 ? null : kept.join("; ");
}

/**
 * A new header set holding only the allowlisted request headers. Nothing is copied and deleted, so a header the list
 * does not name, Forwarded, X-Forwarded-*, X-Real-IP and a client's own X-Evo-* included, never reaches it.
 * Content-Length, Host and the hop-by-hop headers are left to the runtime.
 */
export function upstreamRequestHeaders(incoming: Headers, cookieNames: ReadonlySet<string>): Headers {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    if (FORWARDED_REQUEST_HEADERS.has(name)) headers.set(name, value);
  }
  const cookie = evoCookieHeader(incoming.get("cookie"), cookieNames);
  if (cookie !== null) headers.set("cookie", cookie);
  return headers;
}

/** True when fetch decoded the body, so the Content-Encoding and Content-Length sent with it no longer describe it. */
export function bodyWasDecoded(contentEncoding: string | null): boolean {
  if (contentEncoding === null) return false;
  return contentEncoding.split(",").every((coding) => DECODED_CODINGS.has(coding.trim().toLowerCase()));
}

/**
 * The response headers to relay. Hop-by-hop headers and any header the upstream's Connection names are dropped.
 * Where fetch decoded the body, Content-Encoding and Content-Length are dropped too, so the browser is not told to
 * decode a body that is already plain or to expect the compressed length; the runtime frames the body itself. A
 * Set-Cookie value is relayed, untouched and on its own, only when the text before its first = is exactly an evo
 * cookie name.
 */
export function relayedResponseHeaders(upstream: Headers, cookieNames: ReadonlySet<string>): Headers {
  const named = new Set(
    (upstream.get("connection") ?? "")
      .split(",")
      .map((token) => token.trim().toLowerCase())
      .filter((token) => token !== ""),
  );
  const decoded = bodyWasDecoded(upstream.get("content-encoding"));
  const headers = new Headers();
  for (const [name, value] of upstream) {
    if (name === "set-cookie" || HOP_BY_HOP.has(name) || named.has(name)) continue;
    if (decoded && (name === "content-encoding" || name === "content-length")) continue;
    headers.append(name, value);
  }
  for (const line of upstream.getSetCookie()) {
    const eq = line.indexOf("=");
    if (eq > 0 && cookieNames.has(line.slice(0, eq))) headers.append("set-cookie", line);
  }
  return headers;
}
