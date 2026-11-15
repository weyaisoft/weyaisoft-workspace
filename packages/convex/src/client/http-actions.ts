// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0010 ARC-0012 ARC-0015 IMP-0040
// registerRoutes (ARC-0015): one call in the app's convex/http.ts mounts the auth endpoints as the app's own HTTP
// actions. They run in the app's context, so they read the EVO_AUTH_* secrets, make every random value, call the
// provider, compute the address HMAC and sign tokens there, and hand the component only hashes, ids and request data
// through the storage adapter (REQ-0051). This module and storage-adapter.ts are the only ones that may reach the
// component's completeSignIn, exchangeRefresh, signOut and reverifyStart, which the handler calls only after its MAC
// check (ARC-0015 condition 2).
//
// When the environment is read: on every auth request, never while http.ts loads. While http.ts loads,
// registerRoutes does only what needs no environment: it checks its options and that the config is one validateConfig
// returned, finds any route clash, and mounts the routes; a refusal there is thrown and registers nothing. Each auth
// request then builds its own setup, fromEnv(process.env, "auth"), the proxy-secret rule and createAuth, serves with
// it and keeps nothing: no setup, secret or list of names lives in module state between requests, so a changed
// variable is used by the very next request. The reason is containment: a missing or malformed variable takes down
// only the auth routes, not the app's other HTTP routes in the same http.ts, and nothing depends on what Convex sees
// when it analyses http.ts at push time.
//
// While the setup fails (a variable missing or refused by fromEnv, EVO_AUTH_PROXY_SECRET unset with cookies.devMode
// off, or createAuth refusing), every auth route answers every method with the handler's own unavailable refusal and
// the storage is not touched. Each refused request writes one line to the deployment's log, in core's log format: the
// event register_routes.setup_failed and the names of the variables at fault (or core's reason code when the refusal
// names none), never a value. No logger is passed to registerRoutes and core's Logger takes only an event name and a
// reason code, so the line goes to console.warn, where core's default logger writes the handler's own events too.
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

import { ROUTABLE_HTTP_METHODS, getFunctionName, httpActionGeneric, type FunctionReference, type HttpRouter } from "convex/server";
import { AuthError, createAuth, fromEnv, type Auth, type AuthConfig, type AuthSecrets, type EmailMessage, type EmailSender } from "@evo-auth/core";
import type { InvitationCreatedEvent } from "@evo-auth/core/storage";
import type { Value } from "convex/values";
import { convexClientAddress } from "./address.js";
import { bindComponent, readOptions, requireComponent, storageSettings, type EvoAuthComponent, type EvoAuthOptions } from "./component.js";
import { deploymentEnv } from "./env.js";
import { createStorageAdapter } from "./storage-adapter.js";

/** registerRoutes' third argument: the validated config and the hooks. */
export type RegisterRoutesOptions = EvoAuthOptions;

const CALLER = "registerRoutes";
const SETUP_FAILED = "register_routes.setup_failed";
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

/** Writes the line for a failed setup: the event and the names at fault, or core's reason code when none is named. */
function logSetupFailure(names: readonly string[] | null): null {
  console.warn(`[evo-auth] ${SETUP_FAILED} ${names === null ? "unavailable" : names.join(" ")}`);
  return null;
}

/**
 * Builds the setup for one request from the environment as it is now, or returns null, after logging, when it cannot
 * be built. Nothing is kept.
 */
function buildSetup(config: AuthConfig): Setup | null {
  let secrets: AuthSecrets;
  try {
    secrets = fromEnv(deploymentEnv(), "auth");
  } catch (error) {
    return logSetupFailure(namesAtFault(error));
  }
  const proxySecret = secrets.proxySecret();
  const proxyMode = proxySecret !== null;
  proxySecret?.fill(0);
  // Convex gives no trustworthy client address, so outside local development the routes are served only behind the
  // app's proxy, which sends this secret (ARC-0012).
  if (!proxyMode && !config.cookies.devMode) return logSetupFailure([PROXY_SECRET_VARIABLE]);
  try {
    return { auth: createAuth(config, secrets, { clock: () => Date.now() }), proxyMode };
  } catch (error) {
    return logSetupFailure(namesAtFault(error));
  }
}

/**
 * email.sender as registerRoutes runs it (ARC-0094): a reference to one of the app's actions, run with ctx.runAction in
 * the HTTP action after the change has committed, with the message's members as its arguments; null when email.sender
 * is a function, which core calls itself, or is not set. Any other object is refused when routes are registered.
 */
function senderReference(config: AuthConfig): FunctionReference<"action", "public" | "internal"> | null {
  const sender: unknown = config.email.sender;
  if (sender === null || typeof sender === "function") return null;
  try {
    if (typeof getFunctionName(sender as FunctionReference<"action">) === "string") return sender as FunctionReference<"action", "public" | "internal">;
  } catch {
    // Not a function reference: refused below.
  }
  throw new TypeError(`${CALLER}: config email.sender must be a function or a reference to one of the app's actions, such as internal.email.send`);
}

/** The message as an action's arguments: each member copied, the optional ones only when present. */
function messageArgs(message: EmailMessage): Record<string, string | number> {
  return {
    type: message.type,
    to: message.to,
    subject: message.subject,
    text: message.text,
    html: message.html,
    ...(message.code === undefined ? {} : { code: message.code }),
    ...(message.url === undefined ? {} : { url: message.url }),
    ...(message.expiresAt === undefined ? {} : { expiresAt: message.expiresAt }),
  };
}

/**
 * Mounts the auth endpoints under config.basePath on the app's router: `registerRoutes(http, components.evoauth,
 * { config, hooks })`. Reads no environment variable. Throws at the call, and registers nothing, when an argument is
 * not what it must be, the config is not the object validateConfig returned, or the router already has a route on
 * `${basePath}/` for one of the methods. The environment is read on each auth request, as described above.
 */
export function registerRoutes(http: HttpRouter, component: EvoAuthComponent, options: RegisterRoutesOptions): void {
  if (http === null || typeof http !== "object" || typeof http.route !== "function" || typeof http.getRoutes !== "function") {
    throw new TypeError(`${CALLER}: the first argument must be the app's router from httpRouter()`);
  }
  requireComponent(component, CALLER, "second");
  const { config, hooks } = readOptions(options, CALLER);
  const settings = storageSettings(config);
  const senderAction = senderReference(config);
  const pathPrefix = `${config.basePath}/`;
  // The router refuses a second route on the same prefix and method, which would leave the methods before it
  // registered; getRoutes lists a prefix route as `${prefix}*`, so a clash is found before anything is registered.
  const taken = new Set(http.getRoutes().map(([path, method]) => `${method} ${path}`));
  const clashes = ROUTABLE_HTTP_METHODS.filter((method) => taken.has(`${method} ${pathPrefix}*`));
  if (clashes.length > 0) {
    throw new Error(`${CALLER}: the router already has a route on ${pathPrefix}* for ${clashes.join(", ")}; registerRoutes mounts every method there, so it registered nothing`);
  }

  const handler = httpActionGeneric(async (ctx, request) => {
    const current = buildSetup(config);
    if (current === null) return unavailable();
    const storage = createStorageAdapter(component, bindComponent(ctx, settings, hooks, CALLER));
    // onInvitationCreated runs here, in the HTTP action, after createInvitation's mutation has committed, so the link
    // is never an argument of a component function (review 14 section 13 ruling 1).
    const invitationHook = hooks.onInvitationCreated;
    const onInvitationCreated =
      invitationHook === undefined
        ? undefined
        : async (event: InvitationCreatedEvent): Promise<void> => {
            await ctx.runAction(invitationHook, {
              organization: event.organization as unknown as Value,
              role: event.role,
              url: event.url,
              invitedBy: event.invitedBy,
            });
          };
    // The app's sender action runs here, in the HTTP action, after the operation's mutation has committed, never through
    // the scheduler, whose arguments are kept (ARC-0094).
    const sendEmail: EmailSender | undefined =
      senderAction === null
        ? undefined
        : async (message: EmailMessage): Promise<void> => {
            await ctx.runAction(senderAction, messageArgs(message));
          };
    const extra = { ...(onInvitationCreated === undefined ? {} : { onInvitationCreated }), ...(sendEmail === undefined ? {} : { sendEmail }) };
    if (current.proxyMode) return current.auth.handler(request, { storage, ...extra });
    return current.auth.handler(request, { storage, ...extra, connectionAddress: convexClientAddress(await ctx.meta.getRequestMetadata()) });
  });
  for (const method of ROUTABLE_HTTP_METHODS) http.route({ pathPrefix, method, handler });
}
