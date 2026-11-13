// SPDX-License-Identifier: MIT
// POST {basePath}/organizations/active (ARC-0083, REQ-0141): sets the caller's active organisation for this session and
// answers a new access token at once. In the table only while organizations.enabled is true.
//
// It is a self-service route in every respect: the fetch handler has refused a missing, null or unlisted Origin; the
// Bearer token is verified and checkSession confirms the session is live and the token's own; the body is read; one
// self_service hit per session is counted after every check that needs no storage. The body is exactly
// { organizationId }, a string or null, written once.
//
// The new token comes from a rotation through the signing pipeline, the same as POST {basePath}/token, so the session,
// refresh and uat cookies change together and the token's o is what that rotation read from storage. The refresh
// cookie (Path={basePath}) arrives with the request; its candidates are verified in memory before anything is written,
// and they must name the Bearer token's own session, so nothing is set on a session this browser cannot also refresh.
// Then setActiveOrganization runs, and the rotation after it. Someone who is not a live member of the organisation gets
// the generic not_found and nothing is written. Evo Auth decides from storage here, never from the token's o.

import type { AuthCookieJar } from "../cookies/index.js";
import { type PipelineContext, issueSession } from "../pipeline/index.js";
import type { Storage } from "../storage/index.js";
import {
  type Context,
  type SelfServiceContext,
  type SelfServiceStorage,
  checkCaller,
  countSelfService,
  guarded,
  hasExactly,
  readContext,
  readJsonObject,
  refuse,
  success,
  verifyBearer,
  writtenOnce,
} from "./index.js";

/** The storage operations this route calls besides the ones every self-service route has. */
export const ACTIVE_ORGANIZATION_STORAGE_OPERATIONS = Object.freeze([
  "setActiveOrganization",
  "exchangeRefresh",
] as const satisfies readonly (keyof Storage)[]);

/** What the route takes besides the request: a self-service context, the cookie jar and the signing pipeline. */
export interface ActiveOrganizationContext extends SelfServiceContext {
  readonly storage: SelfServiceStorage & Pick<Storage, (typeof ACTIVE_ORGANIZATION_STORAGE_OPERATIONS)[number]>;
  /** createCookies(config): the refresh candidates and signedOut. */
  readonly cookies: AuthCookieJar;
  /** The signing pipeline's context for this request; the new token is issued through it. */
  readonly pipeline: PipelineContext;
}

/** The longest organisation id the body may name: the storage id bound (ARC-0005). */
const MAX_ORGANIZATION_ID_LENGTH = 64;

const ROUTE = "handleSetActiveOrganization";

/** The body's organizationId: a string of 1 to 64 characters or null; undefined when the body is not exactly that. */
async function readBody(request: Request): Promise<string | null | undefined> {
  const body = await readJsonObject(request);
  if (body === null || !hasExactly(body.record, ["organizationId"]) || !writtenOnce(body)) return undefined;
  const organizationId: unknown = body.record.organizationId;
  if (organizationId === null) return null;
  if (typeof organizationId !== "string" || organizationId.length === 0 || organizationId.length > MAX_ORGANIZATION_ID_LENGTH) return undefined;
  return organizationId;
}

/** A refusal with the given Set-Cookie lines. */
function refuseWithCookies(c: Context, code: Parameters<typeof refuse>[1], setCookie: readonly string[]): Response {
  const response = refuse(c, code);
  for (const line of setCookie) response.headers.append("Set-Cookie", line);
  return response;
}

/**
 * POST {basePath}/organizations/active: 200 {accessToken, expiresAt} with the session, refresh and uat cookies, as POST
 * {basePath}/token answers, the token carrying the organisation set (or none, for null). Refusals: 401 unauthenticated
 * (no Bearer token, or one that does not verify); 401 session_ended (the token's session is not live or not the
 * token's); 400 invalid_request (a body that is not exactly { organizationId } with a string of 1 to 64 characters or
 * null); 401 invalid_refresh (no refresh cookie of the token's own session whose MAC verifies), with nothing written and
 * no cookie changed; 429 rate_limited (self_service per session, with Retry-After); 404 not_found (no such organisation,
 * or the caller is not a live member of it), with nothing written; then the rotation's own refusals, as POST
 * {basePath}/token gives them; 503 unavailable.
 */
export async function handleSetActiveOrganization(request: Request, ctx: ActiveOrganizationContext): Promise<Response> {
  const c = readContext(request, ctx, ROUTE, ACTIVE_ORGANIZATION_STORAGE_OPERATIONS);
  const cookies: unknown = ctx.cookies;
  const pipeline: unknown = ctx.pipeline;
  if (cookies === null || typeof cookies !== "object" || typeof (cookies as AuthCookieJar).verifiedCandidates !== "function") {
    throw new TypeError(`${ROUTE}: ctx.cookies must be the jar createCookies returned`);
  }
  if (pipeline === null || typeof pipeline !== "object") throw new TypeError(`${ROUTE}: ctx.pipeline must be the signing pipeline's context`);
  const jar = cookies as AuthCookieJar;
  const issue = pipeline as PipelineContext;
  const storage = c.storage as ActiveOrganizationContext["storage"];

  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");
    const organizationId = await readBody(request);
    if (organizationId === undefined) return refuse(c, "invalid_request");
    const verified = await jar.verifiedCandidates(request.headers.get("cookie"), issue.macKey);
    if (verified.sessionId !== caller.sessionId || verified.candidates.length === 0) return refuse(c, "invalid_refresh");
    const limited = await countSelfService(c, caller);
    if (limited !== null) return limited;

    const set = await storage.setActiveOrganization(caller.sessionId, organizationId);
    if (set?.outcome === "not_found") return refuse(c, "not_found");
    if (set?.outcome === "not_live") return refuse(c, "session_ended");
    if (set?.outcome !== "set") throw new Error("setActiveOrganization gave an outcome the storage interface does not name");

    const result = await issueSession(issue, { kind: "rotation", sessionId: caller.sessionId, candidates: verified.candidates });
    switch (result.kind) {
      case "issued":
        return success({ accessToken: result.accessToken, expiresAt: result.expiresAt }, result.setCookie);
      case "terminal":
        return refuseWithCookies(c, result.code, result.setCookie);
      case "transient":
        return result.code === "rate_limited" ? refuse(c, "rate_limited", result.retryAfterSeconds) : refuse(c, result.code);
      default:
        // A rotation has no other result; anything else sets no cookie.
        return refuse(c, "unavailable");
    }
  });
}
