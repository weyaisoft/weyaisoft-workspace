// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0013 REQ-0014 REQ-0019 REQ-0052 REQ-0065 REQ-0075 REQ-0081 ARC-0006 ARC-0009 ARC-0011 ARC-0026 ARC-0032 ARC-0034 ARC-0035 ARC-0037 IMP-0035
// GET {basePath}/{provider}/callback (ARC-0009): requires the oauth cookie and opens it against the query's state,
// then exchanges the code with the authorize request's redirect_uri, reads the profile, bounds it with the access
// token's claim rules (ARC-0006), and either signs in through the signing pipeline (ARC-0034), or, for a sealed
// reverification, runs reverify on the sealed session id (ARC-0037), or, for a sealed link, runs linkAccount on the
// sealed session id (ARC-0048), which writes only the account row, its event and the cleared lastVerifiedAt. Nothing the provider or the browser sends is
// trusted before it is checked, and every failure leaves no session and no session cookie: it clears the oauth cookie
// and answers one refusal. A request without the cookie, or whose cookie does not open, touches no bucket; only
// refusals after the cookie opened count toward callback_refusal (ARC-0011). The redirect is always the sealed one;
// any redirect in the callback's own query is ignored. No log line carries a code, a state, a token, a cookie or a
// profile field. The provider may be an app's own object (ARC-0040): exchangeCode and fetchProfile are called inside
// a guard, and a throw, a rejection or a result of the wrong shape is the same counted oauth_failed refusal as a
// provider's own failure, logged by event name only. Only the documented members of a result are read, once each.

import { cutName, isWellFormedText, keptPicture } from "../tokens/claims.js";
import { AuthError } from "../errors/index.js";
import { issueSession } from "../pipeline/index.js";
import { SECOND_STEP_MARKER } from "../second-factor/pending.js";
import type { FetchProfileContext, Provider, ProviderProfile, ProviderTokens } from "../providers/index.js";
import type { ProviderCredentials } from "../secrets/index.js";
import { checkAddressBuckets, countRefusal } from "../ratelimit/index.js";
import type { ReplacedSession, SignInProfile } from "../storage/index.js";
import { FLOW_LIFETIME_SECONDS, type FlowAttempt, openFlow, sealRerun } from "./flow-cookie.js";
import { postedUserFor } from "./form-post.js";
import {
  type OAuthRouteContext,
  type RouteContext,
  callbackUrl,
  flowContext,
  readRouteContext,
  redirect,
  refusal,
  requireRequest,
} from "./start.js";

/** The longest user agent stored for the sessions list, in UTF-16 code units. */
export const MAX_USER_AGENT_UNITS = 256;

/**
 * The User-Agent header as the session row stores it: display text only, never read by any decision. The claim
 * rule for names applies: control characters U+0000 to U+001F dropped, each lone surrogate replaced by U+FFFD, then
 * cut to 256 UTF-16 code units without splitting a surrogate pair. An absent header is the empty string.
 */
export function boundUserAgent(header: string | null): string {
  if (header === null) return "";
  let out = "";
  for (let i = 0; i < header.length; i++) {
    const code = header.charCodeAt(i);
    if (code < 0x20) continue;
    let piece: string;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = header.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        piece = header.slice(i, i + 2);
        i++;
      } else {
        piece = "�";
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      piece = "�";
    } else {
      piece = header[i] as string;
    }
    if (out.length + piece.length > MAX_USER_AGENT_UNITS) break;
    out += piece;
  }
  return out;
}

/**
 * The provider's profile bounded and filtered as the access-token claims are (ARC-0006), before anything is stored:
 * login cut by cutName, the display name the provider's name cut by cutName (the empty string when the provider sent
 * no name, which completeSignIn reads as no name of its own), and the avatar URL only when keptPicture keeps it.
 */
export function boundedProfile(providerId: string, profile: ProviderProfile): SignInProfile {
  const login = cutName(profile.login ?? "");
  const email = keptEmail(profile.email);
  return {
    provider: providerId,
    providerUserId: profile.providerUserId,
    login,
    displayName: profile.name === undefined ? "" : cutName(profile.name),
    avatarUrl: keptPicture(profile.avatarUrl ?? null) ?? null,
    ...(email === undefined ? {} : { email, emailVerified: profile.emailVerified === true }),
  };
}

/** The longest email core stores, in UTF-16 code units: the longest address RFC 5321's path allows (ARC-0044). */
export const MAX_EMAIL_LENGTH = 254;

/**
 * A provider's email as core stores it (ARC-0044): kept only when it is non-empty, well-formed text of at most 254
 * characters with no control character (U+0000 to U+001F and U+007F to U+009F); anything else is dropped, not stored
 * and not an error. It is display data: no decision about identity or access reads it (REQ-0095).
 */
export function keptEmail(email: unknown): string | undefined {
  if (!isWellFormedText(email) || email.length > MAX_EMAIL_LENGTH) return undefined;
  for (let i = 0; i < email.length; i++) {
    const code = email.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return undefined;
  }
  return email;
}

const CALLBACK_STORAGE = ["completeSignIn", "revokeSession", "reverify", "linkAccount", "hitRateLimit"] as const;

/** The marker a completed link adds to the sealed redirect, so the page can show which account was connected. */
export const LINKED_PARAM = "evo_linked";

/**
 * The sealed redirect of a completed link with evo_linked=1 in its query, any earlier evo_linked removed and the
 * fragment kept. The redirect is the relative path the link start validated, so the result stays on this site.
 */
export function linkedRedirect(target: string): string {
  const hashAt = target.indexOf("#");
  const beforeHash = hashAt < 0 ? target : target.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : target.slice(hashAt);
  const queryAt = beforeHash.indexOf("?");
  const path = queryAt < 0 ? beforeHash : beforeHash.slice(0, queryAt);
  const query = queryAt < 0 ? "" : beforeHash.slice(queryAt + 1);
  const kept = query.split("&").filter((segment) => segment !== "" && segment.split("=")[0] !== LINKED_PARAM);
  return `${path}?${[...kept, `${LINKED_PARAM}=1`].join("&")}${hash}`;
}

/** The longest providerUserId core accepts from a provider, in characters (ARC-0040). */
const MAX_PROVIDER_USER_ID_LENGTH = 255;

/** What a guarded provider call gives the callback: the value, the provider's own refusal, or a broken call. */
type Guarded<T> = { readonly kind: "ok"; readonly value: T } | { readonly kind: "refused" } | { readonly kind: "broken" };

const REFUSED = Object.freeze({ kind: "refused" as const });
const BROKEN = Object.freeze({ kind: "broken" as const });

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

/** The ok member of a provider result: true, false, or undefined for anything else, which is a broken result. */
function okOf(result: unknown): boolean | undefined {
  if (!isObject(result)) return undefined;
  const ok = result["ok"];
  return typeof ok === "boolean" ? ok : undefined;
}

/**
 * The tokens of an exchangeCode success: a fresh frozen copy holding a non-empty accessToken and, when the provider
 * gave one, a non-empty idToken; undefined for anything else.
 */
function readTokens(tokens: unknown): ProviderTokens | undefined {
  if (!isObject(tokens)) return undefined;
  const accessToken = tokens["accessToken"];
  const idToken = tokens["idToken"];
  if (typeof accessToken !== "string" || accessToken === "") return undefined;
  if (idToken === undefined) return Object.freeze({ accessToken });
  return typeof idToken === "string" && idToken !== "" ? Object.freeze({ accessToken, idToken }) : undefined;
}

/**
 * The profile of a fetchProfile success: a fresh frozen copy, or undefined when providerUserId is not text of 1 to 255
 * characters or a present login, name or avatarUrl is not text. email is kept only as keptEmail keeps it and is
 * otherwise dropped, never a refusal; emailVerified is true only for the boolean true. Other members are not read.
 */
function readProfile(profile: unknown): ProviderProfile | undefined {
  if (!isObject(profile)) return undefined;
  const providerUserId = profile["providerUserId"];
  if (typeof providerUserId !== "string" || providerUserId === "" || providerUserId.length > MAX_PROVIDER_USER_ID_LENGTH) return undefined;
  const copy: { providerUserId: string; login?: string; name?: string; avatarUrl?: string; email?: string; emailVerified?: boolean } = {
    providerUserId,
  };
  for (const key of ["login", "name", "avatarUrl"] as const) {
    const value = profile[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return undefined;
    copy[key] = value;
  }
  const email = keptEmail(profile["email"]);
  if (email !== undefined) {
    copy.email = email;
    copy.emailVerified = profile["emailVerified"] === true;
  }
  return Object.freeze(copy);
}

/**
 * Calls one provider function and reads its result as `{ ok: true, <member> }` or `{ ok: false }`. A throw, a
 * rejection, or a result of any other shape is broken; the provider's own error object is never used.
 */
async function guarded<T>(call: () => unknown, member: "tokens" | "profile", read: (value: unknown) => T | undefined): Promise<Guarded<T>> {
  try {
    const result: unknown = await call();
    // Each member is read once; a getter that throws is a broken result like any other.
    const ok = okOf(result);
    if (ok === false) return REFUSED;
    if (ok !== true) return BROKEN;
    const value = read((result as Record<string, unknown>)[member]);
    return value === undefined ? BROKEN : { kind: "ok", value };
  } catch {
    return BROKEN;
  }
}

function exchange(
  provider: Provider,
  code: string,
  codeVerifier: string,
  redirectUri: string,
  credentials: ProviderCredentials,
  nowSeconds: number,
): Promise<Guarded<ProviderTokens>> {
  return guarded(() => provider.exchangeCode({ code, codeVerifier, redirectUri, credentials, nowSeconds }), "tokens", readTokens);
}

function profileOf(provider: Provider, tokens: ProviderTokens, context: FetchProfileContext): Promise<Guarded<ProviderProfile>> {
  return guarded(() => provider.fetchProfile(tokens, context), "profile", readProfile);
}

/**
 * What fetchProfile gets beside the tokens (ARC-0040): the client id, the sealed nonce, the time and the skew, and for
 * a reverification or a link, both of which asked the provider to reauthenticate, the time it started, which is the
 * sealed exp minus the attempt's lifetime (ARC-0042).
 */
function profileContext(route: RouteContext, attempt: FlowAttempt, postedUser: string | null): FetchProfileContext {
  return Object.freeze({
    clientId: route.credentials.clientId,
    nonce: attempt.nonce,
    nowSeconds: Math.floor(route.clock() / 1000),
    clockSkewSeconds: route.config.clockSkewSeconds,
    reauthenticatedAfter: attempt.intent === "signin" ? null : attempt.exp - FLOW_LIFETIME_SECONDS,
    // Only a form_post POST of this very attempt leaves one (review 15 section 3); every other sign-in has none.
    ...(postedUser === null ? {} : { postedUser }),
  });
}

/** One value of a query parameter: the only one, or undefined when it is absent or repeated. */
function single(params: URLSearchParams, name: string): string | undefined {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] : undefined;
}

/** The refusal before the cookie opened: no bucket, the oauth cookie cleared. */
function refuseUncounted(route: RouteContext): Response {
  route.logger("oauth.callback_refused", "oauth_failed");
  return refusal(route, new AuthError("oauth_failed"), [route.cookies.clearOAuth()]);
}

/** A refusal after the cookie opened: one hit on callback_refusal for the address, then the error, the oauth cookie cleared. */
async function refuseCounted(route: RouteContext, error: AuthError = new AuthError("oauth_failed")): Promise<Response> {
  await countRefusal(route.storage, "callback_refusal", route.addressHash, route.config.rateLimits);
  route.logger("oauth.callback_refused", error.code);
  return refusal(route, error, [route.cookies.clearOAuth()]);
}

/**
 * A provider function that threw, rejected or returned the wrong shape: counted like any refusal after the cookie
 * opened, and logged as oauth.provider_failed, an event name and a code, nothing the provider said.
 */
async function refuseBroken(route: RouteContext): Promise<Response> {
  await countRefusal(route.storage, "callback_refusal", route.addressHash, route.config.rateLimits);
  route.logger("oauth.provider_failed", "oauth_failed");
  return refusal(route, new AuthError("oauth_failed"), [route.cookies.clearOAuth()]);
}

/**
 * Where a first factor that ends in a redirect sends the browser when a second step applies (review 16 section 13 point
 * 4): signInUrl, resolved against publicUrl's origin as a refusal's is, with ?evo_step=second_factor and nothing else
 * added: no method name, so a crafted link cannot fake a step and the page asks GET /signin/second-factor.
 */
export function secondStepUrl(config: { readonly signInUrl: string; readonly publicUrl: string }): string {
  const location = new URL(config.signInUrl, new URL(config.publicUrl).origin);
  location.searchParams.set(SECOND_STEP_MARKER.name, SECOND_STEP_MARKER.value);
  return location.href;
}

async function afterOpen(route: RouteContext, request: Request, params: URLSearchParams, attempt: FlowAttempt): Promise<Response> {
  const { cookies, provider } = route;

  // A tripped bucket stops the attempt before any work; it is not counted again.
  const admitted = await checkAddressBuckets(route.storage, ["callback_refusal"], route.addressHash, route.config.rateLimits);
  if (admitted.outcome === "rate_limited") {
    route.logger("oauth.callback_refused", "rate_limited");
    return refusal(route, new AuthError("rate_limited", { retryAfterSeconds: admitted.retryAfterSeconds }), [cookies.clearOAuth()]);
  }

  if (attempt.provider !== provider.id) return refuseCounted(route);
  if (params.has("error")) return refuseCounted(route);

  // A missing or repeated code is the empty code, which the provider refuses without a request.
  const nowSeconds = Math.floor(route.clock() / 1000);
  const exchanged = await exchange(provider, single(params, "code") ?? "", attempt.codeVerifier, callbackUrl(route.config, provider), route.credentials, nowSeconds);
  if (exchanged.kind === "broken") return refuseBroken(route);
  if (exchanged.kind === "refused") return refuseCounted(route);
  const fetched = await profileOf(provider, exchanged.value, profileContext(route, attempt, await postedUserFor(route, request, attempt)));
  if (fetched.kind === "broken") return refuseBroken(route);
  if (fetched.kind === "refused") return refuseCounted(route);
  const profile = fetched.value;

  if (attempt.intent === "reverify") {
    // Only the sealed session id is used, never one from the query or from uat. Whatever the outcome, the session
    // cookies are left alone and the browser returns to the sealed path.
    const outcome = await route.storage.reverify(attempt.sessionId as string, {
      provider: provider.id,
      providerUserId: profile.providerUserId,
    });
    route.logger(outcome.outcome === "reverified" ? "oauth.reverified" : "oauth.reverify_refused");
    // A rerun the hub's authorize started goes back to it still sealed, whatever the outcome: authorize decides from
    // the hub session's sign-in time whether the rerun happened (ARC-0051).
    const after =
      attempt.rerunStartedAt === undefined
        ? cookies.clearOAuth()
        : cookies.oauth(await sealRerun(flowContext(route), { redirect: attempt.redirect, startedAt: attempt.rerunStartedAt }));
    return redirect(303, attempt.redirect, [after]);
  }

  if (attempt.intent === "link") {
    // Only the sealed session id is used, never one from the query or from uat. No session is created, switched or
    // rotated and no session cookie is set; a refusal (the session ended, its user banned or deleted, the
    // reverification no longer recent, the account another user's, or another account at this provider) is the
    // counted oauth_failed and changes nothing.
    const outcome = await route.storage.linkAccount(
      attempt.sessionId as string,
      boundedProfile(provider.id, profile),
      route.config.reverification.maxAgeSeconds,
    );
    if (outcome?.outcome !== "linked" && outcome?.outcome !== "unchanged") return refuseCounted(route);
    route.logger(outcome.outcome === "linked" ? "oauth.linked" : "oauth.link_unchanged");
    return redirect(303, linkedRedirect(attempt.redirect), [cookies.clearOAuth()]);
  }

  const verified = await cookies.verifiedCandidates(request.headers.get("cookie"), route.macKey);
  const replaced: ReplacedSession | null =
    verified.sessionId === null ? null : { sessionId: verified.sessionId, candidates: verified.candidates };
  const result = await issueSession(route.pipeline, {
    kind: "sign_in",
    profile: boundedProfile(provider.id, profile),
    userAgent: boundUserAgent(request.headers.get("user-agent")),
    replaced,
    redirect: attempt.redirect,
  });
  switch (result.kind) {
    case "issued":
      return redirect(303, attempt.redirect, [...result.setCookie, cookies.clearOAuth()]);
    case "pending":
      // A second step applies (ARC-0117): no session cookie, only the pending one, and signInUrl with the one marker,
      // never a method name; the challenge keeps the sealed redirect for after the step.
      route.logger("oauth.second_factor");
      return redirect(303, secondStepUrl(route.config), [...result.setCookie, cookies.clearOAuth()]);
    case "step_refused":
      // Only the second step gives this result; a sign-in never does.
      route.logger("oauth.callback_failed", "unavailable");
      return refusal(route, new AuthError("unavailable"), [cookies.clearOAuth()]);
    case "refused":
      // A banned or deleted user, or a session id that exists: the same oauth_failed, and whoever is signed in on
      // this browser stays signed in.
      return refuseCounted(route);
    case "transient":
      if (result.code === "rate_limited") {
        return refuseCounted(route, new AuthError("rate_limited", { retryAfterSeconds: result.retryAfterSeconds }));
      }
      // A server-side failure (signing or storage) is not the request's fault and does not count.
      route.logger("oauth.callback_failed", result.code);
      return refusal(route, new AuthError(result.code), [cookies.clearOAuth()]);
    case "terminal":
      route.logger("oauth.callback_failed", result.code);
      return refusal(route, new AuthError(result.code), [...result.setCookie, cookies.clearOAuth()]);
  }
}

/**
 * The callback route. Success is a 303 to the sealed redirect with four Set-Cookie headers: the session, refresh and
 * uat cookies from the signing pipeline and the cleared oauth cookie. A reverification is a 303 to the sealed redirect
 * that clears only the oauth cookie, or for a hub rerun sets it to the sealed pending rerun; a link is the same with evo_linked=1 added to the redirect. Every refusal is a 303 to signInUrl with error=oauth_failed (rate_limited with
 * Retry-After when a bucket refused, signing_failed or unavailable for a server-side failure) that clears only the
 * oauth cookie and sets no session cookie. Every response carries Cache-Control: no-store.
 */
export async function callback(request: Request, ctx: OAuthRouteContext): Promise<Response> {
  const route = readRouteContext(ctx, "callback", CALLBACK_STORAGE);
  requireRequest(request, "callback");
  const response = await answer(route, request);
  // The form_post cookie is read at most once (review 15 section 3): whatever the outcome, a request that carried it
  // gets it cleared. A request without it gets exactly the headers it always got.
  if (!route.cookies.carriesFormUser(request.headers.get("cookie"))) return response;
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", route.cookies.clearFormUser());
  return new Response(response.body, { status: response.status, headers });
}

async function answer(route: RouteContext, request: Request): Promise<Response> {
  try {
    const value = route.cookies.read(request.headers.get("cookie")).oauth;
    if (value === null) return refuseUncounted(route);
    const params = new URL(request.url).searchParams;
    const opened = await openFlow(flowContext(route), value, single(params, "state"));
    if (!opened.ok) return refuseUncounted(route);
    return await afterOpen(route, request, params, opened.attempt);
  } catch {
    route.logger("oauth.callback_failed", "unavailable");
    return refusal(route, new AuthError("unavailable"), [route.cookies.clearOAuth()]);
  }
}
