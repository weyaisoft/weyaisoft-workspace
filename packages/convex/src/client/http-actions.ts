// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0010 ARC-0012 ARC-0015 IMP-0040
// registerRoutes (ARC-0015): one call in the app's convex/http.ts mounts the auth endpoints as the app's own HTTP
// actions. They run in the app's context, so they read the EVO_AUTH_* secrets, make every random value, call the
// provider, compute the address HMAC and sign tokens there, and hand the component only hashes, ids and request data
// through the storage adapter (REQ-0051). This module and storage-adapter.ts are the only ones that may reach the
// component's completeSignIn, exchangeRefresh, signOut and reverifyStart, which the handler calls only after its MAC
// check (ARC-0015 condition 2).
//
// When the environment is read: registerRoutes runs while Convex evaluates http.ts, which it does when the code is
// pushed and again once in each isolate that serves the routes. That one evaluation reads fromEnv(process.env, "auth")
// and builds createAuth, so both happen once per isolate and every request in it shares them. Every start-up refusal
// is thrown from that evaluation: a config validateConfig did not return, an incomplete or malformed environment (a
// SecretsError naming each variable and never a value), EVO_AUTH_PROXY_SECRET unset outside the development cookie
// mode, and a route the app already holds on basePath for one of the methods. A refusal thrown while Convex evaluates
// http.ts at push time fails the push, so the operator sees it at deploy. Every refusal comes before the first route is
// registered, so registerRoutes registers all of its routes or none.
//
// The address (ARC-0012): with the proxy secret set, core takes it only from the proxy's X-Evo-Client-IP and request
// metadata is not read. Without it, which registerRoutes allows only with cookies.devMode on, the HTTP action reads
// request metadata and hands core convexClientAddress(metadata).
//
// The clock: createAuth gets the action's own Date.now. A Convex mutation reads the time fixed when it starts, so the
// two differ by the time from the action's read to the mutation's start, normally milliseconds and well inside
// clockSkewSeconds.
//
// Methods: every method Convex routes to an HTTP action (ROUTABLE_HTTP_METHODS) is mounted under basePath, so a method
// outside a path's table still reaches the handler and gets its 405 with Allow. Convex runs a HEAD request through the
// GET route; it does not route CONNECT or TRACE to an HTTP action at all, so those never reach the handler.
//
// The Request reaches the handler untouched and its Response is returned untouched: no header is added, removed or
// rewritten, Cache-Control included.

import { ROUTABLE_HTTP_METHODS, httpActionGeneric, type HttpRouter } from "convex/server";
import { createAuth, fromEnv } from "@evo-auth/core";
import { convexClientAddress } from "./address.js";
import { bindComponent, readOptions, requireComponent, storageSettings, type EvoAuthComponent, type EvoAuthOptions } from "./component.js";
import { deploymentEnv } from "./env.js";
import { createStorageAdapter } from "./storage-adapter.js";

/** registerRoutes' third argument: the validated config and the hooks. */
export type RegisterRoutesOptions = EvoAuthOptions;

const CALLER = "registerRoutes";

const PROXY_SECRET_REQUIRED =
  "registerRoutes: EVO_AUTH_PROXY_SECRET is not set and cookies.devMode is off. Convex gives no trustworthy client " +
  "address, so outside local development the auth routes are served only behind the app's proxy, which sends this " +
  "secret. Set EVO_AUTH_PROXY_SECRET in the Convex environment.";

/**
 * Mounts the auth endpoints under config.basePath on the app's router: `registerRoutes(http, components.evoauth,
 * { config, hooks })`. Throws at the call, and registers nothing, when the config is not the object validateConfig
 * returned, the environment is incomplete, EVO_AUTH_PROXY_SECRET is unset with cookies.devMode off, or the router
 * already has a route on `${basePath}/` for one of the methods.
 */
export function registerRoutes(http: HttpRouter, component: EvoAuthComponent, options: RegisterRoutesOptions): void {
  if (http === null || typeof http !== "object" || typeof http.route !== "function" || typeof http.getRoutes !== "function") {
    throw new TypeError(`${CALLER}: the first argument must be the app's router from httpRouter()`);
  }
  requireComponent(component, CALLER, "second");
  const { config, hooks } = readOptions(options, CALLER);
  const secrets = fromEnv(deploymentEnv(), "auth");
  const auth = createAuth(config, secrets, { clock: () => Date.now() });
  const proxySecret = secrets.proxySecret();
  const proxyMode = proxySecret !== null;
  proxySecret?.fill(0);
  if (!proxyMode && !config.cookies.devMode) throw new Error(PROXY_SECRET_REQUIRED);
  const settings = storageSettings(config);
  const pathPrefix = `${config.basePath}/`;
  // The router refuses a second route on the same prefix and method, which would leave the methods before it
  // registered; getRoutes lists a prefix route as `${prefix}*`, so a clash is found before anything is registered.
  const taken = new Set(http.getRoutes().map(([path, method]) => `${method} ${path}`));
  const clashes = ROUTABLE_HTTP_METHODS.filter((method) => taken.has(`${method} ${pathPrefix}*`));
  if (clashes.length > 0) {
    throw new Error(`${CALLER}: the router already has a route on ${pathPrefix}* for ${clashes.join(", ")}; registerRoutes mounts every method there, so it registered nothing`);
  }

  const handler = httpActionGeneric(async (ctx, request) => {
    const storage = createStorageAdapter(component, bindComponent(ctx, settings, hooks, CALLER));
    if (proxyMode) return auth.handler(request, { storage });
    return auth.handler(request, { storage, connectionAddress: convexClientAddress(await ctx.meta.getRequestMetadata()) });
  });
  for (const method of ROUTABLE_HTTP_METHODS) http.route({ pathPrefix, method, handler });
}
