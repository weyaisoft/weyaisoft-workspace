// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0007 REQ-0013 REQ-0014 REQ-0019 REQ-0052 REQ-0065 REQ-0075 REQ-0081 ARC-0006 ARC-0009 ARC-0011 ARC-0026 ARC-0032 ARC-0034 ARC-0035 ARC-0037 IMP-0035
// GET {basePath}/{provider}/callback (ARC-0009): requires the oauth cookie and opens it against the query's state,
// then exchanges the code with the authorize request's redirect_uri, reads the profile, bounds it with the access
// token's claim rules (ARC-0006), and either signs in through the signing pipeline (ARC-0034) or, for a sealed
// reverification, runs reverify on the sealed session id (ARC-0037). Nothing the provider or the browser sends is
// trusted before it is checked, and every failure leaves no session and no session cookie: it clears the oauth cookie
// and answers one refusal. A request without the cookie, or whose cookie does not open, touches no bucket; only
// refusals after the cookie opened count toward callback_refusal (ARC-0011). The redirect is always the sealed one;
// any redirect in the callback's own query is ignored. No log line carries a code, a state, a token, a cookie or a
// profile field.

import { cutName, keptPicture } from "../tokens/claims.js";
import { AuthError } from "../errors/index.js";
import { issueSession } from "../pipeline/index.js";
import type { ProviderProfile } from "../providers/index.js";
import { checkAddressBuckets, countRefusal } from "../ratelimit/index.js";
import type { ReplacedSession, SignInProfile } from "../storage/index.js";
import { type FlowAttempt, openFlow } from "./flow-cookie.js";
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
 * login cut by cutName, the display name the provider's name cut by cutName (the login when the provider sent no
 * name), and the avatar URL only when keptPicture keeps it.
 */
export function boundedProfile(providerId: string, profile: ProviderProfile): SignInProfile {
  const login = cutName(profile.login ?? "");
  return {
    provider: providerId,
    providerUserId: profile.providerUserId,
    login,
    displayName: profile.name === undefined ? login : cutName(profile.name),
    avatarUrl: keptPicture(profile.avatarUrl ?? null) ?? null,
  };
}

const CALLBACK_STORAGE = ["completeSignIn", "revokeSession", "reverify", "hitRateLimit"] as const;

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

  const exchanged = await provider.exchangeCode({
    // A missing or repeated code is the empty code, which the provider refuses without a request.
    code: single(params, "code") ?? "",
    codeVerifier: attempt.codeVerifier,
    redirectUri: callbackUrl(route.config, provider),
    credentials: route.credentials,
  });
  if (!exchanged.ok) return refuseCounted(route);
  const fetched = await provider.fetchProfile(exchanged.tokens);
  if (!fetched.ok) return refuseCounted(route);

  if (attempt.intent === "reverify") {
    // Only the sealed session id is used, never one from the query or from uat. Whatever the outcome, the session
    // cookies are left alone and the browser returns to the sealed path.
    const outcome = await route.storage.reverify(attempt.sessionId as string, {
      provider: provider.id,
      providerUserId: fetched.profile.providerUserId,
    });
    route.logger(outcome.outcome === "reverified" ? "oauth.reverified" : "oauth.reverify_refused");
    return redirect(303, attempt.redirect, [cookies.clearOAuth()]);
  }

  const verified = await cookies.verifiedCandidates(request.headers.get("cookie"), route.macKey);
  const replaced: ReplacedSession | null =
    verified.sessionId === null ? null : { sessionId: verified.sessionId, candidates: verified.candidates };
  const result = await issueSession(route.pipeline, {
    kind: "sign_in",
    profile: boundedProfile(provider.id, fetched.profile),
    userAgent: boundUserAgent(request.headers.get("user-agent")),
    replaced,
  });
  switch (result.kind) {
    case "issued":
      return redirect(303, attempt.redirect, [...result.setCookie, cookies.clearOAuth()]);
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
 * that clears only the oauth cookie. Every refusal is a 303 to signInUrl with error=oauth_failed (rate_limited with
 * Retry-After when a bucket refused, signing_failed or unavailable for a server-side failure) that clears only the
 * oauth cookie and sets no session cookie. Every response carries Cache-Control: no-store.
 */
export async function callback(request: Request, ctx: OAuthRouteContext): Promise<Response> {
  const route = readRouteContext(ctx, "callback", CALLBACK_STORAGE);
  requireRequest(request, "callback");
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
