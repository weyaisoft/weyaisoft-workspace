// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0015 REQ-0017 REQ-0018 REQ-0033 REQ-0044 REQ-0057 REQ-0081 REQ-0090 ARC-0010 ARC-0026 IMP-0013
// The fetch handler of ARC-0010: the one entry in front of every auth route. Its own rules are the order of checks,
// the Origin check, the exact path and method match, and never answering with anything a request supplied; the routes
// behind it are built elsewhere and take a context the handler assembles per request from the pieces createAuth made
// once and the storage that arrives with the request.
//
// Order: the wiring check (a Request, and a context whose storage has every operation the routes call, the admin
// routes' operations included when admins.userIds is not empty), which throws
// a TypeError because it is a fault in the calling code, not a request; then, for everything after it, the cache
// headers on whatever response leaves (Cache-Control: private, no-store and Vary: Cookie; the JWKS route sets its
// own Cache-Control); the client address; the path; 404 or 405; the Origin check for every POST but the hub's token
// route and a form_post provider's POST callback; then the route. Storage is never touched before the route runs. Anything thrown after the wiring check is
// logged by event name and answered unavailable, with nothing of the exception in the response.
//
// In hub mode (ARC-0051) the table also holds the hub's three paths, and every response to a request on one of them,
// whatever answered it, carries Content-Security-Policy: frame-ancestors 'none' and Referrer-Policy: no-referrer. The
// hub's token route is called by an app's server, which sends no Origin, so it applies its own Origin rule (the
// client's own origin, or none) after its body and client checks, instead of the allowedOrigins check.
//
// With passkeys on (ARC-0078) the table also holds the passkey paths, which are self-service routes in every respect,
// and the storage wiring check adds the passkey operations. With organisations on (ARC-0085) the table also holds the
// organisation paths, self-service routes in the same way, and, when admins are listed, the admin's organisation paths
// (ARC-0086); the wiring check adds their operations.
//
// No decision here reads Sec-Fetch-Mode, Accept, Accept-Language or User-Agent; the handler itself reads only the
// Origin header (and resolveClientAddress the proxy's two headers). Only Fetch types are used.
//
// The routes take each provider's credentials from the auth object the handler gives them. A provider the evoHub()
// preset made has no credential variable (ARC-0054): the handler gives the routes the object bindHubClients makes,
// which answers that provider with the origin of publicUrl as its client id and no secret.

import { type ConnectionAddress, resolveClientAddress } from "../address/index.js";
import {
  ADMIN_ORGANIZATION_STORAGE_OPERATIONS,
  ADMIN_PASSKEY_STORAGE_OPERATIONS,
  ADMIN_SECOND_FACTOR_STORAGE_OPERATIONS,
  ADMIN_USERNAME_STORAGE_OPERATIONS,
  ADMIN_STORAGE_OPERATIONS,
  type AdminContext,
  type AdminRouteName,
  handleAdmin,
} from "../admin/index.js";
import type { AuthConfig } from "../config/index.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { AuthError, renderAuthError } from "../errors/index.js";
import { handshake } from "../handshake/index.js";
import { HUB_PATHS, HUB_STORAGE_OPERATIONS, type HubRouteContext, applyHubHeaders, hubAuthorize, hubDiscovery, hubToken } from "../hub/index.js";
import { JWKS_CACHE_CONTROL } from "../keys/index.js";
import type { Logger } from "../log/index.js";
import { callback, formPostCallback, start } from "../oauth/index.js";
import type { PipelineContext } from "../pipeline/index.js";
import type { OAuth2Provider } from "../providers/index.js";
import { type AuthSecrets, bindHubClients } from "../secrets/index.js";
import {
  handleDeleteAccount,
  handleLinkStart,
  handleMe,
  handleRevokeAllSessions,
  handleRevokeSession,
  handleSessions,
  handleUnlinkAccount,
  type SelfServiceContext,
} from "../selfservice/index.js";
import { ACTIVE_ORGANIZATION_STORAGE_OPERATIONS, handleSetActiveOrganization } from "../selfservice/active-organization.js";
import { ORGANIZATION_STORAGE_OPERATIONS, type OrganizationRouteName, handleOrganizations } from "../selfservice/organizations.js";
import { PASSKEY_STORAGE_OPERATIONS, type PasskeyRouteName, handlePasskeys } from "../selfservice/passkeys.js";
import { PASSKEY_SIGN_UP_STORAGE_OPERATIONS, type PasskeySignUpRouteName, handlePasskeySignUp } from "../selfservice/passkey-sign-up.js";
import { SECOND_FACTOR_STORAGE_OPERATIONS, type SecondFactorRouteName, handleSecondFactor } from "../selfservice/second-factor.js";
import { SECOND_FACTOR_REVERIFY_STORAGE_OPERATIONS, handleSecondFactorReverify } from "../selfservice/second-factor-reverify.js";
import { SECOND_STEP_STORAGE_OPERATIONS, type SecondStepRouteName, handleSecondStep } from "../selfservice/second-step.js";
import type { InvitationHook } from "../api/invitation.js";
import type { EmailSender } from "../email/message.js";
import { EMAIL_STORAGE_OPERATIONS, type EmailRouteName, handleEmail } from "../email/routes.js";
import { readLocalAuthSide, withLocalAuthSide } from "../email/send.js";
import {
  ADD_EMAIL_ROUTES,
  ADD_EMAIL_STORAGE_OPERATIONS,
  PASSWORD_STORAGE_OPERATIONS,
  USERNAME_SIGN_IN_STORAGE_OPERATIONS,
  type PasswordRouteName,
  handlePassword,
} from "../email/password-routes.js";
import { NAME_STORAGE_OPERATIONS, handleAccountName } from "../selfservice/name.js";
import { USERNAME_STORAGE_OPERATIONS, handleAccountUsername } from "../selfservice/username.js";
import type { Storage } from "../storage/index.js";
import type { AccessTokenVerifier } from "../tokens/index.js";
import { type RefreshRouteContext, signOutRoute, tokenRoute } from "./refresh.js";
import { type RouteEntry, matchPath } from "./table.js";

/**
 * The second argument of auth.handler, given on every call. `storage` is the storage adapter for this request (on
 * Convex, the adapter over the HTTP action's ctx). `connectionAddress` is the client's connection address as the host
 * adapter states it; it is read only when no proxy secret is set and ignored otherwise.
 */
export interface AuthHandlerContext {
  readonly storage: Storage;
  readonly connectionAddress?: ConnectionAddress;
  /**
   * The app's onInvitationCreated (ARC-0084), run by the member's and the admin's invitation routes once the operation
   * has committed, outside storage (review 14 section 13 ruling 1): on Convex the HTTP action runs it, on the server the
   * process does. A hook that throws is logged as invitation.hook_failed and changes nothing else.
   */
  readonly onInvitationCreated?: InvitationHook;
  /**
   * The sender for this request (ARC-0094), given by a host adapter whose email.sender is not a function: on Convex,
   * registerRoutes gives one that runs the app's action with ctx.runAction. When email.sender is a function it is used
   * and this member is not needed.
   */
  readonly sendEmail?: EmailSender;
  /**
   * True when the host says the auth side is reachable from this machine alone (review 21, "devConsoleSender's local
   * rule, by host"): evo-auth-server once listen() has bound a loopback address, the Convex adapter when the
   * deployment's CONVEX_CLOUD_URL is on a loopback host. The invitation routes give it to the sender in its second
   * argument; devConsoleSender() prints only when it is true. Missing counts as false; it is never read from a request.
   */
  readonly localAuthSide?: boolean;
}

/** The one entry for the auth endpoints. */
export type AuthHandler = (request: Request, context: AuthHandlerContext) => Promise<Response>;

/** The keys derived from the master secret, made once and shared by every request. */
export interface DerivedKeys {
  /** deriveRefreshMacKey: verifies and makes refresh token MACs. */
  readonly macKey: CryptoKey;
  /** deriveOAuthFlowKey: seals and opens the oauth cookie. */
  readonly flowKey: CryptoKey;
  /** deriveClientAddressKey: the client-address HMAC key resolveClientAddress uses. */
  readonly addressKey: CryptoKey;
  /** deriveEmailChallengeKey: hashes email codes and link tokens (ARC-0095); made only while an email route is listed. */
  readonly emailKey?: CryptoKey;
  /** deriveSecondFactorSecretKey: seals and opens authenticator secrets (ARC-0112); made only while secondFactor.enabled is on. */
  readonly secondFactorSecretKey?: CryptoKey;
  /**
   * deriveSecondFactorSecretKey over EVO_AUTH_SECOND_FACTOR_KEY_PREVIOUS: opens what was sealed under the key being
   * replaced (ARC-0144); made only while secondFactor.enabled is on and the variable is set.
   */
  readonly secondFactorPreviousKey?: CryptoKey;
  /** deriveSignInChallengeKey: seals the pending sign-in cookie (ARC-0116); made only while secondFactor.enabled is on. */
  readonly signInKey?: CryptoKey;
}

/** What createAuth builds once and the handler reads on every request. Nothing in it comes from a request. */
export interface HandlerPieces {
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  readonly logger: Logger;
  readonly clock: () => number;
  readonly cookies: AuthCookieJar;
  readonly verifier: AccessTokenVerifier;
  /** The decoded proxy secret, or null when EVO_AUTH_PROXY_SECRET is not set. Chooses the client-address mode. */
  readonly proxySecret: Uint8Array | null;
  /** The JWKS body, jwksBody(publicSetOf(secrets)). */
  readonly jwks: string;
  /** The derived keys: one shared promise. */
  readonly keys: () => Promise<DerivedKeys>;
  /** The decoded EVO_AUTH_PASSWORD_PEPPER while emailAuth.password is true (createAuth refuses without it), else null. */
  readonly pepper: Uint8Array | null;
}

/** Every storage operation a route behind the handler calls. */
export const HANDLER_STORAGE_OPERATIONS = Object.freeze([
  "completeSignIn",
  "exchangeRefresh",
  "signOut",
  "reverifyStart",
  "revokeSession",
  "revokeAllSessions",
  "reverify",
  "deleteUserStart",
  "hitRateLimit",
  "recordEvent",
  "getSelf",
  "listSessions",
  "checkSession",
  "linkAccount",
  "unlinkAccount",
  ...NAME_STORAGE_OPERATIONS,
] as const satisfies readonly (keyof Storage)[]);

const PRIVATE_NO_STORE = "private, no-store";

/**
 * The wiring check: throws a TypeError naming the member, before anything about the request is read. `operations` is
 * HANDLER_STORAGE_OPERATIONS, with the admin routes' operations added when the admin routes are in the table.
 */
function readWiring(
  request: unknown,
  context: unknown,
  operations: readonly (keyof Storage)[],
  needsSender: boolean,
): { storage: Storage; context: AuthHandlerContext; localAuthSide: boolean } {
  if (!(request instanceof Request)) throw new TypeError("auth.handler: request must be a Request");
  if (context === null || typeof context !== "object") throw new TypeError("auth.handler: context must be an object holding storage");
  const storage: unknown = (context as { readonly storage?: unknown }).storage;
  if (storage === null || typeof storage !== "object") throw new TypeError("auth.handler: context.storage must be a storage adapter");
  for (const name of operations) {
    if (typeof (storage as Record<string, unknown>)[name] !== "function") {
      throw new TypeError(`auth.handler: context.storage.${name} must be a function`);
    }
  }
  const hook: unknown = (context as { readonly onInvitationCreated?: unknown }).onInvitationCreated;
  if (hook !== undefined && typeof hook !== "function") throw new TypeError("auth.handler: context.onInvitationCreated must be a function");
  const sendEmail: unknown = (context as { readonly sendEmail?: unknown }).sendEmail;
  if (sendEmail !== undefined && typeof sendEmail !== "function") throw new TypeError("auth.handler: context.sendEmail must be a function");
  // email.sender that is not a function (a Convex action reference) can only be run by the host adapter.
  if (needsSender && sendEmail === undefined) {
    throw new TypeError("auth.handler: context.sendEmail must be given when email.sender is not a function (registerRoutes gives it on Convex)");
  }
  const localAuthSide = readLocalAuthSide(context, "auth.handler");
  return { storage: storage as Storage, context: context as AuthHandlerContext, localAuthSide };
}

/** The response as it leaves: the same status, body and headers, with the cache headers and any extra headers set. */
function withCacheHeaders(response: Response, cacheControl: string, hubPath: boolean): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", cacheControl);
  headers.set("Vary", "Cookie");
  // A response on a hub path gets the hub's headers; it keeps its own policy only when that holds frame-ancestors 'none'.
  if (hubPath) applyHubHeaders(headers);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * Builds auth.handler over the pieces createAuth made. Each call: the wiring check, then one answer for the request,
 * every answer carrying the cache headers.
 */
export function createHandler(pieces: HandlerPieces): AuthHandler {
  const { config, logger } = pieces;
  // The auth object every route reads credentials from: the hub providers' client id is this app's origin.
  const secrets = bindHubClients(pieces.secrets, config.providers, config.publicUrl);
  const allowedOrigins: ReadonlySet<string> = new Set(config.allowedOrigins);
  // With no admins the admin paths are not in the table at all (ARC-0046): every method on them is not found.
  const adminRoutes = config.admins.userIds.length > 0;
  // With hub mode off the hub's paths are not in the table either: every method on them is not found.
  const hubRoutes = config.hub.enabled;
  // With passkeys off the passkey paths are not in the table: every method on them is not found.
  const passkeyRoutes = config.passkeys.enabled;
  // With passkeys.signUp off, passkey sign-up's paths are not in the table either (ARC-0125).
  const passkeySignUpRoutes = config.passkeys.signUp;
  // With organisations off the organisation paths are not in the table: every method on them is not found.
  const organizationRoutes = config.organizations.enabled;
  // With every email setting off the email paths are not in the table: every method on them is not found.
  const emailRoutes = Object.freeze({
    code: config.emailAuth.code,
    link: config.emailAuth.link,
    password: config.emailAuth.password,
    signUp: config.emailAuth.signUp,
  });
  const anyEmailRoute = emailRoutes.code || emailRoutes.link || emailRoutes.password;
  // With secondFactor.enabled off the second factor's paths are not in the table: every method on them is not found.
  const secondFactorRoutes = config.secondFactor.enabled;
  // With usernames.enabled off the username paths are not in the table: every method on them is not found. The names
  // stay stored and come back into force when it is turned on again (review 18 section 9).
  const usernameRoutes = config.usernames.enabled;
  // The sender every request uses unless the host adapter gives one: email.sender when it is a function.
  const configSender = typeof config.email.sender === "function" ? (config.email.sender as EmailSender) : undefined;
  const needsSender = config.email.sender !== null && configSender === undefined;
  const operations: readonly (keyof Storage)[] = [
    ...new Set<keyof Storage>([
      ...HANDLER_STORAGE_OPERATIONS,
      ...(adminRoutes ? ADMIN_STORAGE_OPERATIONS : []),
      ...(hubRoutes ? HUB_STORAGE_OPERATIONS : []),
      ...(passkeyRoutes ? PASSKEY_STORAGE_OPERATIONS : []),
      ...(adminRoutes && passkeyRoutes ? ADMIN_PASSKEY_STORAGE_OPERATIONS : []),
      ...(passkeySignUpRoutes ? PASSKEY_SIGN_UP_STORAGE_OPERATIONS : []),
      ...(organizationRoutes ? ACTIVE_ORGANIZATION_STORAGE_OPERATIONS : []),
      ...(organizationRoutes ? ORGANIZATION_STORAGE_OPERATIONS : []),
      ...(adminRoutes && organizationRoutes ? ADMIN_ORGANIZATION_STORAGE_OPERATIONS : []),
      ...(anyEmailRoute ? [...EMAIL_STORAGE_OPERATIONS, ...ADD_EMAIL_STORAGE_OPERATIONS] : []),
      ...(emailRoutes.password ? PASSWORD_STORAGE_OPERATIONS : []),
      ...(secondFactorRoutes ? SECOND_FACTOR_STORAGE_OPERATIONS : []),
      ...(secondFactorRoutes ? SECOND_FACTOR_REVERIFY_STORAGE_OPERATIONS : []),
      ...(secondFactorRoutes ? SECOND_STEP_STORAGE_OPERATIONS : []),
      ...(adminRoutes && secondFactorRoutes ? ADMIN_SECOND_FACTOR_STORAGE_OPERATIONS : []),
      ...(usernameRoutes ? [...USERNAME_SIGN_IN_STORAGE_OPERATIONS, ...USERNAME_STORAGE_OPERATIONS] : []),
      ...(adminRoutes && usernameRoutes ? ADMIN_USERNAME_STORAGE_OPERATIONS : []),
    ]),
  ];
  // The full paths whose every response carries the hub's headers.
  const hubPaths: ReadonlySet<string> = new Set(hubRoutes ? Object.values(HUB_PATHS).map((path) => `${config.basePath}${path}`) : []);
  // The responses that leave with the JWKS route's public Cache-Control; every other one is private, no-store.
  const publicResponses = new WeakSet<Response>();

  const json = (error: AuthError): Response =>
    renderAuthError(error, { navigation: false, publicUrl: config.publicUrl, signInUrl: config.signInUrl });

  async function serve(
    request: Request,
    storage: Storage,
    connectionAddress: ConnectionAddress | null,
    onInvitationCreated: InvitationHook | undefined,
    sendEmail: EmailSender | undefined,
  ): Promise<Response> {
    const keys = await pieces.keys();

    const address = await resolveClientAddress(request, {
      key: keys.addressKey,
      proxySecret: pieces.proxySecret,
      connectionAddress,
      devMode: config.cookies.devMode,
    });
    if (!address.ok) {
      // The error text sends the operator to the server log, so the refusal is logged; never with the address.
      if (address.error.code === "unavailable") logger("handler.client_address_unavailable", "unavailable");
      return json(address.error);
    }

    const match = matchPath(
      new URL(request.url),
      config.basePath,
      config.providers,
      adminRoutes,
      hubRoutes,
      passkeyRoutes,
      organizationRoutes,
      emailRoutes,
      secondFactorRoutes,
      passkeySignUpRoutes,
      usernameRoutes,
    );
    if (!match.found) return json(new AuthError("not_found"));
    const { route } = match;
    if (!route.methods.includes(request.method)) return json(new AuthError("method_not_allowed", { allow: route.methods }));

    // The CSRF defence (REQ-0017): before the body or any cookie is read and before any bucket. A repeated header
    // reaches here joined into one value, which is never an exact listed origin. The hub's token route is the one POST
    // an app's server calls; it applies its own Origin rule (ARC-0051). A form_post provider's POST callback is sent by
    // the service's page on its own origin; it reads no cookie, touches no storage and only hands over to the GET
    // callback, whose state check is the defence (review 15 section 3).
    if (request.method === "POST" && route.name !== "hubToken" && route.name !== "callback") {
      const origin = request.headers.get("origin");
      if (origin === null || origin === "null" || !allowedOrigins.has(origin)) return json(new AuthError("origin_refused"));
    }

    return run(route, match.provider, request, storage, address.addressHash, keys, onInvitationCreated, sendEmail);
  }

  async function run(
    route: RouteEntry,
    provider: unknown,
    request: Request,
    storage: Storage,
    addressHash: string,
    keys: DerivedKeys,
    onInvitationCreated: InvitationHook | undefined,
    sendEmail: EmailSender | undefined,
  ): Promise<Response> {
    const { cookies, clock } = pieces;
    const { macKey, flowKey } = keys;
    // One pipeline context per request; every route context below holds these same objects, so the handshake's
    // identity checks (config, cookies and macKey shared with the pipeline) hold by construction.
    const pipeline: PipelineContext = { config, secrets, storage, cookies, macKey, logger, clock, ...(keys.signInKey === undefined ? {} : { signInKey: keys.signInKey }) };
    const selfService = (): SelfServiceContext => ({ config, verifier: pieces.verifier, storage, cookies, addressHash, clock, logger, onInvitationCreated, sendEmail });
    const refresh = (): RefreshRouteContext => ({ config, cookies, macKey, logger, storage, pipeline });
    const admin = (): AdminContext => ({ config, verifier: pieces.verifier, storage, clock, logger, onInvitationCreated, sendEmail, addressHash });
    const hub = (): HubRouteContext => ({ config, secrets, storage, cookies, macKey, logger, clock, addressHash });

    const passkeys = (name: PasskeyRouteName): Promise<Response> =>
      handlePasskeys(name, request, { ...selfService(), storage, cookies, flowKey, pipeline, ...(keys.signInKey === undefined ? {} : { signInKey: keys.signInKey }) });

    switch (route.name) {
      case "start":
        return start(request, { pipeline, flowKey, provider: provider as OAuth2Provider, addressHash });
      case "callback":
        // POST reaches here only for a form_post provider's callback (the table lists it for no other).
        return request.method === "POST"
          ? formPostCallback(request, { pipeline, flowKey, provider: provider as OAuth2Provider, addressHash })
          : callback(request, { pipeline, flowKey, provider: provider as OAuth2Provider, addressHash });
      case "handshake":
        return handshake(request, { config, cookies, macKey, pipeline });
      case "token":
        return tokenRoute(request, refresh());
      case "signout":
        return signOutRoute(request, refresh());
      case "me":
        return handleMe(request, selfService());
      case "sessions":
        return handleSessions(request, selfService());
      case "revoke":
        return handleRevokeSession(request, selfService());
      case "revokeAll":
        return handleRevokeAllSessions(request, selfService());
      case "delete":
        return handleDeleteAccount(request, selfService());
      case "unlink":
        return handleUnlinkAccount(request, selfService());
      case "accountName":
        return handleAccountName(request, selfService());
      case "accountUsername":
        return handleAccountUsername(request, selfService());
      case "link":
        return handleLinkStart(request, { ...selfService(), provider: provider as OAuth2Provider, secrets, flowKey, cookies });
      case "hubAuthorize":
        return hubAuthorize(request, hub());
      case "hubToken":
        return hubToken(request, hub());
      case "hubDiscovery":
        return hubDiscovery(config);
      case "jwks": {
        const response = new Response(pieces.jwks, { status: 200, headers: { "Content-Type": "application/json" } });
        publicResponses.add(response);
        return response;
      }
      case "passkeyRegisterOptions":
      case "passkeyRegisterVerify":
      case "passkeySignInOptions":
      case "passkeySignInVerify":
      case "passkeyReverifyOptions":
      case "passkeyReverifyVerify":
      case "passkeyList":
      case "passkeyRename":
      case "passkeyRemove":
        return passkeys(route.name);
      case "organizations":
      case "organizationDetail":
      case "organizationUpdate":
      case "organizationDelete":
      case "organizationMembers":
      case "organizationSetRole":
      case "organizationRemoveMember":
      case "organizationLeave":
      case "organizationInvitations":
      case "organizationInvitationCreate":
      case "organizationInvitationRevoke":
      case "invitationPreview":
      case "invitationAccept":
        return handleOrganizations(route.name satisfies OrganizationRouteName, request, selfService());
      case "organizationActive":
        return handleSetActiveOrganization(request, { ...selfService(), storage, cookies, pipeline });
      case "passkeySignUpStart":
      case "passkeySignUpOptions":
      case "passkeySignUpVerify": {
        if (keys.emailKey === undefined) throw new Error("auth.handler: the email-challenge key was not derived");
        return handlePasskeySignUp(route.name satisfies PasskeySignUpRouteName, request, { ...selfService(), storage, cookies, flowKey, emailKey: keys.emailKey, pipeline });
      }
      case "emailSignInCode":
      case "emailVerify":
      case "emailVerifyLink": {
        if (keys.emailKey === undefined) throw new Error("auth.handler: the email-challenge key was not derived");
        return handleEmail(route.name satisfies EmailRouteName, request, { ...selfService(), storage, cookies, flowKey, emailKey: keys.emailKey, pipeline });
      }
      case "emailSignUp":
      case "emailSignInPassword":
      case "emailResetRequest":
      case "emailResetComplete":
      case "emailPasswordChange":
      case "emailAdd":
      case "emailAddVerify":
      case "emailReverifyPassword":
      case "emailReverifyCode":
      case "emailReverifyVerify":
      case "usernameSignIn": {
        // The two address routes and the identity code run with passwords off too, and hash nothing; the others need the pepper.
        const addOnly = (ADD_EMAIL_ROUTES as readonly string[]).includes(route.name);
        if (keys.emailKey === undefined || (!addOnly && pieces.pepper === null)) throw new Error("auth.handler: the email-challenge key or the pepper is missing");
        return handlePassword(route.name satisfies PasswordRouteName, request, {
          ...selfService(),
          storage,
          cookies,
          flowKey,
          emailKey: keys.emailKey,
          pipeline,
          pepper: pieces.pepper,
        });
      }
      case "secondFactorStart":
      case "secondFactorConfirm":
      case "secondFactorRegenerate":
      case "secondFactorRemove": {
        const { secondFactorSecretKey } = keys;
        if (secondFactorSecretKey === undefined) throw new Error("auth.handler: the second-factor keys were not derived");
        return handleSecondFactor(route.name satisfies SecondFactorRouteName, request, {
          ...selfService(),
          storage: storage as Parameters<typeof handleSecondFactor>[2]["storage"],
          secretKey: secondFactorSecretKey,
          previousSecretKey: keys.secondFactorPreviousKey ?? null,
          // Set-up during sign-in under secondFactor.required takes the pending cookie in place of a session (ARC-0117).
          ...(keys.signInKey === undefined ? {} : { pending: { signInKey: keys.signInKey, cookies, pipeline, storage } }),
        });
      }
      case "secondStepRead":
      case "secondStepVerify":
      case "secondStepCancel": {
        const { secondFactorSecretKey, signInKey } = keys;
        if (secondFactorSecretKey === undefined || signInKey === undefined) {
          throw new Error("auth.handler: the second-factor keys were not derived");
        }
        return handleSecondStep(route.name satisfies SecondStepRouteName, request, {
          ...selfService(),
          storage: storage as Parameters<typeof handleSecondStep>[2]["storage"],
          cookies,
          signInKey,
          secretKey: secondFactorSecretKey,
          previousSecretKey: keys.secondFactorPreviousKey ?? null,
          flowKey,
          pipeline,
        });
      }
      case "secondFactorReverify": {
        const { secondFactorSecretKey } = keys;
        if (secondFactorSecretKey === undefined) throw new Error("auth.handler: the second-factor keys were not derived");
        return handleSecondFactorReverify(request, {
          ...selfService(),
          storage: storage as Parameters<typeof handleSecondFactorReverify>[1]["storage"],
          cookies,
          pipeline,
          secretKey: secondFactorSecretKey,
          previousSecretKey: keys.secondFactorPreviousKey ?? null,
        });
      }
      default:
        return handleAdmin(route.name satisfies AdminRouteName, request, admin());
    }
  }

  return async function handler(request: Request, context: AuthHandlerContext): Promise<Response> {
    const wired = readWiring(request, context, operations, needsSender);
    let response: Response;
    try {
      // Read once, and only in connection-address mode: in proxy mode the member is ignored.
      const connectionAddress = pieces.proxySecret === null ? (wired.context.connectionAddress ?? null) : null;
      response = await serve(request, wired.storage, connectionAddress, wired.context.onInvitationCreated, withLocalAuthSide(wired.context.sendEmail ?? configSender, wired.localAuthSide));
    } catch {
      logger("handler.failed", "unavailable");
      response = json(new AuthError("unavailable"));
    }
    const hubPath = hubPaths.has(new URL(request.url).pathname);
    return withCacheHeaders(response, publicResponses.has(response) ? JWKS_CACHE_CONTROL : PRIVATE_NO_STORE, hubPath);
  }
}
