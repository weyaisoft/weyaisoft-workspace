// SPDX-License-Identifier: MIT
// createEvoAuth (ARC-0158): what a React Router app in framework mode needs, built from the shared config. It adds no
// auth logic: the session is read by core's createGetAuth, the auth endpoints are relayed by core's createAuthProxy
// behind the app's own {basePath}, and an expired token takes core's handshake once. What this file adds is the React
// Router side: the root middleware, the loaders' and actions' reads, the resource route's two exports and the nonce.
//
// Every address this file sends a browser to is absolute, on the origin of config.publicUrl: React Router adds the app's
// basename to a relative Location a loader or action returns, and leaves an absolute one alone. No address is ever built
// from a request header.
//
// Secrets are read on first use, once, and never when createEvoAuth runs: react-router build loads the server modules,
// and a throw at the top level would fail a build that runs without the keys.

import {
  type AuthConfig,
  type AuthProxy,
  type AuthState,
  type GetAuth,
  PAGE_HEADERS,
  type PagePolicyOptions,
  type ProxySecrets,
  type RenderSecrets,
  type SignedInState,
  UNAUTHENTICATED,
  type Unauthenticated,
  createAuthProxy,
  createGetAuth,
  createNonce,
  fromEnv,
  isValidatedConfig,
  pagePolicy,
  signInLocation,
} from "@evo-auth/core";
import { type MiddlewareFunction, type RouterContext, createContext, data, redirect, redirectDocument } from "react-router";

/** The secrets for each role; a role left out is read from process.env with fromEnv on first use. */
export interface EvoAuthSecrets {
  /** For the middleware and the loaders: the object fromEnv(env, "render") returns. */
  readonly render?: RenderSecrets;
  /** For the auth route: the object fromEnv(env, "proxy") returns. */
  readonly proxy?: ProxySecrets;
}

/** The second argument of createEvoAuth. */
export interface EvoAuthOptions {
  /** The origin of the auth endpoints the auth route relays to, as createAuthProxy takes it. */
  readonly target: string;
  readonly secrets?: EvoAuthSecrets;
  /** What core's pagePolicy turns on beyond the production policy, such as inlineStyles under Vite's development server. */
  readonly policy?: PagePolicyOptions;
}

/** The context a loader, an action or the middleware is given: React Router's RouterContextProvider. */
export interface EvoAuthContext {
  get<T>(context: RouterContext<T>): T;
}

/** What requireAuth, readAuth and requireAuthForAction read of a loader's or an action's arguments. */
export interface EvoAuthArgs {
  readonly request: Request;
  /** React Router's normalised URL: no .data suffix and no _routes or index parameter. */
  readonly url: URL;
  readonly context: EvoAuthContext;
}

/** What requireAuthForAction answers: the signed-in state, or the 401 the action returns as it is. */
export type ActionAuthResult =
  | { readonly ok: true; readonly auth: SignedInState }
  | { readonly ok: false; readonly response: ReturnType<typeof data<Unauthenticated>> };

/** What documentSetup gives entry.server: the nonce for this document, and the headers to set when the middleware did not. */
export interface DocumentSetup {
  readonly nonce: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** The loader or the action of the resource route at {basePath}/*. */
export type EvoAuthRouteFunction = (args: { readonly request: Request; readonly context: EvoAuthContext }) => Promise<Response>;

/** What createEvoAuth returns: exactly these nine members. */
export interface EvoAuth {
  /** For the root route's middleware export: the page headers, the handshake 307 for a page load, the state and the nonce. */
  readonly middleware: MiddlewareFunction<Response>;
  /** The context key holding the state the middleware verified: context.get(evo.authContext). */
  readonly authContext: RouterContext<AuthState>;
  /** The loader of app/routes/auth.ts: GET, HEAD and OPTIONS under {basePath}, relayed to the auth endpoints. */
  readonly authLoader: EvoAuthRouteFunction;
  /** The action of app/routes/auth.ts: POST, PUT, PATCH and DELETE under {basePath}, relayed to the auth endpoints. */
  readonly authAction: EvoAuthRouteFunction;
  /**
   * For a page loader only. Signed in: the state. Signed out on a data request whose token has expired: throws
   * redirectDocument to the handshake, which reloads the URL the request named. Otherwise signed out: throws a redirect
   * to the sign-in page with redirect= this page. A loader reached by fetcher.load, and any resource route, uses readAuth
   * instead: the reload would land on the fetcher's URL.
   */
  readonly requireAuth: (args: EvoAuthArgs) => Promise<SignedInState>;
  /** The state, with no redirect: for a panel, a poll, a fetcher's loader or a resource route, which answers its own 401. */
  readonly readAuth: (args: EvoAuthArgs) => Promise<AuthState>;
  /** For an action: the signed-in state, or a 401 holding { ok: false, error: "unauthenticated" } that the action returns. */
  readonly requireAuthForAction: (args: EvoAuthArgs) => Promise<ActionAuthResult>;
  /** For entry.server: this document's nonce, and the page headers when the middleware did not run for the request. */
  readonly documentSetup: (loadContext: EvoAuthContext | undefined) => DocumentSetup;
  /** The context key the app's server fills with the client's socket address, in getLoadContext. It has no default. */
  readonly clientAddressContext: RouterContext<string>;
}

/** Where the one clientAddressContext of the process is kept: a key every copy of this module finds. */
const CLIENT_ADDRESS_KEY: unique symbol = Symbol.for("@evo-auth/react-router.clientAddressContext");

/**
 * The context key the app's server fills with the client's socket address in getLoadContext, the same object as every
 * createEvoAuth's member. It has no default: a server that does not fill it gets proxy_refused from the auth route.
 *
 * One object per process, even when this module is loaded twice. The app's server (server.ts) imports the package from
 * node_modules, while the app's build can hold a copy of its own: React Router's build bundles a package it resolves
 * outside node_modules, as a workspace link is, and Vite's development server loads it through its own module graph. A
 * key made per copy would leave the key server.ts fills unread by the app, so every relay would send an empty address.
 * The first copy to load keeps the key on globalThis under a registered symbol, and every later copy uses it.
 */
export const clientAddressContext: RouterContext<string> = ((globalThis as { [CLIENT_ADDRESS_KEY]?: RouterContext<string> })[CLIENT_ADDRESS_KEY] ??= createContext<string>());

/** The value a context holds for a key, or undefined when it holds none and the key has no default. */
function contextValue<T>(context: EvoAuthContext | undefined, key: RouterContext<T>): T | undefined {
  if (context === undefined || context === null) return undefined;
  try {
    return context.get(key);
  } catch {
    return undefined;
  }
}

/**
 * Whether a path is basePath or under it, compared on the decoded path: each segment is decoded on its own, so
 * /%61uth/handshake is under /auth. A path whose percent-encoding is broken is never under it.
 */
function underBasePath(pathname: string, basePath: string): boolean {
  let decoded: string;
  try {
    decoded = pathname
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
  } catch {
    return false;
  }
  return decoded === basePath || decoded.startsWith(`${basePath}/`);
}

/** The response with these headers set; rebuilt with copies when its own headers cannot be changed. */
function withHeaders(response: Response, headers: Readonly<Record<string, string>>): Response {
  try {
    for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
    return response;
  } catch {
    const copy = new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers });
    for (const [name, value] of Object.entries(headers)) copy.headers.set(name, value);
    return copy;
  }
}

/**
 * Builds the React Router integration. config is the object validateConfig returned. Nothing secret is read here: the
 * render-role and proxy-role secrets are read on first use.
 */
export function createEvoAuth(config: AuthConfig, options: EvoAuthOptions): EvoAuth {
  if (!isValidatedConfig(config)) throw new TypeError("createEvoAuth: config must be the object validateConfig returned");
  if (options === null || typeof options !== "object") {
    throw new TypeError("createEvoAuth: the second argument must be an object such as { target }");
  }
  // Each option is read once, and only that copy is used.
  const { target, secrets, policy } = options;
  if (typeof target !== "string") throw new TypeError("createEvoAuth: target must be the origin of the auth endpoints, as text");
  if (secrets !== undefined && (secrets === null || typeof secrets !== "object")) {
    throw new TypeError("createEvoAuth: secrets must be an object such as { render, proxy }, or left out");
  }
  if (policy !== undefined && (policy === null || typeof policy !== "object")) {
    throw new TypeError("createEvoAuth: policy must be an object such as { inlineStyles }, or left out");
  }
  const renderSecrets = secrets?.render;
  const proxySecrets = secrets?.proxy;
  const policyOptions: PagePolicyOptions = { ...policy };
  const { basePath } = config;
  const origin = new URL(config.publicUrl).origin;

  let readSession: GetAuth | undefined;
  const session = (): GetAuth => (readSession ??= createGetAuth(config, renderSecrets ?? fromEnv(process.env, "render")));
  let relay: AuthProxy<string> | undefined;
  const mount = (): AuthProxy<string> =>
    (relay ??= createAuthProxy<string>(config, { target, clientAddress: (_request, address) => address }, proxySecrets ?? fromEnv(process.env, "proxy")));

  const authContext: RouterContext<AuthState> = createContext<AuthState>();
  const nonceContext: RouterContext<string> = createContext<string>();

  /** A site-relative path as an absolute address on publicUrl's origin; null for anything that would leave it. */
  function absolute(location: string): string | null {
    if (!location.startsWith("/") || location.startsWith("//") || location.startsWith("/\\")) return null;
    let url: URL;
    try {
      url = new URL(location, origin);
    } catch {
      return null;
    }
    return url.origin === origin ? url.href : null;
  }

  /** The address for a redirect this package builds itself, whose path core made. */
  function onSite(location: string): string {
    const address = absolute(location);
    if (address === null) throw new Error("createEvoAuth: a redirect left the site");
    return address;
  }

  /** The request getAuth reads: on React Router's normalised URL, with the raw request's method and headers (F1). */
  const rebuilt = (request: Request, url: URL): Request => new Request(url.href, { method: request.method, headers: request.headers });

  const policyHeaders = (nonce: string): Record<string, string> => ({ ...PAGE_HEADERS, "Content-Security-Policy": pagePolicy(nonce, policyOptions) });

  const middleware: MiddlewareFunction<Response> = async ({ request, url, context }, next) => {
    // The auth endpoints answer their own paths with their own headers.
    if (underBasePath(url.pathname, basePath)) return next();
    const nonce = createNonce();
    const headers = policyHeaders(nonce);
    const auth = await session()(rebuilt(request, url));
    if (auth.state === "handshake") {
      throw new Response(null, { status: auth.status, headers: { ...headers, Location: onSite(auth.location) } });
    }
    context.set(authContext, auth);
    context.set(nonceContext, nonce);
    return withHeaders(await next(), headers);
  };

  /** The state the middleware stored, or a fresh read of the request when it did not run for this route. */
  async function stateOf({ request, url, context }: EvoAuthArgs): Promise<AuthState> {
    return contextValue(context, authContext) ?? session()(rebuilt(request, url));
  }

  async function requireAuth(args: EvoAuthArgs): Promise<SignedInState> {
    const auth = await stateOf(args);
    if (auth.state === "signed-in") return auth;
    // Only when the middleware did not run: a page load whose token has expired.
    if (auth.state === "handshake") throw redirect(onSite(auth.location), auth.status);
    // Set only for a fetch whose uat names a session, never for a page load: reload through the handshake.
    if (auth.handshakeLocation !== null) throw redirectDocument(onSite(auth.handshakeLocation));
    throw redirect(onSite(signInLocation(config, `${args.url.pathname}${args.url.search}`)));
  }

  const readAuth = (args: EvoAuthArgs): Promise<AuthState> => stateOf(args);

  async function requireAuthForAction(args: EvoAuthArgs): Promise<ActionAuthResult> {
    const auth = await stateOf(args);
    if (auth.state === "signed-in") return Object.freeze({ ok: true, auth });
    return Object.freeze({ ok: false, response: data(UNAUTHENTICATED, { status: 401 }) });
  }

  function documentSetup(loadContext: EvoAuthContext | undefined): DocumentSetup {
    const nonce = contextValue(loadContext, nonceContext);
    if (nonce !== undefined) return Object.freeze({ nonce, headers: Object.freeze({}) });
    const fresh = createNonce();
    return Object.freeze({ nonce: fresh, headers: Object.freeze(policyHeaders(fresh)) });
  }

  const relayed: EvoAuthRouteFunction = async ({ request, context }) => {
    // No address in the context (a server without getLoadContext): core's proxy refuses with proxy_refused.
    const response = await mount()(request, contextValue(context, clientAddressContext) ?? "");
    const location = response.headers.get("location");
    if (location === null) return response;
    const address = absolute(location);
    return address === null ? response : withHeaders(response, { Location: address });
  };

  return Object.freeze({
    middleware,
    authContext,
    authLoader: relayed,
    authAction: relayed,
    requireAuth,
    readAuth,
    requireAuthForAction,
    documentSetup,
    clientAddressContext,
  });
}
