// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0031 REQ-0043 REQ-0047 REQ-0080 ARC-0021 IMP-0021
// The server-rendering helper of ARC-0021 (REQ-0031, REQ-0043, REQ-0047, REQ-0080). The app makes it once with
// createGetAuth(config, fromEnv(env, "render")) and calls getAuth(request) for every page request. getAuth decides
// whether the page renders signed in, signed out, or sends the browser to the handshake. It holds only the public
// keys, mints nothing and rotates nothing. The refresh cookie's Path keeps it off page routes; getAuth never reads,
// returns or forwards a refresh value even when one arrives.
//
// With organisations on, the signed-in state also carries the active organisation from the token's o claim, its
// permissions worked out from the role through this config's organizations.roles (ARC-0088); hasPermission answers
// from it. A claim is up to one access-token lifetime old: server code that must not trust that reads storage through
// the server API instead. Evo Auth's own routes never decide from the claim.

import { type AuthConfig, isValidatedConfig } from "../config/index.js";
import { createCookies, loopGuardMarker, parseUat } from "../cookies/index.js";
import { PUBLIC_KEYS_VARIABLE, publicSetOf } from "../keys/set.js";
import type { Logger } from "../log/index.js";
import { validateRedirect } from "../redirect/index.js";
import { type RenderSecrets, SecretsError, isRenderSecrets } from "../secrets/index.js";
import { type AccessTokenClaims, createAccessTokenVerifier } from "../tokens/index.js";
import type { OrganizationClaim } from "../tokens/claims.js";

/** The headers the app sets on every page response, whatever the state, before any early exit (REQ-0047). */
export interface PageHeaders {
  readonly "Cache-Control": "private, no-store";
  readonly Vary: "Cookie";
}

export const PAGE_HEADERS: PageHeaders = Object.freeze({ "Cache-Control": "private, no-store", Vary: "Cookie" });

/** The signed-in user, from the verified access token's claims only. picture is null when the token has none. */
export interface AuthUser {
  readonly id: string;
  readonly name: string;
  readonly picture: string | null;
}

/**
 * The active organisation, from the access token's o claim (ARC-0083, ARC-0088): its id and slug, the member's role key
 * and the permissions that role holds in the config doing the reading. A role the config does not list holds none.
 */
export interface AuthOrganization {
  readonly id: string;
  readonly slug: string;
  readonly role: string;
  readonly permissions: readonly string[];
}

/** A session cookie that verified: the page renders signed in with the token getAuth already verified. */
export interface SignedInState {
  readonly state: "signed-in";
  readonly headers: PageHeaders;
  readonly accessToken: string;
  /** When the access token expires: its exp claim times 1000, in milliseconds since the epoch. */
  readonly expiresAt: number;
  readonly user: AuthUser;
  /** The active organisation, or null while organisations are off or the session has none. */
  readonly organization: AuthOrganization | null;
  /**
   * When the person last confirmed their identity, from the token's vat claim times 1000, in milliseconds since the
   * epoch; null for a session never verified. requireRecentVerification reads it (ARC-0121).
   */
  readonly verifiedAt: number | null;
}

/**
 * True when the holder's active organisation gives `permission` (a feature:action name or a system permission), compared
 * exactly; false with no organisation, no holder or a permission that is not a string. The holder is getAuth's signed-in
 * state or the identity getEvoIdentity returns on Convex (ARC-0088).
 */
export function hasPermission(holder: { readonly organization: AuthOrganization | null } | null | undefined, permission: string): boolean {
  if (holder === null || holder === undefined || typeof permission !== "string") return false;
  const organization = holder.organization;
  return organization !== null && organization !== undefined && organization.permissions.includes(permission);
}

/**
 * The organisation object for an o claim under `config`: null while organisations are off or with no claim; otherwise
 * the claim's id, slug and role with the permissions organizations.roles gives that role, none for a role it does not
 * list. Own keys only, so no inherited name reads as a role.
 */
function organizationOf(claim: OrganizationClaim | undefined, config: AuthConfig): AuthOrganization | null {
  if (claim === undefined || !config.organizations.enabled) return null;
  const { roles } = config.organizations;
  const permissions = Object.hasOwn(roles, claim.rol) ? [...(roles[claim.rol]?.permissions ?? [])] : [];
  return Object.freeze({ id: claim.id, slug: claim.slg, role: claim.rol, permissions: Object.freeze(permissions) });
}

/**
 * The page renders signed out. reason is "origin" when a verified session cookie came on a method other than GET or
 * HEAD from a page that is not allowed to use it, and null otherwise. It never says why a token failed to verify.
 */
export interface SignedOutState {
  readonly state: "signed-out";
  readonly headers: PageHeaders;
  readonly reason: "origin" | null;
  /**
   * Where the handshake would send a request that is not a page load: set only for an unmarked GET that is neither a
   * document request nor a prefetch, whose uat names a session and whose path and query the handshake accepts, such as
   * a framework's fetch of a page during a client-side navigation. It is the location HandshakeState would carry; a
   * framework helper may redirect there, since getAuth itself never answers handshake for such a request. Null for
   * every other signed-out answer.
   */
  readonly handshakeLocation: string | null;
}

/** The app answers with a 307 to location, the handshake on {basePath}, which rotates and comes back once. */
export interface HandshakeState {
  readonly state: "handshake";
  readonly headers: PageHeaders;
  readonly status: 307;
  /** {basePath}/handshake?redirect=<this request's path and query, marker removed>, relative to the site. */
  readonly location: string;
}

/** What getAuth returns: switch on state. */
export type AuthState = SignedInState | SignedOutState | HandshakeState;

/** The function createGetAuth returns. */
export type GetAuth = (request: Request) => Promise<AuthState>;

/** The optional third argument of createGetAuth, the same shape as createAuth's and createAuthProxy's. */
export interface GetAuthExtras {
  /** Accepted for the shared factory shape; getAuth has no log event. */
  readonly logger?: Logger;
}

const CONFIG_REFUSED = "createGetAuth: config must be the object validateConfig returned";

const SIGNED_OUT: SignedOutState = Object.freeze({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: null });
const SIGNED_OUT_ORIGIN: SignedOutState = Object.freeze({ state: "signed-out", headers: PAGE_HEADERS, reason: "origin", handshakeLocation: null });

/** Checks the optional third argument; the logger is kept for the factory shape and has nothing to log. */
function checkExtras(extras: unknown): void {
  if (extras === undefined) return;
  if (extras === null || typeof extras !== "object") {
    throw new TypeError("createGetAuth: the third argument must be an object such as { logger }");
  }
  const { logger } = extras as { readonly logger?: unknown };
  if (logger !== undefined && typeof logger !== "function") {
    throw new TypeError("createGetAuth: extras.logger must be a function");
  }
}

/** A document request: Sec-Fetch-Dest document, or with no Sec-Fetch header at all an Accept listing text/html. */
function isDocument(headers: Headers): boolean {
  const dest = headers.get("sec-fetch-dest");
  if (dest !== null) return dest === "document";
  for (const name of headers.keys()) if (name.startsWith("sec-fetch-")) return false;
  const accept = headers.get("accept");
  if (accept === null) return false;
  return accept.split(",").some((range) => (range.split(";")[0] as string).trim().toLowerCase() === "text/html");
}

/** A prefetch: a Sec-Purpose or Purpose header whose value contains prefetch, in any case. */
function isPrefetch(headers: Headers): boolean {
  for (const name of ["sec-purpose", "purpose"]) {
    if (headers.get(name)?.toLowerCase().includes("prefetch")) return true;
  }
  return false;
}

/** One query name or value decoded as a form component; null when its percent-encoding is broken. */
function decodeComponent(text: string): string | null {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return null;
  }
}

/**
 * Builds getAuth from the shared config, the render-role secrets and the optional { logger }. Every check runs here,
 * once, in this order: config is an object validateConfig returned (one generic error, before any member of it is
 * read); secrets is the render-role object fromEnv made (a SecretsError naming EVO_AUTH_PUBLIC_KEYS and no value);
 * the optional third argument. The verifier is made once from the public set.
 */
export function createGetAuth(config: AuthConfig, secrets: RenderSecrets, extras?: GetAuthExtras): GetAuth {
  if (!isValidatedConfig(config)) throw new TypeError(CONFIG_REFUSED);
  if (!isRenderSecrets(secrets)) {
    throw new SecretsError([
      { variable: PUBLIC_KEYS_VARIABLE, problem: 'createGetAuth needs the object fromEnv(env, "render") returns' },
    ]);
  }
  checkExtras(extras);

  const verifier = createAccessTokenVerifier(config, publicSetOf(secrets));
  const jar = createCookies(config);
  const allowedOrigins: ReadonlySet<string> = new Set(config.allowedOrigins);
  const handshakePath = `${config.basePath}/handshake`;
  // The loop-guard marker the handshake sets on its redirect back (ARC-0027): {prefix}_hs=1.
  const marker = loopGuardMarker(config);

  /**
   * For a method other than GET or HEAD a verified session cookie counts only when Origin is exactly one of
   * allowedOrigins, or when no Origin is sent and Sec-Fetch-Site is same-origin (REQ-0031). An Origin of null is
   * never allowed.
   */
  function originAllowed(method: string, headers: Headers): boolean {
    if (method === "GET" || method === "HEAD") return true;
    const origin = headers.get("origin");
    if (origin !== null) return origin !== "null" && allowedOrigins.has(origin);
    return headers.get("sec-fetch-site") === "same-origin";
  }

  /**
   * The query with every {prefix}_hs parameter removed and the rest kept in order exactly as sent, with its leading
   * ?; or null when the request carries the marker, a {prefix}_hs parameter whose value is 1 (REQ-0080).
   */
  function queryWithoutMarker(search: string): string | null {
    if (search === "") return "";
    const kept: string[] = [];
    for (const piece of search.slice(1).split("&")) {
      const eq = piece.indexOf("=");
      const name = decodeComponent(eq < 0 ? piece : piece.slice(0, eq));
      if (name !== marker.name) {
        kept.push(piece);
        continue;
      }
      if (eq >= 0 && decodeComponent(piece.slice(eq + 1)) === marker.value) return null;
    }
    return kept.length === 0 ? "" : `?${kept.join("&")}`;
  }

  /**
   * The handshake location for this request, or null when the request must render signed out instead: it carries the
   * marker, or its path and query are a redirect the handshake would refuse (ARC-0033, relative paths only). Only the
   * request URL's own path and query are used: never the Host header, an X-Forwarded-* header or a referrer.
   */
  function handshakeLocation(requestUrl: string): string | null {
    const url = new URL(requestUrl);
    const query = queryWithoutMarker(url.search);
    if (query === null) return null;
    const target = url.pathname + query;
    if (validateRedirect(target, { config, relativeOnly: true }).fellBack) return null;
    return `${handshakePath}?${new URLSearchParams({ redirect: target }).toString()}`;
  }

  function signedIn(accessToken: string, claims: AccessTokenClaims): SignedInState {
    const user: AuthUser = Object.freeze({ id: claims.sub, name: claims.name, picture: claims.picture ?? null });
    const organization = organizationOf(claims.o, config);
    const verifiedAt = claims.vat === undefined ? null : claims.vat * 1000;
    return Object.freeze({ state: "signed-in", headers: PAGE_HEADERS, accessToken, expiresAt: claims.exp * 1000, user, organization, verifiedAt });
  }

  return async function getAuth(request: Request): Promise<AuthState> {
    if (!(request instanceof Request)) throw new TypeError("getAuth: request must be a standard Request");
    const { headers, method } = request;
    const cookies = jar.read(headers.get("cookie"));

    // A session cookie that verifies is signed in, subject to the method rule. A key that will not import makes
    // verifyAccessToken throw: a configuration fault, so it surfaces and is never read as signed out. A token that
    // fails verification for any reason it carries itself falls through to the uat rule.
    if (cookies.session !== null) {
      const result = await verifier.verifyAccessToken(cookies.session);
      if (result.ok) return originAllowed(method, headers) ? signedIn(cookies.session, result.claims) : SIGNED_OUT_ORIGIN;
    }

    // No verified session: the handshake only for an unmarked GET document request, not a prefetch, whose uat the
    // cookie module's one parser accepts (ARC-0032). A HEAD, a prefetch, a non-document request such as a server
    // function call, and a uat that is 0, missing or malformed, 0.{sessionId} included, render signed out (REQ-0043).
    // An unmarked GET that is not a document request and not a prefetch renders signed out too, carrying the location
    // the handshake would have had, so a framework that fetches pages during client-side navigation can send the
    // browser there itself (ARC-0150).
    if (parseUat(cookies.uat) === null || method !== "GET" || isPrefetch(headers)) return SIGNED_OUT;
    const location = handshakeLocation(request.url);
    if (location === null) return SIGNED_OUT;
    if (!isDocument(headers)) return Object.freeze({ state: "signed-out", headers: PAGE_HEADERS, reason: null, handshakeLocation: location });
    return Object.freeze({ state: "handshake", headers: PAGE_HEADERS, status: 307, location });
  };
}
