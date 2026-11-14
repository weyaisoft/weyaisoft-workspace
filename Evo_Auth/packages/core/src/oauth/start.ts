// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0013 REQ-0014 REQ-0016 REQ-0019 REQ-0052 REQ-0065 REQ-0075 REQ-0081 ARC-0009 ARC-0011 ARC-0014 ARC-0026 ARC-0032 ARC-0033 ARC-0035 ARC-0037 IMP-0035
// GET {basePath}/{provider}/start (ARC-0009): makes the state, the PKCE verifier and the nonce (ARC-0042), seals the
// attempt into the oauth cookie and sends the browser to the provider. A plain start stores nothing and counts toward
// no bucket; only a refused redirect parameter touches storage, through the two redirect_fallback buckets and their
// event (ARC-0014).
// intent=reverify first runs reverify start's read on the refresh values whose MAC verifies (ARC-0037), and without
// one makes no storage call at all. intent=link is refused with 400 invalid_request and no cookie: a link starts only
// with the same-origin POST {basePath}/{provider}/link (ARC-0048), which seals its attempt through sealAttempt below. No decision reads Sec-Fetch-Mode, Accept, Accept-Language or User-Agent, and no
// response echoes a request header or query value except the validated redirect target, sealed in the cookie. The
// provider's authorizationUrl may be an app's own code (ARC-0040): a throw or a result that is not absolute URL text
// is the generic oauth_failed, logged by event name only. This file also holds the context both OAuth routes take and
// the response helpers they share.

import { recordRedirectFallback } from "../audit/index.js";
import { type AuthConfig, isValidatedConfig } from "../config/validate.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { base64urlEncode } from "../crypto/encoding.js";
import { codeChallengeS256, newCodeVerifier, newState, randomBytes } from "../crypto/random.js";
import { AuthError, renderAuthError } from "../errors/index.js";
import type { Logger } from "../log/index.js";
import type { PipelineContext } from "../pipeline/index.js";
import type { AuthorizationUrlInput, Provider } from "../providers/index.js";
import { validateRedirect } from "../redirect/index.js";
import { type AuthSecrets, type ProviderCredentials, isAuthSecrets } from "../secrets/index.js";
import type { Storage } from "../storage/index.js";
import { type FlowContext, type FlowIntent, openRerun, sealFlow } from "./flow-cookie.js";
import { startReverification } from "./reverify.js";

/**
 * What the OAuth routes take besides the request: pieces the fetch handler builds once, and nothing from the request.
 * The signing pipeline's context carries the validated config, the auth-role secrets (whose providerCredentials gives
 * the route's client id and secret), the storage adapter, the cookie jar, the refresh MAC key, the logger and the
 * clock, so the routes read them from there and the two can never disagree.
 */
export interface OAuthRouteContext {
  /** The signing pipeline's context; the callback hands it to issueSession unchanged. */
  readonly pipeline: PipelineContext;
  /** The oauth cookie's sealing key: deriveOAuthFlowKey(secrets.masterSecret()). */
  readonly flowKey: CryptoKey;
  /** The route's provider: one of config.providers, the very object the config holds. */
  readonly provider: Provider;
  /** The client address's HMAC (resolveClientAddress's addressHash), the subject of the per-address buckets. */
  readonly addressHash: string;
}

/** The context as the routes use it: each member read once and checked. */
export interface RouteContext {
  readonly pipeline: PipelineContext;
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  readonly storage: Storage;
  readonly cookies: AuthCookieJar;
  readonly macKey: CryptoKey;
  readonly logger: Logger;
  readonly clock: () => number;
  readonly flowKey: CryptoKey;
  readonly provider: Provider;
  readonly credentials: ProviderCredentials;
  readonly addressHash: string;
}

// A wrong context is a fault in the code that built it, never something a request can cause, so it throws a TypeError
// naming the member and never its value.
function fault(route: string, member: string, rule: string): TypeError {
  return new TypeError(`${route}: ${member} must be ${rule}`);
}

function requireFunctions(value: unknown, names: readonly string[], route: string, member: string, rule: string): void {
  if (value === null || typeof value !== "object") throw fault(route, member, rule);
  for (const name of names) {
    if (typeof (value as Record<string, unknown>)[name] !== "function") throw fault(route, `${member}.${name}`, "a function");
  }
}

/** Reads each member of ctx and of ctx.pipeline once, checks it, and returns the copies the route uses. */
export function readRouteContext(ctx: OAuthRouteContext, route: string, storageNames: readonly string[]): RouteContext {
  if (ctx === null || typeof ctx !== "object") throw fault(route, "ctx", "an object");
  const pipeline: unknown = ctx.pipeline;
  const flowKey: unknown = ctx.flowKey;
  const provider: unknown = ctx.provider;
  const addressHash: unknown = ctx.addressHash;
  if (pipeline === null || typeof pipeline !== "object") throw fault(route, "ctx.pipeline", "the signing pipeline's context");
  const source = pipeline as PipelineContext;
  const config: unknown = source.config;
  const secrets: unknown = source.secrets;
  const storage: unknown = source.storage;
  const cookies: unknown = source.cookies;
  const macKey: unknown = source.macKey;
  const logger: unknown = source.logger;
  const clock: unknown = source.clock;

  if (!isValidatedConfig(config)) throw fault(route, "ctx.pipeline.config", "the object validateConfig returned");
  if (!isAuthSecrets(secrets)) throw fault(route, "ctx.pipeline.secrets", "the auth-role object from fromEnv");
  requireFunctions(storage, storageNames, route, "ctx.pipeline.storage", "the storage adapter");
  requireFunctions(cookies, ["read", "oauth", "clearOAuth", "signedOut", "verifiedCandidates"], route, "ctx.pipeline.cookies", "the jar createCookies returned");
  if (!(macKey instanceof CryptoKey) || macKey.algorithm.name !== "HMAC") throw fault(route, "ctx.pipeline.macKey", "the refresh MAC key");
  if (typeof logger !== "function") throw fault(route, "ctx.pipeline.logger", "a function");
  if (typeof clock !== "function") throw fault(route, "ctx.pipeline.clock", "a function");
  if (!(flowKey instanceof CryptoKey) || flowKey.algorithm.name !== "AES-GCM") throw fault(route, "ctx.flowKey", "the key from deriveOAuthFlowKey");
  if (!config.providers.some((listed) => listed === provider)) throw fault(route, "ctx.provider", "one of the config's providers");
  const routeProvider = provider as Provider;
  if (typeof addressHash !== "string" || addressHash.length === 0) throw fault(route, "ctx.addressHash", "the client address's HMAC");
  const credentials = secrets.providerCredentials(routeProvider.id);
  if (credentials === null) throw fault(route, "ctx.pipeline.secrets", "holding credentials for the route's provider");
  return {
    pipeline: source,
    config,
    secrets,
    storage: storage as Storage,
    cookies: cookies as AuthCookieJar,
    macKey,
    logger: logger as Logger,
    clock: clock as () => number,
    flowKey,
    provider: routeProvider,
    credentials,
    addressHash,
  };
}

/** Every OAuth route response is personal and single-use, so nothing may cache it. */
export const NO_STORE = "no-store";

/** The provider's callback address, the redirect_uri of both the authorize request and the code exchange. */
export function callbackUrl(config: AuthConfig, provider: Provider): string {
  return `${config.publicUrl}/${provider.id}/callback`;
}

/** The sealing context for the oauth cookie at the current time. */
export function flowContext(route: RouteContext): FlowContext {
  return { key: route.flowKey, cookieName: route.cookies.names.oauth, nowMs: route.clock() };
}

/**
 * The route's refusal: the error rendered as a GET navigation (a 303 to signInUrl with error=code, Retry-After for
 * rate_limited), with exactly the Set-Cookie lines given and Cache-Control: no-store.
 */
export function refusal(route: RouteContext, error: AuthError, setCookie: readonly string[]): Response {
  const rendered = renderAuthError(error, { navigation: true, publicUrl: route.config.publicUrl, signInUrl: route.config.signInUrl });
  const headers = new Headers(rendered.headers);
  for (const line of setCookie) headers.append("Set-Cookie", line);
  headers.set("Cache-Control", NO_STORE);
  return new Response(null, { status: rendered.status, headers });
}

/** A redirect to `location` with exactly the Set-Cookie lines given and Cache-Control: no-store. */
export function redirect(status: 302 | 303, location: string, setCookie: readonly string[]): Response {
  const headers = new Headers({ Location: location, "Cache-Control": NO_STORE });
  for (const line of setCookie) headers.append("Set-Cookie", line);
  return new Response(null, { status, headers });
}

export function requireRequest(request: unknown, route: string): asserts request is Request {
  if (!(request instanceof Request)) throw new TypeError(`${route}: request must be a Request`);
}

const START_STORAGE = ["reverifyStart", "hitRateLimit", "recordEvent"] as const;

/** True when the query asks for a link: a GET never starts one (ARC-0048). */
function asksForLink(params: URLSearchParams): boolean {
  return params.getAll("intent").includes("link");
}

/** The intent of a start: absent or signin is a plain sign-in, reverify a reverification; anything else is refused. */
function readIntent(params: URLSearchParams): Extract<FlowIntent, "signin" | "reverify"> | null {
  const values = params.getAll("intent");
  if (values.length === 0) return "signin";
  if (values.length > 1) return null;
  return values[0] === "signin" || values[0] === "reverify" ? values[0] : null;
}

/**
 * The provider's authorize URL for this attempt, or null when the provider's function throws or returns anything but
 * text that parses as an absolute URL. The parsed form is what goes into the Location header, so nothing the provider
 * returned reaches the response unparsed.
 */
export function providerLocation(provider: Provider, input: AuthorizationUrlInput): string | null {
  try {
    const location: unknown = provider.authorizationUrl(input);
    if (typeof location !== "string") {
      // An async function's promise is the wrong shape too; its rejection is settled here so it is never unhandled.
      if (location !== null && typeof location === "object") Promise.resolve(location).catch(() => undefined);
      return null;
    }
    return new URL(location).href;
  } catch {
    return null;
  }
}

/** What sealAttempt needs besides the attempt's own members: nothing from the request. */
export interface AttemptPieces {
  readonly config: AuthConfig;
  readonly provider: Provider;
  readonly credentials: ProviderCredentials;
  /** The sealing context at the current time: flowContext for a route, or the same three members. */
  readonly flow: FlowContext;
}

/**
 * Makes one attempt's state, PKCE verifier and nonce, seals them with the redirect, the intent and the session id
 * into the oauth cookie's value, and asks the provider for its authorize URL; the provider is asked to reauthenticate
 * for every intent but signin (ARC-0040). Returns the sealed value and the parsed URL, or null when the provider's
 * authorizationUrl fails. The start route and the link start (ARC-0048) both seal through here.
 */
export async function sealAttempt(
  pieces: AttemptPieces,
  attempt: { readonly redirect: string; readonly intent: FlowIntent; readonly sessionId: string | null; readonly rerunStartedAt?: number | null },
): Promise<{ readonly sealed: string; readonly location: string } | null> {
  const { config, provider, credentials } = pieces;
  const state = newState();
  const codeVerifier = newCodeVerifier();
  // The OpenID Connect nonce (ARC-0042): 32 random bytes, made at every start whatever the provider's kind, sealed
  // beside the state and the verifier, and compared with the id_token's by an oidc() provider.
  const nonce = base64urlEncode(randomBytes(32));
  const sealed = await sealFlow(pieces.flow, {
    state,
    codeVerifier,
    nonce,
    provider: provider.id,
    redirect: attempt.redirect,
    intent: attempt.intent,
    sessionId: attempt.sessionId,
    rerunStartedAt: attempt.rerunStartedAt ?? null,
  });
  const location = providerLocation(provider, {
    clientId: credentials.clientId,
    state,
    codeChallenge: await codeChallengeS256(codeVerifier),
    redirectUri: callbackUrl(config, provider),
    nonce,
    reauthenticate: attempt.intent !== "signin",
  });
  return location === null ? null : { sealed, location };
}

/**
 * The start route. Answers 302 to the provider's authorize URL with the oauth cookie; for intent=reverify the provider
 * is asked to reauthenticate (github() adds prompt=select_account) and the cookie seals intent reverify with the
 * session id reverifyStart accepted. A provider whose authorizationUrl fails gets oauth_failed with no cookie set.
 * A reverification refused (no valid candidate, or no live match) gets the generic oauth_failed refusal with no cookie
 * set or cleared; one whose token was a reused one revoked the session and gets refresh_reuse with the signed-out
 * cookies. intent=link is 400 invalid_request as an API answer with no cookie (ARC-0048); any other intent but signin
 * or reverify is invalid_request rendered as a navigation. A storage failure is unavailable with no cookie.
 * The redirect parameter is validated only when present; an absent one seals afterSignInUrl and touches no bucket. A
 * reverify start takes a relative redirect only, and a refused one falls back with no bucket and no event.
 */
export async function start(request: Request, ctx: OAuthRouteContext): Promise<Response> {
  const route = readRouteContext(ctx, "start", START_STORAGE);
  requireRequest(request, "start");
  const { config, cookies, logger, provider } = route;
  const params = new URL(request.url).searchParams;

  if (asksForLink(params)) {
    // A link is started only by the same-origin POST; this answer is the API refusal, not a navigation, and sets no
    // cookie (ARC-0048).
    logger("oauth.start_refused", "invalid_request");
    const rendered = renderAuthError(new AuthError("invalid_request"), { navigation: false, publicUrl: config.publicUrl, signInUrl: config.signInUrl });
    rendered.headers.set("Cache-Control", NO_STORE);
    return rendered;
  }
  const intent = readIntent(params);
  if (intent === null) {
    logger("oauth.start_refused", "invalid_request");
    return refusal(route, new AuthError("invalid_request"), []);
  }

  try {
    let sessionId: string | null = null;
    if (intent === "reverify") {
      const reverification = await startReverification(request.headers.get("cookie"), route.macKey, cookies, route.storage);
      if (reverification.outcome === "reuse") {
        logger("oauth.start_refused", "refresh_reuse");
        return refusal(route, new AuthError("refresh_reuse"), cookies.signedOut());
      }
      if (reverification.outcome !== "accepted") {
        logger("oauth.start_refused", "oauth_failed");
        return refusal(route, new AuthError("oauth_failed"), []);
      }
      sessionId = reverification.sessionId;
    }

    // An absent parameter is the default target, not a refused one: no check, no bucket and no event. Two or more
    // values are refused like any other unusable value. A reverification returns to a path on this site, so it takes
    // relative paths only (ARC-0037), and like every reverify start it touches no bucket: a refused value falls back
    // with no redirect_fallback event (REQ-0019).
    let target = config.afterSignInUrl;
    if (params.has("redirect")) {
      const values = params.getAll("redirect");
      const reverify = intent === "reverify";
      const checked = validateRedirect(values.length === 1 ? values[0] : undefined, { config, relativeOnly: reverify });
      target = checked.target;
      if (checked.fellBack && !reverify) await recordRedirectFallback(route.storage, route.addressHash, config.rateLimits);
    }

    // A reverification the hub's authorize started finds that rerun sealed in the oauth cookie, for the same way back,
    // and carries its start time through the attempt (ARC-0051). Nothing in the query can add or remove it.
    let rerunStartedAt: number | null = null;
    if (intent === "reverify") {
      const pending = await openRerun(flowContext(route), cookies.read(request.headers.get("cookie")).oauth);
      if (pending !== null && pending.redirect === target) rerunStartedAt = pending.startedAt;
    }

    const attempt = await sealAttempt(
      { config, provider, credentials: route.credentials, flow: flowContext(route) },
      { redirect: target, intent, sessionId, rerunStartedAt },
    );
    if (attempt === null) {
      logger("oauth.provider_failed", "oauth_failed");
      return refusal(route, new AuthError("oauth_failed"), []);
    }
    return redirect(302, attempt.location, [cookies.oauth(attempt.sealed)]);
  } catch {
    logger("oauth.start_failed", "unavailable");
    return refusal(route, new AuthError("unavailable"), []);
  }
}
