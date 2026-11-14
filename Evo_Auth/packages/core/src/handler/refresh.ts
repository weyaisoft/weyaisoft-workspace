// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0015 REQ-0017 REQ-0018 REQ-0033 REQ-0044 REQ-0057 REQ-0081 REQ-0090 ARC-0010 ARC-0026 IMP-0013
// POST {basePath}/token and POST {basePath}/signout (ARC-0010). Both read refresh values only through the cookie jar's
// verifiedCandidates, the handler part of the matcher (REQ-0081 H1 to H5): with no candidate whose MAC verifies they
// make no storage call and count no bucket, and storage only ever receives the session id with the verified
// candidates, never a session id read from uat alone. The fetch handler has already matched the method and path and
// passed the Origin check before either runs.

import type { AuthConfig } from "../config/index.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { AuthError, renderAuthError } from "../errors/index.js";
import type { Logger } from "../log/index.js";
import { type PipelineContext, issueSession } from "../pipeline/index.js";
import type { Storage } from "../storage/index.js";

/** What the two routes take: pieces the handler built for this request, the same objects the pipeline holds. */
export interface RefreshRouteContext {
  readonly config: AuthConfig;
  readonly cookies: AuthCookieJar;
  readonly macKey: CryptoKey;
  readonly logger: Logger;
  readonly storage: Pick<Storage, "signOut">;
  readonly pipeline: PipelineContext;
}

/** The one refusal as JSON, with exactly the Set-Cookie lines given. */
function refusal(config: AuthConfig, error: AuthError, setCookie: readonly string[]): Response {
  const response = renderAuthError(error, { navigation: false, publicUrl: config.publicUrl, signInUrl: config.signInUrl });
  for (const line of setCookie) response.headers.append("Set-Cookie", line);
  return response;
}

/**
 * POST {basePath}/token: rotates the refresh token through the signing pipeline. 200 {accessToken, expiresAt} with the
 * session, refresh and uat cookies, expiresAt in milliseconds (the token's exp times 1,000). With no candidate whose
 * MAC verifies: 401 invalid_refresh with the signed-out cookies and no storage call. A terminal result (nothing
 * matched, a newer generation, an ended session, reuse) is its 401 code with the signed-out cookies; a transient one
 * sets no cookie: 429 rate_limited with Retry-After, or 503 signing_failed or unavailable.
 */
export async function tokenRoute(request: Request, ctx: RefreshRouteContext): Promise<Response> {
  const { config, cookies, logger } = ctx;
  const verified = await cookies.verifiedCandidates(request.headers.get("cookie"), ctx.macKey);
  if (verified.sessionId === null || verified.candidates.length === 0) {
    logger("token.nothing_matched", "invalid_refresh");
    return refusal(config, new AuthError("invalid_refresh"), cookies.signedOut());
  }

  const result = await issueSession(ctx.pipeline, { kind: "rotation", sessionId: verified.sessionId, candidates: verified.candidates });
  switch (result.kind) {
    case "issued": {
      const headers = new Headers({ "Content-Type": "application/json" });
      for (const line of result.setCookie) headers.append("Set-Cookie", line);
      return new Response(JSON.stringify({ accessToken: result.accessToken, expiresAt: result.expiresAt }), { status: 200, headers });
    }
    case "terminal":
      return refusal(config, new AuthError(result.code), result.setCookie);
    case "transient":
      if (result.code === "rate_limited") {
        return refusal(config, new AuthError("rate_limited", { retryAfterSeconds: result.retryAfterSeconds }), []);
      }
      return refusal(config, new AuthError(result.code), []);
    default:
      // A rotation has no other result; anything else sets no cookie.
      logger("token.failed", "unavailable");
      return refusal(config, new AuthError("unavailable"), []);
  }
}

/**
 * POST {basePath}/signout: storage is called only when at least one refresh value's MAC verifies, and then signOut
 * receives the session id in uat with the verified candidates; it revokes on a live match (sign_out) or on reuse
 * (refresh_reuse) and otherwise revokes nothing. Matched or not, the answer is 200 with no body and the signed-out
 * cookies: the session cookie cleared, the product's own host-only refresh cookie expired and uat set to 0. A signOut
 * that resolves to an outcome the storage interface does not name is 503 unavailable with no cookie.
 */
export async function signOutRoute(request: Request, ctx: RefreshRouteContext): Promise<Response> {
  const { config, cookies, logger } = ctx;
  const verified = await cookies.verifiedCandidates(request.headers.get("cookie"), ctx.macKey);
  if (verified.sessionId !== null && verified.candidates.length > 0) {
    const result: { readonly outcome?: unknown } | null | undefined = await ctx.storage.signOut(verified.sessionId, verified.candidates);
    const outcome = result?.outcome;
    if (outcome === "reuse") {
      logger("signout.refused", "refresh_reuse");
    } else if (outcome !== "signed_out" && outcome !== "no_match") {
      logger("signout.failed", "unavailable");
      return refusal(config, new AuthError("unavailable"), []);
    }
  }
  const headers = new Headers();
  for (const line of cookies.signedOut()) headers.append("Set-Cookie", line);
  return new Response(null, { status: 200, headers });
}
