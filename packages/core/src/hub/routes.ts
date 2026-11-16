// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0108 REQ-0111 REQ-0112 REQ-0113 ARC-0050 ARC-0051 ARC-0052 ARC-0053 ARC-0055 IMP-0067 IMP-0070
// The hub's three routes (ARC-0051, REQ-0105): GET {basePath}/oidc/authorize, POST {basePath}/oidc/token and GET
// {basePath}/.well-known/openid-configuration. The fetch handler puts them in its route table only in hub mode, has
// matched the path and method, and sets the headers every one of their responses carries (frame-ancestors 'none').
//
// Both request routes decide the client first, with checkClient (ARC-0050), which is pure: no storage call is made for
// a request whose client_id and redirect_uri the rule refuses, beyond the one hit its refusal counts. Each refusal
// counts one hit on the route's bucket (ARC-0011's callback_refusal pattern): authorize per address; token per client
// and address once the client rule accepted the client, and per address before that. A success never counts; a
// request that finds the bucket tripped is refused as rate_limited and not counted again. The answers are the ones
// ARC-0051 gives in its order: a tripped bucket comes before every other refusal, because a refusal's own hit then
// answers rate_limited.
//
// A person with no live hub session signs in at the hub: with one way in straight at its one provider's start, with
// more than one (counting the passkey as one when passkeys are on) through the hub's sign-in page (ARC-0055). A refusal found before the redirect is validated is the refused-site page,
// which quotes nothing of the request.
//
// Nothing a response says quotes the request, except the validated redirect_uri and the state it was given, and the
// sign-in page, which names the validated client origin and links back to this request rebuilt from its checked
// values. The code
// leaves the hub only in the redirect to that redirect_uri: it is not logged, not stored (only its SHA-256 is) and not
// put in any other Location. Log lines carry an event name and a reason code only.

import type { AuthConfig } from "../config/validate.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { base64urlEncode, deriveOAuthFlowKey, randomBytes, sha256, timingSafeEqual } from "../crypto/index.js";
import { AuthError, renderAuthError } from "../errors/index.js";
import { KeysError, loadSigningKey } from "../keys/index.js";
import type { Logger } from "../log/index.js";
import { type FlowContext, type PendingRerun, openRerun, sealRerun } from "../oauth/flow-cookie.js";
import { EVO_HUB_PATHS } from "../providers/oidc.js";
import { type RateLimitStorage, checkAddressBuckets, clientAddressSubject, countRefusal } from "../ratelimit/index.js";
import { validateRedirect } from "../redirect/index.js";
import { type AuthSecrets, SecretsError, type SigningKeyEntry } from "../secrets/index.js";
import { lastSignInAt } from "../storage/flows/reverify.js";
import type { CheckSessionOutcome, Storage } from "../storage/index.js";
import { checkClient } from "./clients.js";
import { ID_TOKEN_LIFETIME_SECONDS, mintIdToken } from "./id-token.js";
import { chooserPage, hubPagePolicy, refusedPage } from "./page.js";

/** The hub's paths under basePath (ARC-0051). authorize and token are the ones evoHub() builds from a hub's publicUrl. */
export const HUB_PATHS = Object.freeze({
  authorize: EVO_HUB_PATHS.authorize,
  token: EVO_HUB_PATHS.token,
  discovery: "/.well-known/openid-configuration",
});

/**
 * Every storage operation the hub's routes call: the code store, the session reads for a rerun, the user's accounts for
 * the rerun's provider, and the buckets.
 */
export const HUB_STORAGE_OPERATIONS = Object.freeze(["issueAuthCode", "redeemAuthCode", "reverifyStart", "checkSession", "getSelf", "hitRateLimit"] as const satisfies readonly (keyof Storage)[]);

/** The headers every response of the three routes carries: the hub's pages are never framed (review 12 section 7). */
export const HUB_RESPONSE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
});

/**
 * Whether a Content-Security-Policy value is one policy whose frame-ancestors directive is exactly 'none'. The value is
 * parsed as CSP parses a policy: directives split on ";", each a name (compared in ASCII lower case) and its values
 * split on ASCII whitespace, the first directive of a name the one that counts. A value with a comma (more than one
 * policy), no frame-ancestors directive, or one with any other source list, such as 'none' with a host added, is not.
 */
export function holdsFrameAncestorsNone(policy: string | null): boolean {
  if (policy === null || policy.includes(",")) return false;
  for (const directive of policy.split(";")) {
    const tokens = directive.split(/[\t\n\f\r ]+/).filter((token) => token !== "");
    const [name, ...values] = tokens;
    if (name === undefined || name.toLowerCase() !== "frame-ancestors") continue;
    return values.length === 1 && values[0] === "'none'";
  }
  return false;
}

/**
 * Sets the hub's headers on a response of one of its paths (ARC-0051): Referrer-Policy: no-referrer, and
 * Content-Security-Policy: frame-ancestors 'none' unless the route sent its own policy that holds that directive
 * exactly, as the hub's pages do. A policy without it is replaced, never trusted.
 */
export function applyHubHeaders(headers: Headers): void {
  for (const [name, value] of Object.entries(HUB_RESPONSE_HEADERS)) {
    if (name === "Content-Security-Policy" && holdsFrameAncestorsNone(headers.get(name))) continue;
    headers.set(name, value);
  }
}

/** What the hub's routes take: pieces the fetch handler built for this request. Nothing in it comes from the request. */
export interface HubRouteContext {
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  readonly storage: Pick<Storage, (typeof HUB_STORAGE_OPERATIONS)[number]> & RateLimitStorage;
  readonly cookies: AuthCookieJar;
  /** The refresh MAC key: the hub's own session is read only through refresh values whose MAC verifies. */
  readonly macKey: CryptoKey;
  readonly logger: Logger;
  readonly clock: () => number;
  /** The client address's HMAC: the subject of the authorize bucket, and with the client of the token bucket. */
  readonly addressHash: string;
}

const NO_STORE = "no-store";

/** A SHA-256 or an S256 code challenge: 32 bytes as 43 base64url characters. */
const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;
/** The longest state and nonce (review 12 section 9, choice 3). */
const MAX_STATE_OR_NONCE = 255;
/** max_age: whole seconds, written as digits only. */
const MAX_AGE = /^[0-9]{1,10}$/;
/** A PKCE code_verifier: 43 to 128 unreserved characters (RFC 7636 section 4.1). */
const CODE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
/** The largest token request body read, in bytes (ARC-0051). */
export const MAX_TOKEN_BODY_BYTES = 4096;
const FORM_TYPE = "application/x-www-form-urlencoded";

/** The value of a parameter given exactly once, or undefined when it is absent or repeated. */
function single(params: URLSearchParams, name: string): string | undefined {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] : undefined;
}

/** 1 to 255 printable ASCII characters (U+0020 to U+007E), the bound of state and nonce. */
function isStateOrNonce(value: string | undefined): value is string {
  if (value === undefined || value.length === 0 || value.length > MAX_STATE_OR_NONCE) return false;
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x20 || unit > 0x7e) return false;
  }
  return true;
}

/** A redirect with Cache-Control: no-store and exactly the Set-Cookie lines given. */
function redirectTo(status: 302 | 303, location: string, setCookie: readonly string[] = []): Response {
  const headers = new Headers({ Location: location, "Cache-Control": NO_STORE });
  for (const line of setCookie) headers.append("Set-Cookie", line);
  return new Response(null, { status, headers });
}

/**
 * A refusal shown on the hub: a 303 to the hub's own signInUrl with error=<code> (Retry-After for rate_limited), never a
 * redirect to the requesting site, quoting nothing of the request (review 12 section 9, choice 2).
 */
function shownOnHub(config: AuthConfig, error: AuthError, setCookie: readonly string[] = []): Response {
  const rendered = renderAuthError(error, { navigation: true, publicUrl: config.publicUrl, signInUrl: config.signInUrl });
  const headers = new Headers(rendered.headers);
  for (const line of setCookie) headers.append("Set-Cookie", line);
  headers.set("Cache-Control", NO_STORE);
  return new Response(null, { status: rendered.status, headers });
}

/** An HTML page of the hub's, with its whole policy and no-store; the handler adds the referrer header. */
async function hubPage(status: 200 | 400, html: string): Promise<Response> {
  const headers = { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": await hubPagePolicy(), "Cache-Control": NO_STORE };
  return new Response(html, { status, headers });
}

/**
 * A refusal found before the redirect is validated (ARC-0051, ARC-0055): one hit on the authorize bucket, then the
 * refused-site page with invalid_request's status, the same bytes whatever the request held; or rate_limited on the
 * hub when that hit tipped the bucket over.
 */
async function refusedSite(ctx: HubRouteContext): Promise<Response> {
  const error = await counted(ctx, "authorize", new AuthError("invalid_request"));
  ctx.logger("hub.authorize_refused", error.code);
  if (error.code === "rate_limited") return shownOnHub(ctx.config, error);
  return hubPage(400, await refusedPage(ctx.config.publicUrl));
}

/** The JSON refusal of the token route ({error}), with Retry-After for rate_limited. */
function tokenRefusal(config: AuthConfig, error: AuthError): Response {
  const rendered = renderAuthError(error, { navigation: false, publicUrl: config.publicUrl, signInUrl: config.signInUrl });
  rendered.headers.set("Cache-Control", NO_STORE);
  return rendered;
}

/**
 * Counts one refusal on the route's bucket for `subject` (the address, or for the token bucket of an accepted client
 * the client and address); the bucket's answer when the hit tipped it over, the refusal otherwise.
 */
async function counted(ctx: HubRouteContext, bucket: "authorize" | "token", error: AuthError, subject: string = ctx.addressHash): Promise<AuthError> {
  const hit = await countRefusal(ctx.storage, bucket, subject, ctx.config.rateLimits);
  if (hit.outcome === "rate_limited") return new AuthError("rate_limited", { retryAfterSeconds: hit.retryAfterSeconds });
  return error;
}

// ---------------------------------------------------------------------------------------------------------------------
// GET {basePath}/oidc/authorize

/** An authorize request's parameters once each was checked (ARC-0051, review 12 section 9, choices 2 and 3). */
interface AuthorizeRequest {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly nonce: string;
  readonly codeChallenge: string;
  readonly scope: string;
  readonly responseMode: string | undefined;
  /** prompt holds login: the upstream sign-in runs again once before a code is issued. */
  readonly promptLogin: boolean;
  /**
   * max_age in whole seconds, or undefined when absent. Whether it asks for a rerun is decided once the hub session is
   * read (review 14 section 17.1): 0 always does, any other value when the session's sign-in is older than it.
   */
  readonly maxAge: number | undefined;
  /** prompt=none: no page is shown; where one would be needed the answer is login_required to redirect_uri. */
  readonly silent: boolean;
}

/**
 * The parameters after the redirect was validated, or the state that is valid (or undefined) when one breaks the rules:
 * response_type=code; response_mode absent or query; code_challenge_method=S256 (plain is refused) and a code_challenge
 * of 43 base64url characters; state and nonce 1 to 255 printable ASCII characters; a scope holding openid; prompt and
 * max_age at most once, max_age whole seconds; prompt=none never beside login. Every named parameter at most once; any
 * other parameter, and any prompt value but login and none, is ignored.
 */
function readAuthorize(
  params: URLSearchParams,
  clientId: string,
  redirectUri: string,
): { readonly ok: true; readonly request: AuthorizeRequest } | { readonly ok: false; readonly state: string | undefined } {
  const state = single(params, "state");
  const validState = isStateOrNonce(state) ? state : undefined;
  const refused = { ok: false as const, state: validState };

  if (single(params, "response_type") !== "code") return refused;
  const responseMode = params.has("response_mode") ? single(params, "response_mode") : undefined;
  if (params.has("response_mode") && responseMode !== "query") return refused;
  if (single(params, "code_challenge_method") !== "S256") return refused;
  const codeChallenge = single(params, "code_challenge");
  if (codeChallenge === undefined || !BASE64URL_43.test(codeChallenge)) return refused;
  const nonce = single(params, "nonce");
  if (!isStateOrNonce(nonce) || validState === undefined) return refused;
  const scope = single(params, "scope");
  if (scope === undefined || !scope.split(" ").includes("openid")) return refused;
  const prompts = params.getAll("prompt");
  const maxAges = params.getAll("max_age");
  if (prompts.length > 1 || maxAges.length > 1) return refused;
  const maxAge = maxAges[0];
  if (maxAge !== undefined && !MAX_AGE.test(maxAge)) return refused;

  const promptValues = (prompts[0] ?? "").split(" ");
  const promptLogin = promptValues.includes("login");
  const silent = promptValues.includes("none");
  // prompt=none beside another value is invalid (OpenID Connect Core 3.1.2.1). prompt=none beside a max_age is valid;
  // it is answered login_required once the session shows a rerun would be needed.
  if (silent && promptLogin) return refused;
  const request = {
    clientId,
    redirectUri,
    state: validState,
    nonce,
    codeChallenge,
    scope,
    responseMode,
    promptLogin,
    maxAge: maxAge === undefined ? undefined : Number(maxAge),
    silent,
  };
  return { ok: true, request };
}

/**
 * Whether a sign-in at `signedInAtMs` is too old for `maxAge` seconds at `nowMs` (review 14 section 17.1): the whole
 * seconds between them, counted as auth_time is written (milliseconds floored to seconds), are greater than maxAge.
 * Both times are the hub's own, so no skew is allowed for.
 */
function signInTooOld(signedInAtMs: number, nowMs: number, maxAge: number): boolean {
  return Math.floor(nowMs / 1000) - Math.floor(signedInAtMs / 1000) > maxAge;
}

/**
 * The request-object parameter a request carries (OpenID Connect Core 6), named by the error the hub answers it with,
 * or undefined. Only the parameter's presence is looked at: its value is never read, parsed or fetched.
 */
function requestObjectRefusal(params: URLSearchParams): "request_not_supported" | "request_uri_not_supported" | undefined {
  if (params.has("request")) return "request_not_supported";
  if (params.has("request_uri")) return "request_uri_not_supported";
  return undefined;
}

/**
 * The authorize request as a relative path on the hub, rebuilt from the checked parameters only and without prompt and
 * max_age, for the hub's own sign-in or reverification to return to. It is basePath followed by /oidc/authorize and a
 * query URLSearchParams writes, so it is always a path on the hub and never another site; a rerun therefore happens
 * once and returns without asking again.
 */
function authorizePath(config: AuthConfig, request: AuthorizeRequest): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: request.clientId,
    redirect_uri: request.redirectUri,
    scope: request.scope,
    state: request.state,
    nonce: request.nonce,
    code_challenge: request.codeChallenge,
    code_challenge_method: "S256",
  });
  if (request.responseMode !== undefined) query.set("response_mode", request.responseMode);
  return `${config.basePath}${HUB_PATHS.authorize}?${query.toString()}`;
}

/**
 * The passkey link (ARC-0055): with passkeys on, the hub's own signInUrl, resolved against the hub's origin as a
 * navigation refusal resolves it, with `back` (authorizePath's way back, which already passed the redirect rule) set as
 * its redirect parameter, the name the provider starts take. For a rerun it also carries intent=reverify, as a
 * provider's reverification start does, so the hub's React sign-in page confirms the signed-in person with their
 * passkey instead of sending them straight back. The page runs the passkey ceremony and returns to that path, where
 * authorize checks the request again from the start. Undefined with passkeys off, and when signInUrl is an absolute
 * URL on another origin than the hub's: the passkeys and the hub's session live at the hub, and the authorize request
 * is not handed to another site.
 */
function passkeySignInUrl(config: AuthConfig, back: string, reverify: boolean): string | undefined {
  if (!config.passkeys.enabled) return undefined;
  const hub = new URL(config.publicUrl).origin;
  const url = new URL(config.signInUrl, hub);
  if (url.origin !== hub) return undefined;
  if (reverify) url.searchParams.set("intent", "reverify");
  url.searchParams.set("redirect", back);
  return url.href;
}

/** The validated redirect_uri with these parameters set in its query: the only place the hub sends a client to. */
function clientUrl(redirectUri: string, values: Readonly<Record<string, string>>): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(values)) url.searchParams.set(name, value);
  return url.href;
}

function toClient(redirectUri: string, values: Readonly<Record<string, string>>, setCookie: readonly string[] = []): Response {
  return redirectTo(303, clientUrl(redirectUri, values), setCookie);
}

/** error=login_required with the state to redirect_uri: no code, not counted, with exactly the Set-Cookie lines given. */
function loginRequired(ctx: HubRouteContext, authorize: AuthorizeRequest, setCookie: readonly string[] = []): Response {
  ctx.logger("hub.login_required");
  return toClient(authorize.redirectUri, { error: "login_required", state: authorize.state }, setCookie);
}

/** The oauth cookie's sealing context, with the key derived from the master secret as the start route's is. */
async function flowContext(ctx: HubRouteContext): Promise<FlowContext> {
  return { key: await deriveOAuthFlowKey(ctx.secrets.masterSecret()), cookieName: ctx.cookies.names.oauth, nowMs: ctx.clock() };
}

/**
 * The rerun this request started, when the oauth cookie holds one sealed for exactly this way back: the path rebuilt
 * from the request's checked parameters (client_id, redirect_uri, state, nonce, code_challenge, scope and
 * response_mode), so another request, another client or another redirect never matches it. Null otherwise.
 */
async function pendingRerun(request: Request, ctx: HubRouteContext, back: string): Promise<PendingRerun | null> {
  const value = ctx.cookies.read(request.headers.get("cookie")).oauth;
  if (value === null) return null;
  const pending = await openRerun(await flowContext(ctx), value);
  return pending !== null && pending.redirect === back ? pending : null;
}

/**
 * GET {basePath}/oidc/authorize (ARC-0051). In order: the client rule on client_id and redirect_uri (pure; a refusal
 * counts one hit and is the refused-site page); the authorize bucket (tripped: rate_limited on the hub); a request
 * object (request or request_uri, never read: counts one hit and goes to redirect_uri with error=request_not_supported
 * or request_uri_not_supported and the state when it is valid, review 14 section 17.2); the other parameters (a
 * refusal counts one hit and goes to redirect_uri with error=invalid_request and the state when it is valid); the
 * authorize request as a relative redirect, which must pass the redirect rule (ARC-0033) or is refused on the hub; then
 * the hub's own session through the refresh values whose MAC verifies. With no live session (none, ended, or its user
 * banned or deleted) the person signs in at the hub with the authorize request as the redirect: with one provider and
 * passkeys off a 302 to its start, otherwise the hub's sign-in page (ARC-0055). A rerun is asked for by prompt=login,
 * by max_age=0, or by a max_age the session's sign-in time (the auth_time a code would carry) is older than in whole
 * seconds (review 14 section 17.1). A rerun is a 302 to the hub's reverification at the provider of the user's primary
 * account, or, for a user with no account at a listed provider and passkeys on, to the hub's signInUrl with
 * intent=reverify, with the same redirect and the rerun sealed in the oauth cookie with its start time; the chooser is
 * not shown for a rerun. Otherwise a code bound to the request and a 303 to redirect_uri with code and state. Coming
 * back with that sealed rerun, a code is issued only when the hub session's sign-in time is at or after the rerun's
 * start, and otherwise the answer is login_required. With prompt=none, wherever the hub's sign-in (its page or a
 * provider's start) or a rerun would follow, the answer is login_required. A superseded refresh token revokes the hub
 * session and is refresh_reuse on the hub with the signed-out cookies (login_required to redirect_uri with them for
 * prompt=none).
 */
export async function hubAuthorize(request: Request, ctx: HubRouteContext): Promise<Response> {
  const { config, storage, cookies, logger } = ctx;
  const params = new URL(request.url).searchParams;

  const clientId = single(params, "client_id");
  const redirectUri = single(params, "redirect_uri");
  const client = checkClient(config, clientId, redirectUri);
  if (!client.ok) return refusedSite(ctx);
  // checkClient accepted both, so both are the strings it checked.
  const validClient = clientId as string;
  const validRedirect = redirectUri as string;

  const admitted = await checkAddressBuckets(storage, ["authorize"], ctx.addressHash, config.rateLimits);
  if (admitted.outcome === "rate_limited") {
    logger("hub.authorize_refused", "rate_limited");
    return shownOnHub(config, new AuthError("rate_limited", { retryAfterSeconds: admitted.retryAfterSeconds }));
  }

  // A request object is refused before any other parameter is read, so its value never reaches the parser.
  const requestObject = requestObjectRefusal(params);
  if (requestObject !== undefined) {
    const error = await counted(ctx, "authorize", new AuthError("invalid_request"));
    if (error.code === "rate_limited") {
      logger("hub.authorize_refused", error.code);
      return shownOnHub(config, error);
    }
    logger(`hub.authorize_refused.${requestObject}`);
    const state = single(params, "state");
    return toClient(validRedirect, isStateOrNonce(state) ? { error: requestObject, state } : { error: requestObject });
  }

  const read = readAuthorize(params, validClient, validRedirect);
  if (!read.ok) {
    const error = await counted(ctx, "authorize", new AuthError("invalid_request"));
    logger("hub.authorize_refused", error.code);
    if (error.code === "rate_limited") return shownOnHub(config, error);
    return toClient(validRedirect, read.state === undefined ? { error: "invalid_request" } : { error: "invalid_request", state: read.state });
  }
  const authorize = read.request;

  // The way back to this request after the hub's sign-in or reverification: a relative path under the redirect rule.
  const back = authorizePath(config, authorize);
  if (validateRedirect(back, { config, relativeOnly: true }).fellBack) {
    const error = await counted(ctx, "authorize", new AuthError("invalid_request"));
    logger("hub.authorize_refused", error.code);
    return shownOnHub(config, error);
  }
  const startUrl = (providerId: string, reverify: boolean): string => {
    const url = new URL(`${config.publicUrl}/${providerId}/start`);
    if (reverify) url.searchParams.set("intent", "reverify");
    url.searchParams.set("redirect", back);
    return url.href;
  };
  // The hub's own sign-in: with one way in, its one provider's start; with more than one, counting the passkey as one
  // when passkeys are on, the sign-in page, whose links are those starts in configured order, then the passkey link,
  // and whose Cancel returns to the site with access_denied and the state.
  const signIn = async (): Promise<Response> => {
    const [first, ...others] = config.providers;
    if (first === undefined) throw new Error("hubAuthorize: hub mode needs a provider");
    const passkeyHref = passkeySignInUrl(config, back, false);
    if (others.length === 0 && passkeyHref === undefined) return redirectTo(302, startUrl(first.id, false));
    const html = await chooserPage({
      publicUrl: config.publicUrl,
      clientId: authorize.clientId,
      providers: config.providers.map((provider) => ({ label: provider.label, href: startUrl(provider.id, false), icon: provider.icon })),
      passkeyHref,
      cancelHref: clientUrl(authorize.redirectUri, { error: "access_denied", state: authorize.state }),
    });
    return hubPage(200, html);
  };

  // Where the person must sign in at the hub: for prompt=none, which shows no page and starts no sign-in,
  // login_required (OpenID Connect Core 3.1.2.1); otherwise the hub's sign-in.
  const toSignIn = async (): Promise<Response> => (authorize.silent ? loginRequired(ctx, authorize) : signIn());

  const verified = await cookies.verifiedCandidates(request.headers.get("cookie"), ctx.macKey);
  if (verified.sessionId === null || verified.candidates.length === 0) return toSignIn();
  const sessionId = verified.sessionId;

  // A rerun: for prompt=none, which shows no page, login_required once the refresh values are checked; otherwise the
  // upstream sign-in again. The refresh values are checked first in both cases, so reuse still revokes the session.
  // While secondFactor.enabled is on, reverifyStart refuses a user with a confirmed authenticator (ARC-0120): a provider
  // rerun alone would skip the second factor they turned on. For them the rerun becomes a fresh sign-in at the hub (toSignIn), with the hub's own second
  // step, which makes a new session and so a newer auth_time; the way back carries no prompt or max_age, so it does not
  // loop, and a silent request still gets login_required (review 16 section 17 point 12).
  const rerunSignIn = async (): Promise<Response> => {
    const started: { readonly outcome?: unknown } | null | undefined = await storage.reverifyStart(sessionId, verified.candidates);
    if (started?.outcome === "reuse") return refuseReuse(ctx, authorize);
    if (started?.outcome !== "accepted") return toSignIn();
    if (authorize.silent) return loginRequired(ctx, authorize);
    // The hub sends the rerun to the provider of the user's primary account, the earliest linked, chosen here, and never
    // offers another. The reverify callback accepts only an account linked to this session's user (ARC-0037), so
    // another person's account cannot satisfy it; a fresh sign-in at any provider linked to the same user does, as it
    // would on a first sign-in. A passkey reverification stamps this same session, as the reverify callback does, and
    // creates none; the check on the way back below is the same for both.
    const self: { readonly outcome?: unknown; readonly accounts?: readonly { readonly provider?: unknown }[] } | null | undefined =
      await storage.getSelf(sessionId);
    if (self?.outcome !== "found") return toSignIn();
    const accounts = self.accounts ?? [];
    const listed = (account: { readonly provider?: unknown }): boolean => config.providers.some((candidate) => candidate.id === account.provider);
    const provider = config.providers.find((candidate) => candidate.id === accounts[0]?.provider);
    // A user with no account at any listed provider (none at all, or only at providers since removed) reverifies with a
    // passkey when passkeys are on: the hub's sign-in page, told by intent=reverify to confirm the signed-in person
    // rather than send them straight back. Everyone else reruns at the provider of their primary account, as before.
    const target = provider !== undefined ? startUrl(provider.id, true) : accounts.some(listed) ? undefined : passkeySignInUrl(config, back, true);
    if (target === undefined) {
      // The hub no longer lists the provider of the user's primary account, so no rerun can be made through it.
      const error = await counted(ctx, "authorize", new AuthError("oauth_failed"));
      logger("hub.authorize_refused", error.code);
      return shownOnHub(config, error);
    }
    // That this request asked for a rerun, and when the rerun started, travel only sealed in the oauth cookie, bound
    // to this request's way back; the way back itself carries neither.
    const sealed = await sealRerun(await flowContext(ctx), { redirect: back, startedAt: ctx.clock() });
    return redirectTo(302, target, [cookies.oauth(sealed)]);
  };

  // Whether this request asks for a rerun (review 14 section 17.1): prompt=login and max_age=0 always; any other
  // max_age when the whole seconds since the session's sign-in time, the auth_time a code would carry, are more than
  // it. A session that is not live is sent to the rerun too, whose refresh check then answers it as before.
  const { maxAge } = authorize;
  let rerun = authorize.promptLogin || maxAge === 0;
  if (!rerun && maxAge !== undefined) {
    const read: CheckSessionOutcome | null | undefined = await storage.checkSession(sessionId);
    rerun = read?.outcome !== "live" || signInTooOld(lastSignInAt(read.session), ctx.clock(), maxAge);
  }
  if (rerun) return rerunSignIn();

  // Back from a rerun this request started: a code only when the hub session's sign-in time (the later of its
  // createdAt and lastVerifiedAt, the time a code carries as auth_time) is at or after the rerun's start. Both times
  // are in milliseconds; the start is this route's clock and the sign-in time the storage's, with no allowance for
  // skew: a real rerun puts a round trip to the provider between the two, and a disagreement larger than that refuses,
  // which is the safe side. A refused rerun is login_required, not counted, and no code is made or stored.
  const pending = await pendingRerun(request, ctx, back);
  if (pending !== null) {
    const checked: CheckSessionOutcome | null | undefined = await storage.checkSession(sessionId);
    const moved = checked?.outcome === "live" && lastSignInAt(checked.session) >= pending.startedAt;
    if (!moved) {
      // The answer still goes through the refresh values: reuse revokes the session, no live match signs in again.
      const matched: { readonly outcome?: unknown } | null | undefined = await storage.reverifyStart(sessionId, verified.candidates);
      if (matched?.outcome === "reuse") return refuseReuse(ctx, authorize);
      if (matched?.outcome !== "accepted") return toSignIn();
      return loginRequired(ctx, authorize, [cookies.clearOAuth()]);
    }
  }

  // The code: 32 random bytes, of which only the SHA-256 is stored; the code itself goes only to redirect_uri.
  const code = base64urlEncode(randomBytes(32));
  const codeHash = base64urlEncode(await sha256(code));
  const issued: { readonly outcome?: unknown; readonly authTime?: unknown } | null | undefined = await storage.issueAuthCode(sessionId, verified.candidates, {
    codeHash,
    clientId: authorize.clientId,
    redirectUri: authorize.redirectUri,
    codeChallenge: authorize.codeChallenge,
    nonce: authorize.nonce,
  });
  if (issued?.outcome === "issued") {
    // The session changed between the max_age read and the code (its lastVerifiedAt cleared by a link), so the code's
    // auth_time is older than max_age allows: the code is used up here, never sent, and the request reruns.
    if (maxAge !== undefined && !(typeof issued.authTime === "number" && !signInTooOld(issued.authTime, ctx.clock(), maxAge))) {
      await storage.redeemAuthCode(codeHash);
      return rerunSignIn();
    }
    if (pending === null) return toClient(authorize.redirectUri, { code, state: authorize.state });
    // The session changed between the read and the code (its lastVerifiedAt cleared by a link): the code is used up
    // here, never sent, and the answer is the refused rerun's.
    if (!(typeof issued.authTime === "number" && issued.authTime >= pending.startedAt)) {
      await storage.redeemAuthCode(codeHash);
      return loginRequired(ctx, authorize, [cookies.clearOAuth()]);
    }
    return toClient(authorize.redirectUri, { code, state: authorize.state }, [cookies.clearOAuth()]);
  }
  if (issued?.outcome === "reuse") return refuseReuse(ctx, authorize);
  return toSignIn();
}

/**
 * A superseded refresh token revoked the hub session: refresh_reuse on the hub with the signed-out cookies, counted.
 * For prompt=none, which shows no page, the revoked session needs a sign-in, so redirect_uri gets login_required with
 * the signed-out cookies, unless the count tipped the bucket.
 */
async function refuseReuse(ctx: HubRouteContext, authorize: AuthorizeRequest): Promise<Response> {
  const error = await counted(ctx, "authorize", new AuthError("refresh_reuse"));
  ctx.logger("hub.authorize_refused", error.code);
  if (authorize.silent && error.code !== "rate_limited") {
    return toClient(authorize.redirectUri, { error: "login_required", state: authorize.state }, ctx.cookies.signedOut());
  }
  return shownOnHub(ctx.config, error, ctx.cookies.signedOut());
}

// ---------------------------------------------------------------------------------------------------------------------
// POST {basePath}/oidc/token

/** What a token request presented, once the body was read: the five parameters, each given exactly once. */
export interface PresentedGrant {
  readonly code: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeVerifier: string;
}

/** What a redeemed code was bound to (ARC-0052). */
export interface StoredGrant {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
}

/**
 * The three comparisons a redeemed code must pass (ARC-0051, REQ-0112), all three always made: the client id equal;
 * the redirect_uri equal to the stored string unit for unit, before any URL parsing (review 12 section 10), so a tab,
 * a trailing dot, a default port or a change of letter case is a different redirect_uri; and the base64url SHA-256 of
 * the code_verifier equal to the stored challenge (S256), compared in constant time.
 */
export async function grantMatches(stored: StoredGrant, presented: PresentedGrant): Promise<boolean> {
  const sameClient = stored.clientId === presented.clientId;
  const sameRedirect = stored.redirectUri === presented.redirectUri;
  const sameVerifier = await timingSafeEqual(base64urlEncode(await sha256(presented.codeVerifier)), stored.codeChallenge);
  return sameClient && sameRedirect && sameVerifier;
}

/** The media type of a Content-Type header, lower-cased, without its parameters. */
function mediaType(header: string | null): string | null {
  if (header === null) return null;
  return (header.split(";")[0] ?? "").trim().toLowerCase();
}

/** The body as text, read as a stream and abandoned once it passes MAX_TOKEN_BODY_BYTES; null for anything else. */
async function readForm(request: Request): Promise<URLSearchParams | null> {
  if (mediaType(request.headers.get("content-type")) !== FORM_TYPE) return null;
  const stream = request.body;
  if (stream === null) return null;
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!(value instanceof Uint8Array)) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    total += value.byteLength;
    if (total > MAX_TOKEN_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return new URLSearchParams(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return null;
  }
}

/**
 * The five parameters of a token request, each exactly once and non-empty, with grant_type=authorization_code and a
 * code_verifier of RFC 7636's form, so a malformed verifier is refused here, before any code is redeemed.
 */
function readGrant(form: URLSearchParams): PresentedGrant | null {
  if (single(form, "grant_type") !== "authorization_code") return null;
  const code = single(form, "code");
  const clientId = single(form, "client_id");
  const redirectUri = single(form, "redirect_uri");
  const codeVerifier = single(form, "code_verifier");
  if (!code || !clientId || !redirectUri || !codeVerifier) return null;
  if (!CODE_VERIFIER.test(codeVerifier)) return null;
  return { code, clientId, redirectUri, codeVerifier };
}

/**
 * POST {basePath}/oidc/token (ARC-0051), called by an app's server. It reads no cookie and sends no CORS header. In
 * order: the body (application/x-www-form-urlencoded, at most 4,096 bytes, grant_type=authorization_code, code,
 * redirect_uri, client_id and code_verifier each once, the verifier 43 to 128 unreserved characters) and the client
 * rule on client_id and redirect_uri, both pure, whose refusals count against the address alone; the token bucket of
 * the client and address, which every later refusal counts against (tripped: 429 rate_limited); the Origin rule (no Origin header, as from a server, passes; any
 * other Origin than the client's own origin is 403 origin_refused); the signing key, so a misconfigured deployment
 * answers unavailable without using up a code; then redeemAuthCode, which removes the code whatever follows, and
 * grantMatches. Every refusal but rate_limited and unavailable counts one hit. A malformed request or a client the rule
 * refuses is 400 invalid_request; a refusal caused by the code (used, expired, unknown, or a client, redirect_uri or
 * verifier that does not match it) is 400 invalid_grant (review 14 section 17.3); neither says which check failed.
 * Success is 200 with id_token, a throwaway access_token (32 random bytes, not a JWT, never stored or accepted),
 * token_type Bearer and expires_in.
 */
export async function hubToken(request: Request, ctx: HubRouteContext): Promise<Response> {
  const { config, storage, logger } = ctx;
  // Refusals count against the address alone until the client rule accepted the client, so an unchecked client_id
  // never names a bucket; from then on against the client and address (ARC-0011).
  let subject = ctx.addressHash;
  const refuse = async (error: AuthError): Promise<Response> => {
    const answered = await counted(ctx, "token", error, subject);
    logger("hub.token_refused", answered.code);
    return tokenRefusal(config, answered);
  };
  // A refusal caused by the code (used, expired or unknown, or bound to another client, redirect_uri or challenge):
  // invalid_grant (review 14 section 17.3), one answer for every such cause, counted like any other refusal.
  const refuseGrant = async (): Promise<Response> => {
    const hit = await countRefusal(storage, "token", subject, config.rateLimits);
    if (hit.outcome === "rate_limited") {
      logger("hub.token_refused", "rate_limited");
      return tokenRefusal(config, new AuthError("rate_limited", { retryAfterSeconds: hit.retryAfterSeconds }));
    }
    logger("hub.token_refused.invalid_grant");
    return new Response(JSON.stringify({ error: "invalid_grant" }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Cache-Control": NO_STORE },
    });
  };

  const form = await readForm(request);
  const presented = form === null ? null : readGrant(form);
  if (presented === null || !checkClient(config, presented.clientId, presented.redirectUri).ok) {
    return refuse(new AuthError("invalid_request"));
  }
  subject = await clientAddressSubject(presented.clientId, ctx.addressHash);

  const admitted = await checkAddressBuckets(storage, ["token"], subject, config.rateLimits);
  if (admitted.outcome === "rate_limited") {
    logger("hub.token_refused", "rate_limited");
    return tokenRefusal(config, new AuthError("rate_limited", { retryAfterSeconds: admitted.retryAfterSeconds }));
  }

  // The app's server sends no Origin; a browser always does, and only the client's own page may then ask.
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== presented.clientId) return refuse(new AuthError("origin_refused"));

  let signingKey: SigningKeyEntry;
  try {
    signingKey = await loadSigningKey(ctx.secrets);
  } catch (error) {
    if (!(error instanceof KeysError) && !(error instanceof SecretsError)) throw error;
    logger("hub.token_failed", "unavailable");
    return tokenRefusal(config, new AuthError("unavailable"));
  }

  const redeemed = await storage.redeemAuthCode(base64urlEncode(await sha256(presented.code)));
  if (redeemed.outcome !== "redeemed") return refuseGrant();
  if (!(await grantMatches(redeemed, presented))) return refuseGrant();

  // The id_token's preferred_username is the user's username only while usernames.enabled is on; with it off nothing
  // uses a stored name, so the claim is the account's login as before (review 18 section 16, A4).
  const { username, ...claims } = redeemed.user;
  const idToken = await mintIdToken(config, signingKey, {
    clientId: redeemed.clientId,
    userId: redeemed.userId,
    nonce: redeemed.nonce,
    authTime: redeemed.authTime,
    user: config.usernames.enabled && typeof username === "string" ? { ...claims, login: username } : claims,
    issuedAtMs: ctx.clock(),
  });
  const body = {
    access_token: base64urlEncode(randomBytes(32)),
    token_type: "Bearer",
    id_token: idToken,
    expires_in: ID_TOKEN_LIFETIME_SECONDS,
  };
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": NO_STORE } });
}

// ---------------------------------------------------------------------------------------------------------------------
// GET {basePath}/.well-known/openid-configuration

/** The claims an id_token can carry (ARC-0053), as the discovery document lists them. */
export const ID_TOKEN_CLAIMS = Object.freeze([
  "iss",
  "sub",
  "aud",
  "iat",
  "exp",
  "nonce",
  "auth_time",
  "name",
  "preferred_username",
  "picture",
  "email",
  "email_verified",
] as const);

/**
 * The hub's discovery document (ARC-0051): its issuer, publicUrl, and the endpoints under it, with what it supports:
 * the code flow with the query response mode, PKCE S256 only, public clients only (none at the token endpoint, which
 * evoHub() expects), ES256 id_tokens and the claims they carry. No user-info endpoint, and no request objects.
 */
export function discoveryDocument(config: AuthConfig): Record<string, unknown> {
  return {
    issuer: config.publicUrl,
    authorization_endpoint: `${config.publicUrl}${HUB_PATHS.authorize}`,
    token_endpoint: `${config.publicUrl}${HUB_PATHS.token}`,
    jwks_uri: `${config.publicUrl}${EVO_HUB_PATHS.jwks}`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["ES256"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["openid", "profile", "email"],
    claims_supported: [...ID_TOKEN_CLAIMS],
    // Request objects are not supported (review 14 section 17.2); an absent request_uri_parameter_supported would mean
    // true by the Discovery default.
    request_parameter_supported: false,
    request_uri_parameter_supported: false,
  };
}

/** GET {basePath}/.well-known/openid-configuration: the discovery document as JSON. Reads no storage and no cookie. */
export function hubDiscovery(config: AuthConfig): Response {
  return new Response(JSON.stringify(discoveryDocument(config)), { status: 200, headers: { "Content-Type": "application/json" } });
}
