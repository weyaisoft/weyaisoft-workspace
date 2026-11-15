// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0032 REQ-0055 REQ-0057 REQ-0079 REQ-0083 ARC-0004 ARC-0016 IMP-0044
// The first-party proxy helper of ARC-0016 (REQ-0032, REQ-0083). The app mounts the function createAuthProxy returns
// on {basePath}/*; it relays each request to the auth endpoints at target with the client address and the proxy
// secret, so the auth cookies stay first-party to the app. It decides which client address the rate limiter sees and
// holds the proxy secret, so it trusts nothing in the request and nothing in the upstream's response:
//   - the upstream URL is the target's origin plus the request's own path and query, checked against {basePath};
//   - request headers come from an allowlist, and the proxy sets X-Evo-Client-IP and X-Evo-Proxy-Secret itself;
//   - the client address comes only from the integrator's clientAddress function and must be one IP literal;
//   - only Set-Cookie values for the evo cookie names come back.
// It logs event names only (ARC-0026): never a header, cookie, address, secret, target or body.

import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER } from "../address/index.js";
import { parseIpLiteral } from "../address/literal.js";
import { type AuthConfig, isValidatedConfig } from "../config/index.js";
import { createCookies } from "../cookies/index.js";
import { base64urlEncode } from "../crypto/encoding.js";
import { AuthError, type ErrorCode, renderAuthError } from "../errors/index.js";
import { type Logger, createLogger } from "../log/index.js";
import { type ProxySecrets, SecretsError, isProxySecrets } from "../secrets/index.js";
import { relayedResponseHeaders, upstreamRequestHeaders } from "./headers.js";
import { targetOrigin, upstreamPath } from "./path.js";

/**
 * Returns the client's address for a request: one IPv4 or IPv6 literal, as text. context is the second argument the
 * host passed to the mounted function, handed over untouched (Deno, Bun and Hono keep the peer address there). The
 * docs give a recipe per host; core has none, because a Fetch Request carries no peer address.
 */
export type ClientAddress<C = unknown> = (request: Request, context: C) => string | Promise<string>;

/** The second argument of createAuthProxy. Both members are required and have no default. */
export interface AuthProxyOptions<C = unknown> {
  /** The origin of the auth endpoints: https, or http on a loopback host. Never derived from publicUrl. */
  readonly target: string;
  readonly clientAddress: ClientAddress<C>;
}

/** The optional fourth argument of createAuthProxy. */
export interface AuthProxyExtras {
  /** Receives event names and reason codes only (ARC-0026). Console by default. */
  readonly logger?: Logger;
}

/** The function the app mounts on {basePath}/*. */
export type AuthProxy<C = unknown> = (request: Request, context: C) => Promise<Response>;

const CONFIG_REFUSED = "createAuthProxy: config must be the object validateConfig returned";

/** Statuses whose response has no body; a body sent with one is not relayed. */
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);

const EVENT_CLIENT_ADDRESS_REFUSED = "proxy.client_address_refused";
const EVENT_UPSTREAM_UNAVAILABLE = "proxy.upstream_unavailable";
const EVENT_REQUEST_ABORTED = "proxy.request_aborted";
const EVENT_FAILED = "proxy.failed";

/** The logger to use: the given one behind createLogger's checks, so it sees checked names and cannot throw out. */
function readLogger(extras: unknown): Logger {
  if (extras === undefined) return createLogger();
  if (extras === null || typeof extras !== "object") {
    throw new TypeError("createAuthProxy: the fourth argument must be an object such as { logger }");
  }
  const { logger } = extras as { readonly logger?: unknown };
  if (logger === undefined) return createLogger();
  if (typeof logger !== "function") throw new TypeError("createAuthProxy: extras.logger must be a function");
  return createLogger(logger as Logger);
}

/**
 * Builds the proxy. Every check runs here, at start-up, never at the first request, in this order: config is an
 * object validateConfig returned (one generic error, before any member of it is read); secrets is the proxy-role
 * object fromEnv made, which holds the proxy secret (a SecretsError naming EVO_AUTH_PROXY_SECRET); clientAddress is a
 * function (a TypeError); target is an origin as targetOrigin describes (a TypeError that never quotes it); and the
 * optional logger. Each option is read once, and only that copy is checked and used.
 */
export function createAuthProxy<C = unknown>(
  config: AuthConfig,
  options: AuthProxyOptions<C>,
  secrets: ProxySecrets,
  extras?: AuthProxyExtras,
): AuthProxy<C> {
  if (!isValidatedConfig(config)) throw new TypeError(CONFIG_REFUSED);
  if (!isProxySecrets(secrets)) {
    throw new SecretsError([
      { variable: "EVO_AUTH_PROXY_SECRET", problem: 'createAuthProxy needs the object fromEnv(env, "proxy") returns' },
    ]);
  }
  if (options === null || typeof options !== "object") {
    throw new TypeError("createAuthProxy: options must be an object with target and clientAddress");
  }
  const { target, clientAddress } = options as { readonly target: unknown; readonly clientAddress: unknown };
  if (typeof clientAddress !== "function") {
    throw new TypeError("createAuthProxy: options.clientAddress must be a function; it has no default");
  }
  const origin = targetOrigin(target);
  const log = readLogger(extras);
  const getAddress = clientAddress as ClientAddress<C>;

  const secretText = base64urlEncode(secrets.proxySecret());
  const { basePath, publicUrl, signInUrl } = config;
  const jar = createCookies(config);
  const { names } = jar;
  // Every cookie an auth endpoint sets or reads: the session cookies, and the sign-in cookies of an OAuth attempt, its
  // form_post callback, a passkey ceremony, an email challenge and a sign-in waiting for its second step. A cookie
  // missing here is neither forwarded nor relayed, so the step that reads it back never sees it.
  const cookieNames: ReadonlySet<string> = new Set([
    names.session,
    names.refresh,
    names.uat,
    names.oauth,
    names.passkey,
    names.email,
    names.signin,
    jar.formUserName,
  ]);
  const render = (code: ErrorCode): Response =>
    renderAuthError(new AuthError(code), { navigation: false, publicUrl, signInUrl });

  async function relay(request: Request, context: C): Promise<Response> {
    const path = upstreamPath(request.url, basePath);
    if (path === null) return render("not_found");

    // The address comes only from clientAddress and must be exactly one IP literal; it is sent as returned.
    let address: unknown;
    try {
      address = await getAddress(request, context);
    } catch {
      address = undefined;
    }
    if (typeof address !== "string" || parseIpLiteral(address) === null) {
      log(EVENT_CLIENT_ADDRESS_REFUSED, "proxy_refused");
      return render("proxy_refused");
    }

    const headers = upstreamRequestHeaders(request.headers, cookieNames);
    headers.set(CLIENT_IP_HEADER, address);
    headers.set(PROXY_SECRET_HEADER, secretText);
    const method = request.method;
    const init: RequestInit & { duplex?: "half" } = { method, headers, redirect: "manual", signal: request.signal };
    if (method !== "GET" && method !== "HEAD" && request.body !== null) {
      init.body = request.body;
      init.duplex = "half";
    }

    let upstream: Response;
    try {
      upstream = await fetch(origin + path, init);
    } catch {
      log(request.signal.aborted ? EVENT_REQUEST_ABORTED : EVENT_UPSTREAM_UNAVAILABLE, "unavailable");
      return render("unavailable");
    }

    const noBody = method === "HEAD" || NULL_BODY_STATUSES.has(upstream.status);
    try {
      const relayed = relayedResponseHeaders(upstream.headers, cookieNames);
      const response = new Response(noBody ? null : upstream.body, { status: upstream.status, headers: relayed });
      if (noBody) upstream.body?.cancel().catch(() => undefined);
      return response;
    } catch {
      upstream.body?.cancel().catch(() => undefined);
      log(EVENT_UPSTREAM_UNAVAILABLE, "unavailable");
      return render("unavailable");
    }
  }

  return async (request: Request, context: C): Promise<Response> => {
    try {
      return await relay(request, context);
    } catch {
      log(EVENT_FAILED, "unavailable");
      return render("unavailable");
    }
  };
}
