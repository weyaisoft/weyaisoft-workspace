// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0010 ARC-0012 ARC-0015 IMP-0040
// registerRoutes (ARC-0015): one call in the app's convex/http.ts mounts the auth endpoints as the app's own HTTP
// actions. They run in the app's context, so they read the EVO_AUTH_* secrets, make every random value, call the
// provider, compute the address HMAC and sign tokens there, and hand the component only hashes, ids and request data
// through the storage adapter (REQ-0051). This module and storage-adapter.ts are the only ones that may reach the
// component's completeSignIn, exchangeRefresh, signOut and reverifyStart, which the handler calls only after its MAC
// check (ARC-0015 condition 2).
//
// When the environment is read: Convex evaluates http.ts when the code is pushed, with an empty environment, and again
// in each isolate that serves the routes. So while http.ts loads, registerRoutes does only what needs no environment:
// it checks its options and that the config is one validateConfig returned, finds any route clash, and mounts the
// routes. A refusal there is thrown and registers nothing. The setup that needs the environment, fromEnv(process.env,
// "auth"), the proxy-secret rule and createAuth, runs on a request and is kept for the requests after it, keyed by
// every EVO_AUTH_* entry of process.env: the names, sorted, and their exact values. Each request compares the current
// entries with the key (the same number of names, the same names, the same values; an unset variable is absent and an
// empty one is present) and builds the setup again when any differs, so a changed secret or key set is used from the
// next request on, whether or not Convex replaces the isolate. A failed setup is not kept: the next request tries again.
//
// While the setup fails (a variable missing or refused by fromEnv, EVO_AUTH_PROXY_SECRET unset with cookies.devMode
// off, or createAuth refusing), every auth route answers every method with the handler's own unavailable refusal and
// the storage is not touched. The deployment's log says why: one line in core's log format, the event
// register_routes.setup_failed and the names of the variables at fault (or core's reason code when the refusal names
// none), never a value, written once in the isolate for each distinct line. No logger is passed to registerRoutes and
// core's Logger takes only an event name and a reason code, so the line goes to console.warn, where core's default
// logger writes the handler's own events too.
//
// The key holds the variables' values in memory, as process.env already does. It never leaves this module: it is never
// logged, never put in an error and never passed to a function.
//
// The address (ARC-0012): with the proxy secret set, core takes it only from the proxy's X-Evo-Client-IP and request
// metadata is not read. Without it, which the setup allows only with cookies.devMode on, the HTTP action reads request
// metadata and hands core convexClientAddress(metadata).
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
import { AuthError, createAuth, fromEnv, type Auth, type AuthConfig, type AuthSecrets, type SecretsEnv } from "@evo-auth/core";
import { convexClientAddress } from "./address.js";
import { bindComponent, readOptions, requireComponent, storageSettings, type EvoAuthComponent, type EvoAuthOptions } from "./component.js";
import { deploymentEnv } from "./env.js";
import { createStorageAdapter } from "./storage-adapter.js";

/** registerRoutes' third argument: the validated config and the hooks. */
export type RegisterRoutesOptions = EvoAuthOptions;

const CALLER = "registerRoutes";
const SETUP_FAILED = "register_routes.setup_failed";
const KEY_PREFIX = "EVO_AUTH_";
const PROXY_SECRET_VARIABLE = "EVO_AUTH_PROXY_SECRET";
/** A variable name as core's secrets loader writes it; anything else in a refusal is not logged. */
const VARIABLE_NAME = /^EVO_AUTH_[A-Z0-9_]+$/;

/** What a successful setup holds: the auth endpoints and whether the proxy secret is set. */
interface Setup {
  readonly auth: Auth;
  readonly proxyMode: boolean;
}

/**
 * The handler's own unavailable refusal, as it answers when something stops a request: the code and status from
 * AuthError, the JSON body {"error":"unavailable"}, and the cache headers every response but the JWKS carries. No
 * Set-Cookie. A fresh Response each time, because a body is read once.
 */
function unavailable(): Response {
  const error = new AuthError("unavailable");
  return new Response(JSON.stringify({ error: error.code }), {
    status: error.status,
    headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store", Vary: "Cookie" },
  });
}

/** The EVO_AUTH_* names present in env, sorted. A variable whose value is undefined is unset. */
function evoAuthNames(env: SecretsEnv): string[] {
  return Object.keys(env)
    .filter((name) => name.startsWith(KEY_PREFIX) && env[name] !== undefined)
    .sort();
}

/**
 * The variable names a refusal from fromEnv or createAuth names (a SecretsError's issues), sorted and without repeats;
 * null when it names none. Only the variable field of each issue is read, never the message.
 */
function namesAtFault(error: unknown): string[] | null {
  if (!(error instanceof Error) || error.name !== "SecretsError") return null;
  const issues: unknown = (error as { readonly issues?: unknown }).issues;
  if (!Array.isArray(issues)) return null;
  const names = new Set<string>();
  for (const issue of issues as unknown[]) {
    const variable: unknown = typeof issue === "object" && issue !== null ? (issue as { readonly variable?: unknown }).variable : undefined;
    if (typeof variable === "string" && VARIABLE_NAME.test(variable)) names.add(variable);
  }
  return names.size === 0 ? null : [...names].sort();
}

/**
 * The request-time setup of one registerRoutes call, which is one per isolate: a function that returns the setup for
 * the current environment, or null when it cannot be built. It keeps one successful setup with its key and builds
 * again when the key no longer matches; a failure is logged as described above and not kept.
 */
function requestTimeSetup(config: AuthConfig): () => Setup | null {
  let built: Setup | null = null;
  let keyNames: readonly string[] = [];
  let keyValues: readonly unknown[] = [];
  const logged = new Set<string>();

  const keyMatches = (env: SecretsEnv): boolean => {
    const names = evoAuthNames(env);
    if (names.length !== keyNames.length) return false;
    for (let i = 0; i < names.length; i += 1) {
      const name = names[i] as string;
      if (name !== keyNames[i] || env[name] !== keyValues[i]) return false;
    }
    return true;
  };

  const fail = (names: readonly string[] | null): null => {
    const line = `[evo-auth] ${SETUP_FAILED} ${names === null ? "unavailable" : names.join(" ")}`;
    if (!logged.has(line)) {
      logged.add(line);
      console.warn(line);
    }
    return null;
  };

  return () => {
    const env = deploymentEnv();
    if (built !== null && keyMatches(env)) return built;
    built = null;
    const names = evoAuthNames(env);
    const values: unknown[] = [];
    for (let i = 0; i < names.length; i += 1) values[i] = env[names[i] as string];

    let secrets: AuthSecrets;
    try {
      secrets = fromEnv(env, "auth");
    } catch (error) {
      return fail(namesAtFault(error));
    }
    const proxySecret = secrets.proxySecret();
    const proxyMode = proxySecret !== null;
    proxySecret?.fill(0);
    // Convex gives no trustworthy client address, so outside local development the routes are served only behind the
    // app's proxy, which sends this secret (ARC-0012).
    if (!proxyMode && !config.cookies.devMode) return fail([PROXY_SECRET_VARIABLE]);
    let auth: Auth;
    try {
      auth = createAuth(config, secrets, { clock: () => Date.now() });
    } catch (error) {
      return fail(namesAtFault(error));
    }
    keyNames = names;
    keyValues = values;
    built = Object.freeze({ auth, proxyMode });
    return built;
  };
}

/**
 * Mounts the auth endpoints under config.basePath on the app's router: `registerRoutes(http, components.evoauth,
 * { config, hooks })`. Reads no environment variable. Throws at the call, and registers nothing, when an argument is
 * not what it must be, the config is not the object validateConfig returned, or the router already has a route on
 * `${basePath}/` for one of the methods. The environment is read on each request, as described above.
 */
export function registerRoutes(http: HttpRouter, component: EvoAuthComponent, options: RegisterRoutesOptions): void {
  if (http === null || typeof http !== "object" || typeof http.route !== "function" || typeof http.getRoutes !== "function") {
    throw new TypeError(`${CALLER}: the first argument must be the app's router from httpRouter()`);
  }
  requireComponent(component, CALLER, "second");
  const { config, hooks } = readOptions(options, CALLER);
  const settings = storageSettings(config);
  const pathPrefix = `${config.basePath}/`;
  // The router refuses a second route on the same prefix and method, which would leave the methods before it
  // registered; getRoutes lists a prefix route as `${prefix}*`, so a clash is found before anything is registered.
  const taken = new Set(http.getRoutes().map(([path, method]) => `${method} ${path}`));
  const clashes = ROUTABLE_HTTP_METHODS.filter((method) => taken.has(`${method} ${pathPrefix}*`));
  if (clashes.length > 0) {
    throw new Error(`${CALLER}: the router already has a route on ${pathPrefix}* for ${clashes.join(", ")}; registerRoutes mounts every method there, so it registered nothing`);
  }

  const setup = requestTimeSetup(config);
  const handler = httpActionGeneric(async (ctx, request) => {
    const current = setup();
    if (current === null) return unavailable();
    const storage = createStorageAdapter(component, bindComponent(ctx, settings, hooks, CALLER));
    if (current.proxyMode) return current.auth.handler(request, { storage });
    return current.auth.handler(request, { storage, connectionAddress: convexClientAddress(await ctx.meta.getRequestMetadata()) });
  });
  for (const method of ROUTABLE_HTTP_METHODS) http.route({ pathPrefix, method, handler });
}
