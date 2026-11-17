// SPDX-License-Identifier: MIT
// createEvoAuth (ARC-0148, ARC-0149): the six things a Next.js App Router app needs, built from the shared config. It
// adds no auth logic: the session is read by core's createGetAuth, the auth endpoints are relayed by core's
// createAuthProxy behind the app's own {basePath}, and an expired token takes core's handshake once. What this file adds
// is the Next.js side: the proxy file's function, the route handlers, and the request a page's read is built from.
//
// The proxy overwrites two request headers on every request it matches, whatever the client sent: x-evo-url, the
// request URL's path and query, and x-nonce, this response's nonce. Neither carries auth state. They are overwritten
// only on matched requests, so a prefetch, an excluded path or an edited matcher can reach a page with a client-set
// value; that is why they are trusted only as a path and query, only for the requester's own response, and why every
// page, route handler and action reads the session itself from the cookies through getAuth.
//
// Secrets are read on first use, once, and never when createEvoAuth runs: next build loads route modules to collect
// page data, and a throw at the top level would fail a build that runs without the keys.

import {
  type AuthConfig,
  type AuthProxy,
  type AuthState,
  type ClientAddress,
  type GetAuth,
  PAGE_HEADERS,
  type ProxySecrets,
  type RenderSecrets,
  type SignedInState,
  type SignedOutState,
  UNAUTHENTICATED,
  createAuthProxy,
  createGetAuth,
  createNonce,
  fromEnv,
  isValidatedConfig,
  pagePolicy,
  signInLocation,
} from "@evo-auth/core";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse, connection } from "next/server";
import { cache } from "react";

/** The secrets for each role; a role left out is read from process.env with fromEnv on first use. */
export interface EvoAuthSecrets {
  /** For getAuth: the object fromEnv(env, "render") returns. */
  readonly render?: RenderSecrets;
  /** For the route handlers: the object fromEnv(env, "proxy") returns. */
  readonly proxy?: ProxySecrets;
}

/** The second argument of createEvoAuth. */
export interface EvoAuthOptions {
  /** The origin of the auth endpoints the route handlers relay to, as createAuthProxy takes it. */
  readonly target: string;
  /** The client's address for a request reaching the route handlers. It has no default: docs/nextjs.md gives the recipes. */
  readonly clientAddress: ClientAddress<undefined>;
  readonly secrets?: EvoAuthSecrets;
  /**
   * Other origins the browser may connect to, such as a Convex deployment's https and wss origins. Each follows 'self' in
   * the page policy's connect-src, and each must be one exact http, https, ws or wss origin: anything else throws a
   * TypeError here, when createEvoAuth runs. Left out, or empty, the policy is connect-src 'self' alone.
   */
  readonly policy?: { readonly connectSrc?: readonly string[] };
}

/** What requireAuthForAction answers: the signed-in state, or the failure the action returns to its caller as it is. */
export type ActionAuthResult = { readonly ok: true; readonly auth: SignedInState } | { readonly ok: false; readonly error: "unauthenticated" };

/** One route handler: Next.js calls it with the request first. */
export type EvoAuthRouteHandler = (request: Request) => Promise<Response>;

/** The handlers app/auth/[...path]/route.ts re-exports: one mount of the auth proxy for every method. */
export interface EvoAuthRouteHandlers {
  readonly GET: EvoAuthRouteHandler;
  readonly HEAD: EvoAuthRouteHandler;
  readonly POST: EvoAuthRouteHandler;
  readonly PUT: EvoAuthRouteHandler;
  readonly PATCH: EvoAuthRouteHandler;
  readonly DELETE: EvoAuthRouteHandler;
  readonly OPTIONS: EvoAuthRouteHandler;
}

/** What createEvoAuth returns: exactly these six members. */
export interface EvoAuth {
  /** The function proxy.ts exports: page headers, the handshake 307 for a page load, the nonce policy, x-evo-url and x-nonce. */
  readonly proxy: (request: Request) => Promise<Response>;
  readonly routeHandlers: EvoAuthRouteHandlers;
  /** The session. With the route handler's own request it reads that; with none it reads this request's headers, once per request. */
  readonly getAuth: (request?: Request) => Promise<AuthState>;
  /** The signed-in state, or a redirect: to the handshake when the token has expired, otherwise to the sign-in page. */
  readonly requireAuth: (request?: Request) => Promise<SignedInState>;
  /** For a server action: the signed-in state or { ok: false, error: "unauthenticated" }. It never redirects or throws for it. */
  readonly requireAuthForAction: () => Promise<ActionAuthResult>;
  /** This response's nonce, for a script of the app's own, or null where the proxy did not run. */
  readonly nonce: () => Promise<string | null>;
}

/** The request headers the proxy overwrites. */
const URL_HEADER = "x-evo-url";
const NONCE_HEADER = "x-nonce";

// The origin a page's request is built on. Its value is never read back: core uses only the path and query of a
// request's URL, and the method rule reads the Origin header, never the URL.
const PLACEHOLDER_ORIGIN = "http://evo-auth.invalid";
// The path a page's request is built on when x-evo-url is missing. Both handshake paths are then turned into signed out.
const NO_URL_PATH = "/";

// Copied from the page's headers onto the request getAuth reads: a read (GET) carries what tells core a page load from a
// fetch and a prefetch; a write (POST, when an Origin header is present) carries what its origin rule reads.
const READ_HEADERS = ["sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site", "sec-fetch-user", "accept", "purpose", "sec-purpose"];
const WRITE_HEADERS = ["origin", "sec-fetch-site"];

/** A header value as a site-relative path and query; null when it is missing or does not parse. Any origin is dropped. */
function pathOf(value: string | null): string | null {
  if (value === null || value === "") return null;
  let url: URL;
  try {
    url = new URL(value, PLACEHOLDER_ORIGIN);
  } catch {
    return null;
  }
  return url.pathname + url.search;
}

/** The state with both handshake paths turned into signed out, for a request built without x-evo-url. */
function withoutHandshake(auth: AuthState): AuthState {
  if (auth.state === "signed-in") return auth;
  if (auth.state === "signed-out" && auth.handshakeLocation === null) return auth;
  const signedOut: SignedOutState = { state: "signed-out", headers: auth.headers, reason: null, handshakeLocation: null };
  return Object.freeze(signedOut);
}

/**
 * Builds the Next.js integration. config is the object validateConfig returned. Nothing secret is read here: the
 * render-role and proxy-role secrets are read on first use (getAuth and the proxy, the route handlers).
 */
export function createEvoAuth(config: AuthConfig, options: EvoAuthOptions): EvoAuth {
  if (!isValidatedConfig(config)) throw new TypeError("createEvoAuth: config must be the object validateConfig returned");
  if (options === null || typeof options !== "object") {
    throw new TypeError("createEvoAuth: the second argument must be an object such as { target, clientAddress }");
  }
  // Each option is read once, and only that copy is used.
  const { target, clientAddress, secrets, policy } = options;
  if (typeof target !== "string") throw new TypeError("createEvoAuth: target must be the origin of the auth endpoints, as text");
  if (typeof clientAddress !== "function") throw new TypeError("createEvoAuth: clientAddress must be a function; docs/nextjs.md gives the recipes");
  if (secrets !== undefined && (secrets === null || typeof secrets !== "object")) {
    throw new TypeError("createEvoAuth: secrets must be an object such as { render, proxy }, or left out");
  }
  // policy takes connectSrc and nothing else (review 19 section 18 V2): scriptEval and inlineStyles stay this package's,
  // set from NODE_ENV, so an app cannot loosen script-src or style-src in production through it.
  if (policy !== undefined && (policy === null || typeof policy !== "object" || Array.isArray(policy))) {
    throw new TypeError("createEvoAuth: policy must be an object such as { connectSrc }, or left out");
  }
  if (policy !== undefined && Reflect.ownKeys(policy).some((key) => key !== "connectSrc")) {
    throw new TypeError("createEvoAuth: policy takes connectSrc and nothing else");
  }
  // Read once and copied, then checked by core's pagePolicy now, so a bad source fails next build and start-up rather
  // than the first request. Each request's policy is built from this frozen copy.
  const listed: unknown = policy === undefined ? undefined : policy.connectSrc;
  // Anything but an array reaches pagePolicy as it came, and pagePolicy refuses it.
  const connectSrc = (listed === undefined ? Object.freeze([]) : Array.isArray(listed) ? Object.freeze([...listed]) : listed) as readonly string[];
  pagePolicy(createNonce(), { connectSrc });
  const renderSecrets = secrets?.render;
  const proxySecrets = secrets?.proxy;
  const { basePath } = config;

  let readSession: GetAuth | undefined;
  const session = (): GetAuth => (readSession ??= createGetAuth(config, renderSecrets ?? fromEnv(process.env, "render")));
  let relay: AuthProxy<undefined> | undefined;
  const mount = (): AuthProxy<undefined> => (relay ??= createAuthProxy<undefined>(config, { target, clientAddress }, proxySecrets ?? fromEnv(process.env, "proxy")));

  const handle: EvoAuthRouteHandler = async (request) => mount()(request, undefined);
  const routeHandlers: EvoAuthRouteHandlers = Object.freeze({ GET: handle, HEAD: handle, POST: handle, PUT: handle, PATCH: handle, DELETE: handle, OPTIONS: handle });

  async function proxy(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // The auth endpoints answer their own paths with their own headers, whatever the matcher says.
    if (url.pathname === basePath || url.pathname.startsWith(`${basePath}/`)) return NextResponse.next();

    const nonce = createNonce();
    // next dev needs 'unsafe-eval' for its scripts and 'unsafe-inline' for the styles it injects; only then are they added.
    const development = process.env.NODE_ENV === "development";
    // One string, set on the forwarded request, the response and the handshake 307 alike.
    const pageCsp = pagePolicy(nonce, { scriptEval: development, inlineStyles: development, connectSrc });
    const forwarded = new Headers(request.headers);
    forwarded.set(URL_HEADER, url.pathname + url.search);
    forwarded.set(NONCE_HEADER, nonce);
    forwarded.set("content-security-policy", pageCsp);

    const auth = await session()(request);
    if (auth.state === "handshake") {
      // Next.js turns a same-host absolute Location back into a relative one; the path and query are core's.
      const response = NextResponse.redirect(new URL(auth.location, url), auth.status);
      for (const [name, value] of Object.entries(PAGE_HEADERS)) response.headers.set(name, value);
      response.headers.set("content-security-policy", pageCsp);
      return response;
    }
    const response = NextResponse.next({ request: { headers: forwarded } });
    for (const [name, value] of Object.entries(PAGE_HEADERS)) response.headers.set(name, value);
    response.headers.set("content-security-policy", pageCsp);
    return response;
  }

  // Once per request: React's cache keys it to the request a server render or a server function is serving.
  const fromHeaders = cache(async (): Promise<AuthState> => {
    // Only for a real request: under cacheComponents, Next.js also renders a page to prerender it and, for a runtime
    // prefetch, with the cookies but no request; connection() never resolves there, so the session is never read into a
    // prerendered or prefetched page, and core's expiry check never reads the clock there. Without cacheComponents it
    // marks the page dynamic, as headers() already does.
    await connection();
    const incoming = await headers();
    const path = pathOf(incoming.get(URL_HEADER));
    const built = new Headers();
    const cookie = incoming.get("cookie");
    if (cookie !== null) built.set("cookie", cookie);
    // Browsers send Origin on every POST and never on a same-origin GET: a request with one is read as a write, so core's
    // origin rule applies to it even when the caller did not pass its request.
    const write = incoming.get("origin") !== null;
    for (const name of write ? WRITE_HEADERS : READ_HEADERS) {
      const value = incoming.get(name);
      if (value !== null) built.set(name, value);
    }
    const auth = await session()(new Request(`${PLACEHOLDER_ORIGIN}${path ?? NO_URL_PATH}`, { method: write ? "POST" : "GET", headers: built }));
    return path === null ? withoutHandshake(auth) : auth;
  });

  function getAuth(request?: Request): Promise<AuthState> {
    return request === undefined ? fromHeaders() : session()(request);
  }

  /** The sign-in address with redirect= set to the page asked for (core's signInLocation). */
  async function signInAddress(request: Request | undefined): Promise<string> {
    const asked = request === undefined ? pathOf((await headers()).get(URL_HEADER)) : pathOf(request.url);
    return signInLocation(config, asked);
  }

  async function requireAuth(request?: Request): Promise<SignedInState> {
    const auth = await getAuth(request);
    if (auth.state === "signed-in") return auth;
    // redirect() throws Next.js's own control-flow error; nothing here catches it.
    if (auth.state === "handshake") redirect(auth.location);
    if (auth.handshakeLocation !== null) redirect(auth.handshakeLocation);
    redirect(await signInAddress(request));
  }

  async function requireAuthForAction(): Promise<ActionAuthResult> {
    const auth = await getAuth();
    return auth.state === "signed-in" ? Object.freeze({ ok: true, auth }) : UNAUTHENTICATED;
  }

  async function nonce(): Promise<string | null> {
    return (await headers()).get(NONCE_HEADER);
  }

  return Object.freeze({ proxy, routeHandlers, getAuth, requireAuth, requireAuthForAction, nonce });
}
