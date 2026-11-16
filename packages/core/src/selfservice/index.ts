// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0023 REQ-0044 REQ-0065 REQ-0068 ARC-0022 ARC-0037 IMP-0015
// The self-service routes of ARC-0022 (REQ-0044): GET {basePath}/me, GET {basePath}/sessions, POST
// {basePath}/sessions/revoke, POST {basePath}/sessions/revoke-all, POST {basePath}/account/delete and POST
// {basePath}/account/unlink, and the link start POST {basePath}/{provider}/link (ARC-0048, review 11 section F), which
// follows the same rules. Each takes the standard Request and a context of pieces the fetch handler already built, and
// answers a Response.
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
// check that needs no storage (the body, the reverification of delete, unlink and the link start), so a request
// refused there writes nothing at all; the hit comes before the route's own storage work.
//
// The link start is a same-origin POST so that another site cannot begin a link: the Origin check in front of it and
// the Bearer token are the product's one cross-site defence, and nothing depends on Fetch Metadata. It answers 200
// {url} with the sealed oauth cookie rather than a redirect, because fetch would follow a cross-origin redirect itself.
//
// Responses are JSON with Cache-Control: private, no-store. No response echoes a request header or body value, and
// failures are the one refusal of ARC-0026. Nothing logs a token, a session id or a profile value: only event names
// and reason codes.
//
// The passkey routes (ARC-0078) follow the same rules and live in ./passkeys.ts, which shares the pieces below; so do
// the organisation routes (ARC-0085), in ./organizations.ts.

import type { InvitationHook } from "../api/invitation.js";
import type { EmailSender } from "../email/message.js";
import { type AuthConfig, isValidatedConfig } from "../config/index.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { AuthError, type ErrorCode, renderAuthError } from "../errors/index.js";
import type { Logger } from "../log/index.js";
import { requireRecentVerification } from "../oauth/reverify.js";
import { sealAttempt } from "../oauth/start.js";
import type { Provider } from "../providers/index.js";
import { validateRedirect } from "../redirect/index.js";
import { type AuthSecrets, isAuthSecrets } from "../secrets/index.js";
import { bucketKey, countRefusal } from "../ratelimit/index.js";
import type { SessionDoc, Storage } from "../storage/index.js";
import { EMAIL_PROVIDER } from "../storage/flows/email.js";
import { isId22 } from "../tokens/claims.js";
import type { AccessTokenClaims, AccessTokenVerifier } from "../tokens/index.js";

/** The storage operations the self-service routes call. */
export type SelfServiceStorage = Pick<
  Storage,
  "checkSession" | "getSelf" | "listSessions" | "revokeSession" | "revokeAllSessions" | "deleteUserStart" | "unlinkAccount" | "hitRateLimit"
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
  /** The app's onInvitationCreated for this request, run after an invitation's operation has committed; optional. */
  readonly onInvitationCreated?: InvitationHook | undefined;
  /** The sender for this request (ARC-0094): an invitation to an address is sent through it; undefined with no sender. */
  readonly sendEmail?: EmailSender | undefined;
}

/** The most bytes POST /sessions/revoke reads from its body; POST /account/unlink and the link start read as many. */
export const MAX_REVOKE_BODY_BYTES = 4096;

/** The provider id grammar of ARC-0043, which an unlink body's provider must follow. */
const PROVIDER_ID = /^[a-z][a-z0-9]{1,31}$/;
/** The longest providerUserId an unlink body may name, the account field's bound (ARC-0040). */
const MAX_PROVIDER_USER_ID_LENGTH = 255;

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
    /** The user's username, or null (review 18 section 5, ARC-0138): present whether or not usernames.enabled is on. */
    readonly username: string | null;
  };
  readonly accounts: readonly {
    readonly provider: string;
    readonly providerUserId: string;
    readonly login: string;
    readonly linkedAt: number;
    /** On the email account only (review 15 section 5, the five points found while the screens of gap 1 were drawn, point 2). */
    readonly passwordSet?: boolean;
    /** When the person last set the password, or null without one; on the email account only. */
    readonly passwordChangedAt?: number | null;
    /** Whether the password is turned off after 100 failed sign-ins in a row; on the email account only. */
    readonly passwordDisabled?: boolean;
  }[];
  readonly session: { readonly id: string; readonly expiresAt: number };
  /**
   * The person's second factor (ARC-0122): whether an authenticator is confirmed, the backup codes left and, only while
   * there is one, enabledAt, when it was first confirmed. Present whether or not secondFactor.enabled is on.
   */
  readonly secondFactor: { readonly authenticator: boolean; readonly backupCodesRemaining: number; readonly enabledAt?: number };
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

/** A route's context once readContext has checked it. */
export interface Context {
  readonly config: AuthConfig;
  readonly verifier: AccessTokenVerifier;
  readonly storage: SelfServiceStorage;
  readonly cookies: Pick<AuthCookieJar, "signedOut">;
  readonly addressHash: string;
  readonly clock: () => number;
  readonly logger: Logger;
  readonly onInvitationCreated: InvitationHook | undefined;
  readonly sendEmail: EmailSender | undefined;
}

/** The caller once checkSession has confirmed the token's session: ids and the session row, all from storage. */
export interface Caller {
  readonly sessionId: string;
  readonly userId: string;
  /** The name claim of the caller's access token, as a message from them shows it. */
  readonly name: string;
  readonly session: SessionDoc;
}

const STORAGE_OPERATIONS = [
  "checkSession",
  "getSelf",
  "listSessions",
  "revokeSession",
  "revokeAllSessions",
  "deleteUserStart",
  "unlinkAccount",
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

/**
 * Reads the request and each member of ctx once and checks them; a fault in the calling code is a TypeError.
 * `operations` are the storage operations the route needs besides the ones every self-service route has.
 */
export function readContext(request: unknown, ctx: SelfServiceContext, route: string, operations: readonly string[] = []): Context {
  if (!(request instanceof Request)) throw fault(route, "request", "a Request");
  if (ctx === null || typeof ctx !== "object") throw fault(route, "ctx", "an object");
  const config: unknown = ctx.config;
  const verifier: unknown = ctx.verifier;
  const storage: unknown = ctx.storage;
  const cookies: unknown = ctx.cookies;
  const addressHash: unknown = ctx.addressHash;
  const clock: unknown = ctx.clock;
  const logger: unknown = ctx.logger;
  const onInvitationCreated: unknown = ctx.onInvitationCreated;
  const sendEmail: unknown = ctx.sendEmail;

  if (!isValidatedConfig(config)) throw fault(route, "ctx.config", "the object validateConfig returned");
  if (verifier === null || typeof verifier !== "object") throw fault(route, "ctx.verifier", "the verifier createAccessTokenVerifier returned");
  requireFunction((verifier as Record<string, unknown>).verifyAccessToken, route, "ctx.verifier.verifyAccessToken");
  if (storage === null || typeof storage !== "object") throw fault(route, "ctx.storage", "the storage adapter");
  for (const name of [...STORAGE_OPERATIONS, ...operations]) requireFunction((storage as Record<string, unknown>)[name], route, `ctx.storage.${name}`);
  if (cookies === null || typeof cookies !== "object") throw fault(route, "ctx.cookies", "the jar createCookies returned");
  requireFunction((cookies as Record<string, unknown>).signedOut, route, "ctx.cookies.signedOut");
  if (typeof addressHash !== "string" || addressHash.length === 0) throw fault(route, "ctx.addressHash", "the addressHash of resolveClientAddress");
  requireFunction(clock, route, "ctx.clock");
  requireFunction(logger, route, "ctx.logger");
  if (onInvitationCreated !== undefined) requireFunction(onInvitationCreated, route, "ctx.onInvitationCreated");
  if (sendEmail !== undefined) requireFunction(sendEmail, route, "ctx.sendEmail");

  return Object.freeze({
    config,
    verifier: verifier as AccessTokenVerifier,
    storage: storage as SelfServiceStorage,
    cookies: cookies as Pick<AuthCookieJar, "signedOut">,
    addressHash,
    clock: clock as () => number,
    logger: logger as Logger,
    onInvitationCreated: onInvitationCreated as InvitationHook | undefined,
    sendEmail: sendEmail as EmailSender | undefined,
  });
}

/** A 200 JSON response with the given Set-Cookie headers. */
export function success(body: unknown, setCookies: readonly string[] = []): Response {
  const headers = new Headers({ "Content-Type": "application/json", "Cache-Control": SELF_SERVICE_CACHE_CONTROL });
  for (const cookie of setCookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(body), { status: 200, headers });
}

/** The one refusal for `code`, logged by its code alone. Two refusals with the same code are identical, byte for byte. */
export function refuse(c: Context, code: ErrorCode, retryAfterSeconds?: number): Response {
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
export async function guarded(c: Context, body: () => Promise<Response>): Promise<Response> {
  try {
    return await body();
  } catch {
    return refuse(c, "unavailable");
  }
}

/** The verified claims of the request's Bearer token, or null for no header, a malformed one or a token that fails. */
export async function verifyBearer(request: Request, c: Context): Promise<AccessTokenClaims | null> {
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
export async function checkCaller(c: Context, claims: AccessTokenClaims): Promise<Caller | null> {
  const outcome = await c.storage.checkSession(claims.sid);
  if (outcome?.outcome !== "live") return null;
  if (outcome.userId !== claims.sub || outcome.session?.sessionId !== claims.sid) return null;
  return { sessionId: claims.sid, userId: outcome.userId, name: claims.name, session: outcome.session };
}

/** One self_service hit for the caller's session: null when admitted, otherwise the rate_limited refusal. */
export async function countSelfService(c: Context, caller: Caller): Promise<Response | null> {
  return countSelfServiceFor(c, caller.sessionId);
}

/**
 * One self_service hit keyed on `subject`: the caller's session, or the challenge's user for set-up during sign-in
 * (review 16 section 17 point 2). Null when admitted, otherwise the rate_limited refusal.
 */
export async function countSelfServiceFor(c: Context, subject: string): Promise<Response | null> {
  const { limit, windowSeconds } = c.config.rateLimits.self_service;
  const answer = await c.storage.hitRateLimit(bucketKey("self_service", subject), limit, windowSeconds);
  if (answer?.outcome === "rate_limited") return refuse(c, "rate_limited", answer.retryAfterSeconds);
  if (answer?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");
  return null;
}

/** One self_read hit for the client address: null when admitted, otherwise the rate_limited refusal. */
export async function countSelfRead(c: Context): Promise<Response | null> {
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
 * The text and the parsed object of a POST body, or null. The body is read as a stream and abandoned once it passes
 * `maxBytes` (MAX_REVOKE_BODY_BYTES unless the route says otherwise); it must be strict UTF-8 JSON holding an object.
 */
export async function readJsonObject(
  request: Request,
  maxBytes: number = MAX_REVOKE_BODY_BYTES,
): Promise<{ readonly text: string; readonly record: Record<string, unknown> } | null> {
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
    if (total > maxBytes) {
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
  return { text, record: parsed as Record<string, unknown> };
}

/**
 * The text with JSON's whitespace between tokens removed and every string left exactly as written. JSON.parse keeps
 * the last of a repeated key, so a body is accepted only when this equals the parsed object written again: a repeated
 * key, or an escape sequence JSON.stringify would not write, is refused rather than guessed at.
 */
function withoutJsonWhitespace(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i] as string;
    if (inString) {
      out += char;
      if (char === "\\") {
        out += text[i + 1] ?? "";
        i++;
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === '"') {
      inString = true;
      out += char;
    } else if (char !== " " && char !== "\t" && char !== "\n" && char !== "\r") {
      out += char;
    }
  }
  return out;
}

/** True when the body's text is the parsed object written once, in its own member order (withoutJsonWhitespace). */
export function writtenOnce(body: { readonly text: string; readonly record: Record<string, unknown> }): boolean {
  return withoutJsonWhitespace(body.text) === JSON.stringify(body.record);
}

/** True when the object's members are exactly `names`, in any order. */
export function hasExactly(record: Record<string, unknown>, names: readonly string[]): boolean {
  const members = Object.keys(record);
  return members.length === names.length && names.every((name) => members.includes(name));
}

/**
 * The sessionId of POST /sessions/revoke's body, or null. The body is read as readJsonObject reads it; it must hold an
 * object whose only member is sessionId, a session id of 22 base64url characters, written once and with no escape
 * sequence. Whitespace between JSON tokens is allowed.
 */
async function readRevokeBody(request: Request): Promise<string | null> {
  const body = await readJsonObject(request);
  if (body === null) return null;
  const { text, record } = body;
  const members = Object.keys(record);
  if (members.length !== 1 || members[0] !== "sessionId") return null;
  const sessionId: unknown = record.sessionId;
  if (!isId22(sessionId)) return null;
  // JSON.parse keeps the last of a repeated key, so {"sessionId":X,"sessionId":Y} would read as Y while anything in
  // front of this code that reads the first sees X. The key and a valid value hold no whitespace and need no escape,
  // so with JSON's whitespace removed the text must be exactly the one spelling of the parsed object: a repeated key,
  // or an escape sequence in the key or the value, is refused rather than guessed at.
  return text.replace(/[\t\n\r ]/g, "") === JSON.stringify({ sessionId }) ? sessionId : null;
}

/**
 * GET {basePath}/me: the caller's user, linked accounts and session, built field by field from getSelf. 200
 * {user: {id, displayName, avatarUrl, publicMetadata, createdAt, username (or null)}, accounts: [{provider, providerUserId, login,
 * linkedAt}], session: {id, expiresAt}}, times in milliseconds since the epoch; the email account alone also carries
 * passwordSet, passwordChangedAt (or null) and passwordDisabled (review 15 section 5, the five points, point 2); then
 * secondFactor: {authenticator, backupCodesRemaining, enabledAt with an authenticator} (ARC-0122); privateMetadata, an email and anything
 * of an auth event are never read into the body. Refusals: 401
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
    const { user, accounts, session, secondFactor } = self;
    const body: MeBody = {
      user: {
        id: user.id,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        publicMetadata: user.publicMetadata,
        createdAt: user.createdAt,
        username: typeof user.username === "string" ? user.username : null,
      },
      accounts: accounts.map((account) => ({
        provider: account.provider,
        providerUserId: account.providerUserId,
        login: account.login,
        linkedAt: account.linkedAt,
        ...(account.provider === EMAIL_PROVIDER
          ? {
              passwordSet: account.passwordSet === true,
              passwordChangedAt: typeof account.passwordChangedAt === "number" ? account.passwordChangedAt : null,
              passwordDisabled: account.passwordDisabled === true,
            }
          : {}),
      })),
      session: { id: session.sessionId, expiresAt: session.expiresAt },
      secondFactor: {
        authenticator: secondFactor.authenticator === true,
        backupCodesRemaining: secondFactor.backupCodesRemaining,
        ...(typeof secondFactor.enabledAt === "number" ? { enabledAt: secondFactor.enabledAt } : {}),
      },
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
 * True when the caller's session was reverified recently (ARC-0037). The check reads lastVerifiedAt from the session
 * row checkSession returned in this request, with reverification.maxAgeSeconds as configured. `now` is ctx.clock(),
 * except that a stamp ahead of it by no more than clockSkewSeconds is taken as `now` itself, since the storage clock
 * that wrote it may run slightly ahead; a stamp further ahead is refused.
 */
export function recentlyVerified(c: Context, caller: Caller, route: string): boolean {
  const clockNow: unknown = c.clock();
  if (typeof clockNow !== "number" || !Number.isFinite(clockNow)) throw new TypeError(`${route}: ctx.clock must return milliseconds`);
  const stamp: unknown = caller.session.lastVerifiedAt;
  const skewMs = c.config.clockSkewSeconds * 1000;
  const now = typeof stamp === "number" && stamp > clockNow && stamp - clockNow <= skewMs ? stamp : clockNow;
  return requireRecentVerification(caller.session, now, c.config.reverification.maxAgeSeconds).ok;
}

/**
 * POST {basePath}/account/delete: deletes the caller's account when the session's last reverification is recent
 * (ARC-0037, recentlyVerified). Without a recent reverification it is 403 reverification_required and nothing is written.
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

    if (!recentlyVerified(c, caller, "handleDeleteAccount")) return refuse(c, "reverification_required");
    const limited = await countSelfService(c, caller);
    if (limited !== null) return limited;

    const deleted = await c.storage.deleteUserStart(caller.userId);
    // already_deleted means another request deleted the account after this one's check: the account is gone and
    // this session with it, so the answer is the same as for the request that started it.
    if (deleted?.outcome === "started" || deleted?.outcome === "already_deleted") return success({ deleted: true }, c.cookies.signedOut());
    return refuse(c, "session_ended");
  });
}

/** The provider account an unlink body names. */
interface UnlinkTarget {
  readonly provider: string;
  readonly providerUserId: string;
}

/**
 * POST /account/unlink's body, or null: an object with exactly the members provider, a provider id, and
 * providerUserId, text of 1 to 255 characters, each written once, read as readJsonObject reads it.
 */
async function readUnlinkBody(request: Request): Promise<UnlinkTarget | null> {
  const body = await readJsonObject(request);
  if (body === null || !hasExactly(body.record, ["provider", "providerUserId"]) || !writtenOnce(body)) return null;
  const { provider, providerUserId } = body.record;
  if (typeof provider !== "string" || !PROVIDER_ID.test(provider)) return null;
  if (typeof providerUserId !== "string" || providerUserId.length === 0 || providerUserId.length > MAX_PROVIDER_USER_ID_LENGTH) return null;
  return { provider, providerUserId };
}

/**
 * POST {basePath}/account/unlink with the JSON body {provider, providerUserId} (ARC-0048): removes one of the caller's
 * linked accounts while another remains. The token and checkSession, then the body (400 invalid_request), then a recent
 * reverification (403 reverification_required, nothing written), then one self_service hit, then unlinkAccount for the
 * user id checkSession confirmed. An account that does not exist and another user's get the same 404 not_found; the
 * caller's last account is 400 invalid_request; otherwise the row is deleted, users.email follows the earliest-linked
 * account that remains, account_unlinked is recorded, every other session of the user ends with reason
 * credential_removed while the caller's stays, and the answer is 200 {done: true}. Unlinking does not use up the
 * reverification. Other refusals: 401 unauthenticated, 401 session_ended, 429 rate_limited (self_service per session),
 * 503 unavailable. The handler has already matched the method and path and passed the Origin check.
 */
export async function handleUnlinkAccount(request: Request, ctx: SelfServiceContext): Promise<Response> {
  const c = readContext(request, ctx, "handleUnlinkAccount");
  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");
    const target = await readUnlinkBody(request);
    if (target === null) return refuse(c, "invalid_request");
    if (!recentlyVerified(c, caller, "handleUnlinkAccount")) return refuse(c, "reverification_required");
    const limited = await countSelfService(c, caller);
    if (limited !== null) return limited;

    const result = await c.storage.unlinkAccount(caller.userId, target, caller.sessionId);
    switch (result?.outcome) {
      case "unlinked":
        return success({ done: true });
      case "not_found":
        return refuse(c, "not_found");
      case "last_account":
        return refuse(c, "invalid_request");
      default:
        throw new Error("unlinkAccount gave an outcome the storage interface does not name");
    }
  });
}

/** What the link start takes besides a self-service route's context: the route's provider and the sealing pieces. */
export interface LinkStartContext extends SelfServiceContext {
  /** The route's provider: one of config.providers, the very object the config holds. */
  readonly provider: Provider;
  /** The auth-role secrets, whose providerCredentials gives the route's client id. */
  readonly secrets: AuthSecrets;
  /** The oauth cookie's sealing key: deriveOAuthFlowKey(secrets.masterSecret()). */
  readonly flowKey: CryptoKey;
  /** createCookies(config); the link start uses signedOut, oauth and names. */
  readonly cookies: Pick<AuthCookieJar, "signedOut" | "oauth" | "names">;
}

/** The redirect of the link start's body, or null: an object whose only member is redirect, text written once. */
async function readLinkBody(request: Request): Promise<string | null> {
  const body = await readJsonObject(request);
  if (body === null || !hasExactly(body.record, ["redirect"]) || !writtenOnce(body)) return null;
  const { redirect } = body.record;
  return typeof redirect === "string" ? redirect : null;
}

/**
 * POST {basePath}/{provider}/link with the JSON body {redirect} (ARC-0048, review 11 section F): starts a link of an
 * account at the route's provider to the caller's user. The token and checkSession (401), then the body (400
 * invalid_request), then a recent reverification (403 reverification_required, nothing written), then one self_service
 * hit (429). The redirect must be a relative path, as for a reverification; another value falls back to afterSignInUrl
 * with no bucket and no event. Then one attempt is sealed with intent link and the caller's session id, the provider
 * asked to reauthenticate, and the answer is 200 {url}, the provider's authorize URL, with the oauth cookie. Starting a
 * link does not use up the reverification; completing one does (linkAccount). A provider whose authorizationUrl fails
 * is oauth_failed with no cookie. The handler has already matched the method and path and passed the Origin check.
 */
export async function handleLinkStart(request: Request, ctx: LinkStartContext): Promise<Response> {
  const c = readContext(request, ctx, "handleLinkStart");
  const provider: unknown = ctx.provider;
  const secrets: unknown = ctx.secrets;
  const flowKey: unknown = ctx.flowKey;
  const cookies = c.cookies as LinkStartContext["cookies"];
  if (!c.config.providers.some((listed) => listed === provider)) throw fault("handleLinkStart", "ctx.provider", "one of the config's providers");
  if (!isAuthSecrets(secrets)) throw fault("handleLinkStart", "ctx.secrets", "the auth-role object from fromEnv");
  if (!(flowKey instanceof CryptoKey) || flowKey.algorithm.name !== "AES-GCM") throw fault("handleLinkStart", "ctx.flowKey", "the key from deriveOAuthFlowKey");
  requireFunction((cookies as Record<string, unknown>).oauth, "handleLinkStart", "ctx.cookies.oauth");
  const oauthCookieName: unknown = (cookies.names as { readonly oauth?: unknown } | undefined)?.oauth;
  if (typeof oauthCookieName !== "string" || oauthCookieName.length === 0) throw fault("handleLinkStart", "ctx.cookies.names", "the jar's cookie names");
  const routeProvider = provider as Provider;
  const credentials = secrets.providerCredentials(routeProvider.id);
  if (credentials === null) throw fault("handleLinkStart", "ctx.secrets", "holding credentials for the route's provider");

  return guarded(c, async () => {
    const claims = await verifyBearer(request, c);
    if (claims === null) return refuse(c, "unauthenticated");
    const caller = await checkCaller(c, claims);
    if (caller === null) return refuse(c, "session_ended");
    const given = await readLinkBody(request);
    if (given === null) return refuse(c, "invalid_request");
    if (!recentlyVerified(c, caller, "handleLinkStart")) return refuse(c, "reverification_required");
    const limited = await countSelfService(c, caller);
    if (limited !== null) return limited;

    const { target } = validateRedirect(given, { config: c.config, relativeOnly: true });
    const attempt = await sealAttempt(
      { config: c.config, provider: routeProvider, credentials, flow: { key: flowKey, cookieName: oauthCookieName, nowMs: c.clock() } },
      { redirect: target, intent: "link", sessionId: caller.sessionId },
    );
    if (attempt === null) {
      c.logger("oauth.provider_failed", "oauth_failed");
      return refuse(c, "oauth_failed");
    }
    return success({ url: attempt.location }, [cookies.oauth(attempt.sealed)]);
  });
}
