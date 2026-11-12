// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0023 REQ-0044 REQ-0065 REQ-0068 ARC-0022 ARC-0037 IMP-0015
// The self-service routes of ARC-0022 (REQ-0044): GET {basePath}/me, GET {basePath}/sessions, POST
// {basePath}/sessions/revoke, POST {basePath}/sessions/revoke-all and POST {basePath}/account/delete. Each takes the standard Request and a context of
// pieces the fetch handler already built, and answers a Response.
//
// The fetch handler (ARC-0010) matches the method and path, resolves the client address and, for the POSTs,
// refuses a missing, null or unlisted Origin before it calls a route here; none of that is repeated in this module.
//
// Every route starts the same way. The Bearer access token is verified; no Authorization header, one that is not
// a single Bearer token, and a token that does not verify are the same 401 unauthenticated, with no storage call and
// no bucket. Then checkSession reads the session the token's sid names, so a revoked session, a banned or deleted user
// and a revoke-all end access at once even while the token has time left; a session that is not live, or whose user
// is not the token's sub, is 401 session_ended. The caller is then the session id and user id from storage, and
// every route acts only on that caller's records: no user id or session id is taken from the request to choose whose
// records are read.
//
// Buckets (ARC-0011). GET /me and GET /sessions count one self_read hit per client address once the token verifies
// and before checkSession: a header with no Bearer token, or a token that does not verify, carries nothing to check
// and touches no bucket, like refresh values whose MAC fails, and a token that verifies is limited before the storage
// read it causes. The POSTs count one self_service hit per session only after checkSession has confirmed the session
// is live and the token's own, so a forged or ended token cannot spend a live session's bucket, and only after every
// check that needs no storage (the revoke body, the delete's reverification), so a request refused there writes
// nothing at all; the hit comes before the route's own storage work.
//
// Responses are JSON with Cache-Control: private, no-store. No response echoes a request header or body value, and
// failures are the one refusal of ARC-0026. Nothing logs a token, a session id or a profile value: only event names
// and reason codes.

import { type AuthConfig, isValidatedConfig } from "../config/index.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { AuthError, type ErrorCode, renderAuthError } from "../errors/index.js";
import type { Logger } from "../log/index.js";
import { requireRecentVerification } from "../oauth/reverify.js";
import { bucketKey, countRefusal } from "../ratelimit/index.js";
import type { SessionDoc, Storage } from "../storage/index.js";
import { isId22 } from "../tokens/claims.js";
import type { AccessTokenClaims, AccessTokenVerifier } from "../tokens/index.js";

/** The storage operations the self-service routes call. */
export type SelfServiceStorage = Pick<
  Storage,
  "checkSession" | "getSelf" | "listSessions" | "revokeSession" | "revokeAllSessions" | "deleteUserStart" | "hitRateLimit"
>;

/**
 * What a self-service route is given besides the request: pieces the fetch handler built once, plus this request's
 * client address. Each member is read once per call and checked before the request is looked at; a wrong member is
 * a TypeError naming it, a fault in the calling code.
 */
export interface SelfServiceContext {
  /** The object validateConfig returned. */
  readonly config: AuthConfig;
  /** createAccessTokenVerifier(config, publicSetOf(secrets)). */
  readonly verifier: AccessTokenVerifier;
  /** The storage adapter. */
  readonly storage: SelfServiceStorage;
  /** createCookies(config); only signedOut is used. */
  readonly cookies: Pick<AuthCookieJar, "signedOut">;
  /** The addressHash resolveClientAddress returned for this request: the self_read bucket's subject. */
  readonly addressHash: string;
  /** The time in milliseconds since the epoch: the clock the storage adapter's transactions read. */
  readonly clock: () => number;
  readonly logger: Logger;
}

/** The most bytes POST /sessions/revoke reads from its body. */
export const MAX_REVOKE_BODY_BYTES = 4096;

/** The longest user agent GET /sessions returns, in UTF-16 code units. */
export const MAX_USER_AGENT_LENGTH = 256;

/** The Cache-Control value of every self-service response. */
export const SELF_SERVICE_CACHE_CONTROL = "private, no-store";

/** GET /me's body: allow-listed fields only, never privateMetadata (REQ-0068). */
export interface MeBody {
  readonly user: {
    readonly id: string;
    readonly displayName: string;
    readonly avatarUrl: string | null;
    readonly publicMetadata: unknown;
    readonly createdAt: number;
  };
  readonly accounts: readonly { readonly provider: string; readonly login: string; readonly linkedAt: number }[];
  readonly session: { readonly id: string; readonly expiresAt: number };
}

/** One entry of GET /sessions. */
export interface SessionListEntry {
  readonly id: string;
  readonly createdAt: number;
  readonly lastActiveAt: number;
  readonly expiresAt: number;
  readonly userAgent: string;
  readonly current: boolean;
}

/** GET /sessions' body (review 10 section 8): `truncated` is true when the list may be incomplete. */
export interface SessionsBody {
  readonly sessions: readonly SessionListEntry[];
  readonly truncated: boolean;
}

interface Context {
  readonly config: AuthConfig;
  readonly verifier: AccessTokenVerifier;
  readonly storage: SelfServiceStorage;
  readonly cookies: Pick<AuthCookieJar, "signedOut">;
  readonly addressHash: string;
  readonly clock: () => number;
  readonly logger: Logger;
}

/** The caller once checkSession has confirmed the token's session: ids and the session row, all from storage. */
interface Caller {
  readonly sessionId: string;
  readonly userId: string;
  readonly session: SessionDoc;
}

const STORAGE_OPERATIONS = [
  "checkSession",
  "getSelf",
  "listSessions",
  "revokeSession",
  "revokeAllSessions",
  "deleteUserStart",
  "hitRateLimit",
] as const;

// RFC 6750 section 2.1: the scheme (any case), one or more spaces, then one b64token.
const BEARER = /^bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

const fatalUtf8 = new TextDecoder("utf-8", { fatal: true });

function fault(route: string, member: string, what: string): TypeError {
  return new TypeError(`${route}: ${member} must be ${what}`);
}

function requireFunction(value: unknown, route: string, member: string): void {
  if (typeof value !== "function") throw fault(route, member, "a function");
}

/** Reads the request and each member of ctx once and checks them; a fault in the calling code is a TypeError. */
function readContext(request: unknown, ctx: SelfServiceContext, route: string): Context {
  if (!(request instanceof Request)) throw fault(route, "request", "a Request");
  if (ctx === null || typeof ctx !== "object") throw fault(route, "ctx", "an object");
  const config: unknown = ctx.config;
  const verifier: unknown = ctx.verifier;
  const storage: unknown = ctx.storage;
  const cookies: unknown = ctx.cookies;
  const addressHash: unknown = ctx.addressHash;
  const clock: unknown = ctx.clock;
  const logger: unknown = ctx.logger;

  if (!isValidatedConfig(config)) throw fault(route, "ctx.config", "the object validateConfig returned");
  if (verifier === null || typeof verifier !== "object") throw fault(route, "ctx.verifier", "the verifier createAccessTokenVerifier returned");
  requireFunction((verifier as Record<string, unknown>).verifyAccessToken, route, "ctx.verifier.verifyAccessToken");
  if (storage === null || typeof storage !== "object") throw fault(route, "ctx.storage", "the storage adapter");
  for (const name of STORAGE_OPERATIONS) requireFunction((storage as Record<string, unknown>)[name], route, `ctx.storage.${name}`);
  if (cookies === null || typeof cookies !== "object") throw fault(route, "ctx.cookies", "the jar createCookies returned");
  requireFunction((cookies as Record<string, unknown>).signedOut, route, "ctx.cookies.signedOut");
  if (typeof addressHash !== "string" || addressHash.length === 0) throw fault(route, "ctx.addressHash", "the addressHash of resolveClientAddress");
  requireFunction(clock, route, "ctx.clock");
  requireFunction(logger, route, "ctx.logger");

  return Object.freeze({
    config,
    verifier: verifier as AccessTokenVerifier,
    storage: storage as SelfServiceStorage,
    cookies: cookies as Pick<AuthCookieJar, "signedOut">,
    addressHash,
    clock: clock as () => number,
    logger: logger as Logger,
  });
}

/** A 200 JSON response with the given Set-Cookie headers. */
function success(body: unknown, setCookies: readonly string[] = []): Response {
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL });
  for (const cookie of setCookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { status: 200, headers });
}

/** The one refusal for `code`, logged by its code alone. Two refusals with the same code are identical, byte for byte. */
function refuse(c: Context, code: ErrorCode, retryAfterSeconds?: number): Response {
  c.logger(code === "unavailable" ? "self_service.failed" : "self_service.refused", code);
  const error = code === "rate_limited" ? new AuthError(code, { retryAfterSeconds }) : new AuthError(code);
  const response = renderAuthError(error, { navigation: false, publicUrl: c.config.publicUrl, signInUrl: c.config.signInUrl });
  response.headers.set("Cache-Control", SELF_SERVICE_CACHE_CONTROL);
  return response;
}

/**
 * Runs a route body. A throw past the context check (a storage failure, a hook's error, a public key that will not
 * import, a clock fault) is a server error: 503 unavailable, never a refusal that blames the request.
 */
async function guarded(c: Context, body: () => Promise<Response>): Promise<Response> {
  try {
    return await body();
  } catch {
    return refuse(c, "unavailable");
  }
}

/** The verified claims of the request's Bearer token, or null for no header, a malformed one or a token that fails. */
async function verifyBearer(request: Request, c: Context): Promise<AccessTokenClaims | null> {
  const header = request.headers.get("Authorization");
  if (header === null) return null;
  const match = BEARER.exec(header);
  if (match === null) return null;
  const result: { readonly ok?: unknown; readonly claims?: AccessTokenClaims } | null | undefined = await c.verifier.verifyAccessToken(match[1]);
  return result?.ok === true && result.claims !== undefined ? result.claims : null;
}

/**
 * checkSession for the token's sid: the caller when the session is live and belongs to the token's sub, otherwise
 * null. An outcome the interface does not name is refused, never accepted.
 */
async function checkCaller(c: Context, claims: AccessTokenClaims): Promise<Caller | null> {
  const outcome = await c.storage.checkSession(claims.sid);
  if (outcome?.outcome !== "live") return null;
  if (outcome.userId !== claims.sub || outcome.session?.sessionId !== claims.sid) return null;
  return { sessionId: claims.sid, userId: outcome.userId, session: outcome.session };
}

/** One self_service hit for the caller's session: null when admitted, otherwise the rate_limited refusal. */
async function countSelfService(c: Context, caller: Caller): Promise<Response | null> {
  const { limit, windowSeconds } = c.config.rateLimits.self_service;
  const answer = await c.storage.hitRateLimit(bucketKey("self_service", caller.sessionId), limit, windowSeconds);
  if (answer?.outcome === "rate_limited") return refuse(c, "rate_limited", answer.retryAfterSeconds);
  if (answer?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");
  return null;
}

/** One self_read hit for the client address: null when admitted, otherwise the rate_limited refusal. */
async function countSelfRead(c: Context): Promise<Response | null> {
  const answer = await countRefusal(c.storage, "self_read", c.addressHash, c.config.rateLimits);
  return answer.outcome === "rate_limited" ? refuse(c, "rate_limited", answer.retryAfterSeconds) : null;
}

/** The user agent as GET /sessions shows it: at most 256 UTF-16 code units, never ending in half a surrogate pair. */
function cutUserAgent(userAgent: string): string {
  if (userAgent.length <= MAX_USER_AGENT_LENGTH) return userAgent;
  const cut = userAgent.slice(0, MAX_USER_AGENT_LENGTH);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/**
 * The sessionId of POST /sessions/revoke's body, or null. The body is read as a stream and abandoned once it passes
 * MAX_REVOKE_BODY_BYTES; it must be strict UTF-8 JSON holding an object whose only member is sessionId, a session id
 * of 22 base64url characters, written once and with no escape sequence. Whitespace between JSON tokens is allowed.
 */
async function readRevokeBody(request: Request): Promise<string | null> {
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
    if (total > MAX_REVOKE_BODY_BYTES) {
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
  let text: string;
  let parsed: unknown;
  try {
    text = fatalUtf8.decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const members = Object.keys(parsed);
  if (members.length !== 1 || members[0] !== "sessionId") return null;
  const sessionId: unknown = (parsed as Record<string, unknown>).sessionId;
  if (!isId22(sessionId)) return null;
  // JSON.parse keeps the last of a repeated key, so {"sessionId":X,"sessionId":Y} would read as Y while anything in
  // front of this code that reads the first sees X. The key and a valid value hold no whitespace and need no escape,
  // so with JSON's whitespace removed the text must be exactly the one spelling of the parsed object: a repeated key,
  // or an escape sequence in the key or the value, is refused rather than guessed at.
  return text.replace(/[\t\n\r ]/g, "") === JSON.stringify({ sessionId }) ? sessionId : null;
}

/**
 * GET {basePath}/me: the caller's user, linked accounts and session, built field by field from getSelf. 200
 * {user: {id, displayName, avatarUrl, publicMetadata, createdAt}, accounts: [{provider, login, linkedAt}], session:
 * {id, expiresAt}}, times in milliseconds since the epoch; privateMetadata is never read into the body. Refusals: 401
 * unauthenticated, 429 rate_limited (self_read per address, with Retry-After), 401 session_ended, 503 unavailable.
 * The handler has already matched the method and path.
 */
export async function handleMe(request: Request, ctx: SelfServiceContext): Promise<Response> {
  const c = readContext(request, ctx, "handleMe");
  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const limited = await countSelfRead(c);
    if (limited !== null) return limited;
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");

    const self = await c.storage.getSelf(caller.sessionId);
    if (self?.outcome !== "found" || self.user.id !== caller.userId || self.session.sessionId !== caller.sessionId) {
      return refuse(c, "session_ended");
    }
    const { user, accounts, session } = self;
    const body: MeBody = {
      user: {
        id: user.id,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        publicMetadata: user.publicMetadata,
        createdAt: user.createdAt,
      },
      accounts: accounts.map((account) => ({ provider: account.provider, login: account.login, linkedAt: account.linkedAt })),
      session: { id: session.sessionId, expiresAt: session.expiresAt },
    };
    return success(body);
  });
}

/**
 * GET {basePath}/sessions: the caller's live sessions from listSessions, newest first. 200 {sessions: [{id,
 * createdAt, lastActiveAt, expiresAt, userAgent, current}], truncated}; userAgent is cut to 256 characters whatever
 * is stored (display text only), current is true for the token's own session, and truncated is listSessions' flag.
 * Refusals as GET /me. The handler has already matched the method and path.
 */
export async function handleSessions(request: Request, ctx: SelfServiceContext): Promise<Response> {
  const c = readContext(request, ctx, "handleSessions");
  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const limited = await countSelfRead(c);
    if (limited !== null) return limited;
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");

    const list = await c.storage.listSessions(caller.sessionId);
    if (list?.outcome !== "found" || list.currentSessionId !== caller.sessionId) return refuse(c, "session_ended");
    const body: SessionsBody = {
      sessions: list.sessions.map((session) => ({
        id: session.sessionId,
        createdAt: session.createdAt,
        lastActiveAt: session.lastActiveAt,
        expiresAt: session.expiresAt,
        userAgent: cutUserAgent(session.userAgent),
        current: session.sessionId === caller.sessionId,
      })),
      truncated: list.truncated === true,
    };
    return success(body);
  });
}

/**
 * POST {basePath}/sessions/revoke with the JSON body {sessionId}: revokes one of the caller's own live sessions with
 * reason self. A body over 4,096 bytes, not a JSON object, with any other member, with sessionId repeated or written
 * with an escape sequence, or whose sessionId is not 22 base64url characters is 400 invalid_request before any storage
 * call beyond the caller's own check. One checkSession read of the target decides the rest. A missing session and
 * another user's, live or ended, get the same 404 not_found, byte for byte, after that one read and nothing else, so
 * neither the answer nor the work behind it shows another user's session state. One of the caller's own sessions that
 * has already ended (revoked, expired, or ended by revoke-all) gets the same 200 {revoked: true} as a real revocation,
 * after that same read, with nothing written, so a click on a stale list shows no error. Only the caller's own live
 * session reaches revokeSession, with reason self. Revoking the caller's current session also carries the signed-out
 * cookies (session cleared, host-only refresh cookie expired, uat 0), as sign-out does, whether it is revoked now or
 * ended a moment earlier. Other refusals: 401 unauthenticated, 401 session_ended, 429 rate_limited
 * (self_service per session), 503 unavailable. The handler has already matched the method and path and passed the
 * Origin check.
 */
export async function handleRevokeSession(request: Request, ctx: SelfServiceContext): Promise<Response> {
  const c = readContext(request, ctx, "handleRevokeSession");
  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");
    const target = await readRevokeBody(request);
    if (target === null) return refuse(c, "invalid_request");
    const limited = await countSelfService(c, caller);
    if (limited !== null) return limited;

    const check = await c.storage.checkSession(target);
    const owner = check?.outcome === "live" || check?.outcome === "not_live" ? check.userId : undefined;
    // Missing, or another user's whatever its state: the same refusal after the same single read.
    if (owner === undefined || owner !== caller.userId) return refuse(c, "not_found");
    const signedOut = target === caller.sessionId ? c.cookies.signedOut() : [];
    // The caller's own session that has already ended: nothing to write, and the real revocation's answer.
    if (check?.outcome !== "live") return success({ revoked: true }, signedOut);
    const revoked = await c.storage.revokeSession(target, "self");
    // Ended between the read and the revocation: still the caller's own session, so the same answer.
    const done = revoked?.outcome === "revoked" || (revoked?.outcome === "already_ended" && revoked.userId === caller.userId);
    if (!done) return refuse(c, "not_found");
    return success({ revoked: true }, signedOut);
  });
}

/**
 * POST {basePath}/sessions/revoke-all (review 10 section 19 ruling 1): ends every session of the caller at once, the
 * current one included. The body is not read. After the token and checkSession, one self_service hit for the caller's
 * session, then revokeAllSessions for the user id checkSession confirmed (the token's sub): one write of the user's
 * revokedAllAt, which ends every session created at or before that instant, and one session_revoked event with no
 * session id and reason revoke_all. No reverification is asked: ending sessions is protective, and ending them one by
 * one needs none. 200 {revoked: true} with the signed-out cookies (session cleared, host-only refresh cookie expired,
 * uat 0), the same lines sign-out sends. An outcome other than revoked (the user removed between the check and the
 * write) is 401 session_ended. Other refusals: 401 unauthenticated, 401 session_ended, 429 rate_limited (self_service
 * per session), 503 unavailable. The handler has already matched the method and path and passed the Origin check.
 */
export async function handleRevokeAllSessions(request: Request, ctx: SelfServiceContext): Promise<Response> {
  const c = readContext(request, ctx, "handleRevokeAllSessions");
  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");
    const limited = await countSelfService(c, caller);
    if (limited !== null) return limited;

    const revoked = await c.storage.revokeAllSessions(caller.userId);
    if (revoked?.outcome !== "revoked") return refuse(c, "session_ended");
    return success({ revoked: true }, c.cookies.signedOut());
  });
}

/**
 * POST {basePath}/account/delete: deletes the caller's account when the session's last reverification is recent
 * (ARC-0037). The check reads lastVerifiedAt from the session row checkSession returned in this request, with
 * reverification.maxAgeSeconds as configured. `now` is ctx.clock(), except that a stamp ahead of it by no more than
 * clockSkewSeconds is taken as `now` itself, since the storage clock that wrote it may run slightly ahead; a stamp
 * further ahead is refused. Without a recent reverification it is 403 reverification_required and nothing is written.
 * Otherwise deleteUserStart (flag first, cleanup scheduled) and 200 {deleted: true} with the signed-out cookies. Other
 * refusals: 401 unauthenticated, 401 session_ended, 429 rate_limited (self_service per session), 503 unavailable.
 * The body is not read. The handler has already matched the method and path and passed the Origin check.
 */
export async function handleDeleteAccount(request: Request, ctx: SelfServiceContext): Promise<Response> {
  const c = readContext(request, ctx, "handleDeleteAccount");
  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");

    const clockNow: unknown = c.clock();
    if (typeof clockNow !== "number" || !Number.isFinite(clockNow)) throw new TypeError("handleDeleteAccount: ctx.clock must return milliseconds");
    const stamp: unknown = caller.session.lastVerifiedAt;
    const skewMs = c.config.clockSkewSeconds * 1000;
    const now = typeof stamp === "number" && stamp > clockNow && stamp - clockNow <= skewMs ? stamp : clockNow;
    const recent = requireRecentVerification(caller.session, now, c.config.reverification.maxAgeSeconds);
    if (!recent.ok) return refuse(c, "reverification_required");
    const limited = await countSelfService(c, caller);
    if (limited !== null) return limited;

    const deleted = await c.storage.deleteUserStart(caller.userId);
    // already_deleted means another request deleted the account after this one's check: the account is gone and
    // this session with it, so the answer is the same as for the request that started it.
    if (deleted?.outcome === "started" || deleted?.outcome === "already_deleted") return success({ deleted: true }, c.cookies.signedOut());
    return refuse(c, "session_ended");
  });
}
