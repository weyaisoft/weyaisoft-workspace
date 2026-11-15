// SPDX-License-Identifier: MIT
// The answer of a JSON route that confirms identity (ARC-0120, ARC-0121; review 16 section 13 point 16): the passkey's,
// the password's, the emailed code's and the second factor's. Each answers with a new access token at once, so the
// token's vat is fresh straight after the dialog closes, as POST {basePath}/organizations/active answers with one.
//
// The refresh cookie (Path={basePath}) arrives with the request. Its candidates are verified in memory before the route
// does any work and must name the Bearer token's own session, so nothing is stamped on a session this browser cannot
// also refresh; then the route's own checks and its stamp, then a rotation through the signing pipeline, the same as
// POST {basePath}/token, so the session, refresh and uat cookies change together and the token is made from the session
// row the stamp wrote. The provider's reverification ends in a redirect and issues nothing; the page refreshes its token
// on return.

import type { AuthCookieJar } from "../cookies/index.js";
import { type PipelineContext, issueSession } from "../pipeline/index.js";
import type { VerifiedCandidate } from "../storage/index.js";
import { type Context, refuse, success } from "./index.js";

/** What a confirming route needs besides its own context: the cookie jar and the signing pipeline. */
export interface ReverifiedContext {
  readonly cookies: AuthCookieJar;
  readonly pipeline: PipelineContext;
}

/**
 * The verified refresh candidates of the caller's own session, or 401 invalid_refresh when the request carries none
 * whose MAC verifies or they name another session. Writes nothing.
 */
export async function callerRefresh(c: Context, fresh: ReverifiedContext, request: Request, sessionId: string): Promise<readonly VerifiedCandidate[] | Response> {
  const verified = await fresh.cookies.verifiedCandidates(request.headers.get("cookie"), fresh.pipeline.macKey);
  if (verified.sessionId !== sessionId || verified.candidates.length === 0) return refuse(c, "invalid_refresh");
  return verified.candidates;
}

/**
 * After the stamp: a rotation of the caller's session and 200 { done: true, accessToken, expiresAt } with the session,
 * refresh and uat cookies, then `extraSetCookie` (the email route clears its cookie). The rotation's own refusals are
 * answered as POST {basePath}/token gives them, a terminal one with the signed-out cookies; the stamp stands.
 */
export async function answerReverified(
  c: Context,
  fresh: ReverifiedContext,
  sessionId: string,
  candidates: readonly VerifiedCandidate[],
  extraSetCookie: readonly string[] = [],
): Promise<Response> {
  const result = await issueSession(fresh.pipeline, { kind: "rotation", sessionId, candidates });
  switch (result.kind) {
    case "issued":
      return success({ done: true, accessToken: result.accessToken, expiresAt: result.expiresAt }, [...result.setCookie, ...extraSetCookie]);
    case "terminal": {
      const response = refuse(c, result.code);
      for (const line of result.setCookie) response.headers.append("Set-Cookie", line);
      return response;
    }
    case "transient":
      return result.code === "rate_limited" ? refuse(c, "rate_limited", result.retryAfterSeconds) : refuse(c, result.code);
    default:
      // A rotation has no other result; anything else sets no cookie.
      return refuse(c, "unavailable");
  }
}

/** Reads the two members of a route context this module needs, refusing (by name) a context without them. */
export function readReverifiedContext(ctx: { readonly cookies?: unknown; readonly pipeline?: unknown }, route: string): ReverifiedContext {
  const cookies: unknown = ctx.cookies;
  const pipeline: unknown = ctx.pipeline;
  if (cookies === null || typeof cookies !== "object" || typeof (cookies as AuthCookieJar).verifiedCandidates !== "function") {
    throw new TypeError(`${route}: ctx.cookies must be the jar createCookies returned`);
  }
  if (pipeline === null || typeof pipeline !== "object") throw new TypeError(`${route}: ctx.pipeline must be the signing pipeline's context`);
  return { cookies: cookies as AuthCookieJar, pipeline: pipeline as PipelineContext };
}
