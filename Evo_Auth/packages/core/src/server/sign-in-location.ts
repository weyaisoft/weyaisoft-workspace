// SPDX-License-Identifier: MIT
// The sign-in address a framework helper redirects a signed-out page to (ARC-0155), and the failure a server action
// answers an expired session with. Moved from @evo-auth/nextjs so every framework package builds them the same way.

import type { AuthConfig } from "../config/index.js";
import { loopGuardMarker } from "../cookies/index.js";
import { validateRedirect } from "../redirect/index.js";

/** The failure an action answers when its session check finds no signed-in state. */
export interface Unauthenticated {
  readonly ok: false;
  readonly error: "unauthenticated";
}

/** The one frozen value of Unauthenticated: compare with isUnauthenticated in @evo-auth/react, not by identity. */
export const UNAUTHENTICATED: Unauthenticated = Object.freeze({ ok: false, error: "unauthenticated" });

// Only the path and query of a base are ever read back, to tell a relative signInUrl from an absolute one.
const PLACEHOLDER_ORIGIN = "http://evo-auth.invalid";

/** One query name decoded as a form component; null when its percent-encoding is broken. */
function decodeComponent(text: string): string | null {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return null;
  }
}

/** The search (leading ?, or "" when nothing is left) without any parameter named `name`; null when it has none. */
function withoutParam(search: string, name: string): string | null {
  if (search === "" || search === "?") return null;
  const pieces = search.slice(1).split("&");
  const kept = pieces.filter((piece) => {
    const eq = piece.indexOf("=");
    return decodeComponent(eq < 0 ? piece : piece.slice(0, eq)) !== name;
  });
  if (kept.length === pieces.length) return null;
  return kept.length === 0 ? "" : `?${kept.join("&")}`;
}

/**
 * config.signInUrl with redirect= set to `pathAndQuery`, the page asked for: the loop-guard marker is removed from it,
 * and it is kept only when the redirect rule (relative paths only) accepts it; otherwise signInUrl is returned with no
 * redirect=. `pathAndQuery` is a site-relative path and query, or null when the page asked for is not known. A relative
 * signInUrl comes back as path, query and fragment; an absolute one as a full address. The parameter goes in the query
 * through the URL API, so a fragment in signInUrl cannot take it.
 */
export function signInLocation(config: AuthConfig, pathAndQuery: string | null): string {
  let target: string | null = null;
  if (pathAndQuery !== null) {
    const query = pathAndQuery.indexOf("?");
    const pathname = query < 0 ? pathAndQuery : pathAndQuery.slice(0, query);
    const search = query < 0 ? "" : pathAndQuery.slice(query);
    target = pathname + (withoutParam(search, loopGuardMarker(config).name) ?? search);
    if (validateRedirect(target, { config, relativeOnly: true }).fellBack) target = null;
  }
  const absolute = !config.signInUrl.startsWith("/");
  const location = new URL(config.signInUrl, PLACEHOLDER_ORIGIN);
  if (target !== null) location.searchParams.set("redirect", target);
  return absolute ? location.href : `${location.pathname}${location.search}${location.hash}`;
}
