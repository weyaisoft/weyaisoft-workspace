// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0098 REQ-0099 REQ-0100 REQ-0101 REQ-0102 ARC-0026 ARC-0037 ARC-0045 ARC-0046 IMP-0061
// The admin routes of ARC-0046 (REQ-0098 to REQ-0102), served by the auth handler under {basePath}/admin/:
// GET /admin/users, GET /admin/user, GET /admin/user/sessions and GET /admin/events, and POST /admin/user/ban,
// /admin/user/unban, /admin/user/delete, /admin/sessions/revoke and /admin/sessions/revoke-all. With passkeys on
// (ARC-0078), GET /admin/user's answer also lists the user's passkeys and POST /admin/user/passkeys/remove removes one,
// a write like the session revokes: no reverification, the admin recorded as actor. With secondFactor.enabled on
// (ARC-0119), POST /admin/user/second-factor/remove takes { userId } and removes the user's second factor after the
// admin's own recent verification, which it keeps; every session of the user ends with credential_removed, the admin is
// the actor of second_factor_removed, and the notice is the administrator's wording. A target with no second factor is
// 404 not_found. GET /admin/user's answer carries the user's secondFactor: { authenticator, backupCodesRemaining } and,
// with an authenticator, enabledAt.
//
// With usernames.enabled on (ARC-0139, review 18 section 12 point 9), POST /admin/user/username takes { userId } and only
// clears the user's username, after the admin's own recent verification, which it keeps, as ban does: username_changed
// records the admin as actor, and a user who holds no name is answered the same with nothing written. GET /admin/user's
// user and every entry of GET /admin/users carry username, the name or null, whatever the setting is, and the list's
// search takes searchBy=username, a prefix of the stored name in any letter case.
//
// With organisations on (ARC-0086), the admin acts on any organisation whatever their own role in it, as the actor
// "admin", so each event records the admin as actorUserId: GET /admin/organizations (a page of organisations), GET
// /admin/organization (one, with a page of its members and its publicMetadata), and POST /admin/organization/update,
// /admin/organization/delete (after a recent reverification), /admin/organization/members/add, /role and /remove, each
// with a JSON body naming the organisation by organizationId and a member by userId; GET /admin/user's answer also lists
// the user's memberships. POST /admin/organization/invitations/create and /revoke (ARC-0084) create an invitation, with
// the admin as invitedBy, answering its link once, and revoke one; GET /admin/organization also lists the open
// invitations, never with a token or a hash. The admin is exempt from the rule that nobody grants beyond their own role, but not from the
// last-manager rule, which the operations keep for everyone. The rule that an admin does not act on themselves or on
// another admin is for the user routes; a membership is not the user, so an admin may add or remove any user, an admin
// included, to repair an organisation. The plain refusals the screens tell apart (slug_taken, unknown_role, not_member,
// already_member, last_manager) are 400 invalid_request with a `reason`, as on the member's routes.
//
// The fetch handler puts these paths in its route table only when admins.userIds is not empty, so with no admins every
// method on them is the handler's own 404; it matches the method (405 with Allow) and, for a POST, refuses a missing,
// null or unlisted Origin before any of this runs. Then, in this order:
//
//   token        the Bearer access token is verified locally;
//   admins list  the token's sub must be in admins.userIds;
//   live session checkSession reads the token's session: it must be live, and the token's sub must own it;
//   bucket       one hit on admin_read (GET) or admin_write (POST) for the session, 429 with Retry-After;
//   input        the query or the JSON body, anything malformed 400 invalid_request;
//   target       a write on the caller or on a listed admin is 400 invalid_request, by the request's text with no
//                storage call, then by the stored id; a user id that storage holds under another spelling is 400
//                invalid_request; a target user that does not exist or is deleted, or a session that is not the target
//                user's, is 404 not_found;
//   reverification  ban, unban, delete, the second factor's removal and the username's clear only: the session row's lastVerifiedAt within
//                reverification.maxAgeSeconds (ARC-0037), otherwise 403 reverification_required.
//
// A failure at the token, the admins list or the live session is the handler's own 404 for a path that does not exist:
// the same renderer, so the same status, body and headers, and nothing logged. The token and the admins list make no
// storage call, as a path that does not exist makes none; the live session makes one checkSession read whatever made
// it fail (no row, a revoked or expired session, a banned or deleted user, a sub that does not own it). So a caller who
// is not an admin learns nothing about these routes. Past that check a refusal may say that a target user or session
// does not exist: the one exception to ARC-0026, for listed admins only.
//
// A user id from the request is checked against the id storage returns for it: an adapter may resolve more than one
// spelling of an id to the same row (Convex's normalizeId does), so a second spelling is 400 invalid_request, one user
// has one address, and every later read or write is given the stored id, never the request's text. That keeps "not
// yourself, not another admin" from being passed by naming an admin another way.
//
// Every write passes the caller's user id to the flow as actorUserId, so its events record the admin beside the user
// they are about (REQ-0101). Every body is built here field by field from what the flow returned (REQ-0102), never by
// removing fields from a record, and every response carries Cache-Control: private, no-store. Nothing logs a token, a
// session id or an id from the request: only event names and reason codes.

import { type AuthConfig, isUserIdText, isValidatedConfig } from "../config/index.js";
import { AuthError, type ErrorCode, renderAuthError } from "../errors/index.js";
import type { Logger } from "../log/index.js";
import { requireRecentVerification } from "../oauth/reverify.js";
import { deliverInvitation, type InvitationHook, newInvitationLink, readInvitationAddress, sendInvitationEmail } from "../api/invitation.js";
import { countEmailSend } from "../email/limits.js";
import type { EmailSender } from "../email/message.js";
import { bucketKey } from "../ratelimit/index.js";
import { organizationPolicy } from "../config/organizations.js";
import {
  type OrganizationRefusalReason,
  areIds,
  isCursor as isOrganizationCursor,
  isRoleText,
  invitationView,
  memberView,
  organizationRefusal,
  readChanges,
  readExpiry,
  readOrganizationBody,
  readOrganizationIdQuery,
  readOrganizationQuery,
} from "../selfservice/organizations.js";
import { passkeyView } from "../selfservice/passkeys.js";
import type { AdminEventEntry, AdminListUsersInput, AdminUserEntry, AdminUserView, SessionDoc, Storage } from "../storage/index.js";
import type { OrganizationPolicy } from "../storage/operations.js";
import { isId22 } from "../tokens/claims.js";
import type { AccessTokenClaims, AccessTokenVerifier } from "../tokens/index.js";

/**
 * The admin routes, by the function each one runs: nine, the passkey removal while passkeys are on, and nine
 * organisation routes while organisations are.
 */
export const ADMIN_ROUTES = Object.freeze([
  "adminUsers",
  "adminUser",
  "adminUserSessions",
  "adminEvents",
  "adminBan",
  "adminUnban",
  "adminDelete",
  "adminRevoke",
  "adminRevokeAll",
  "adminRemovePasskey",
  "adminRemoveSecondFactor",
  "adminUsername",
  "adminOrganizations",
  "adminOrganization",
  "adminOrganizationUpdate",
  "adminOrganizationDelete",
  "adminOrganizationAddMember",
  "adminOrganizationSetRole",
  "adminOrganizationRemoveMember",
  "adminOrganizationCreateInvitation",
  "adminOrganizationRevokeInvitation",
] as const);

export type AdminRouteName = (typeof ADMIN_ROUTES)[number];

/** The storage operations the admin routes call. */
export const ADMIN_STORAGE_OPERATIONS = Object.freeze([
  "checkSession",
  "hitRateLimit",
  "adminListUsers",
  "adminGetUser",
  "adminListSessions",
  "adminListEvents",
  "banUser",
  "unbanUser",
  "deleteUserStart",
  "revokeSession",
  "revokeAllSessions",
] as const satisfies readonly (keyof Storage)[]);

/** The storage operations the admin routes call besides those while passkeys are on. */
export const ADMIN_PASSKEY_STORAGE_OPERATIONS = Object.freeze(["listPasskeys", "removePasskey"] as const satisfies readonly (keyof Storage)[]);

/** The storage operations the admin routes call besides those while secondFactor.enabled is on. */
export const ADMIN_SECOND_FACTOR_STORAGE_OPERATIONS = Object.freeze(["removeSecondFactor"] as const satisfies readonly (keyof Storage)[]);

/** The storage operations the admin routes call besides those while usernames.enabled is on. */
export const ADMIN_USERNAME_STORAGE_OPERATIONS = Object.freeze(["changeUsername"] as const satisfies readonly (keyof Storage)[]);

/** The storage operations the admin routes call besides those while organisations are on. */
export const ADMIN_ORGANIZATION_STORAGE_OPERATIONS = Object.freeze([
  "adminListOrganizations",
  "getOrganization",
  "listMembers",
  "updateOrganization",
  "deleteOrganization",
  "addMember",
  "setMemberRole",
  "removeMember",
  "listMyOrganizations",
  "listInvitations",
  "createInvitation",
  "revokeInvitation",
] as const satisfies readonly (keyof Storage)[]);

export type AdminStorage = Pick<Storage, (typeof ADMIN_STORAGE_OPERATIONS)[number]> &
  Partial<Pick<Storage, (typeof ADMIN_PASSKEY_STORAGE_OPERATIONS)[number]>> &
  Partial<Pick<Storage, (typeof ADMIN_SECOND_FACTOR_STORAGE_OPERATIONS)[number]>> &
  Partial<Pick<Storage, (typeof ADMIN_USERNAME_STORAGE_OPERATIONS)[number]>> &
  Partial<Pick<Storage, (typeof ADMIN_ORGANIZATION_STORAGE_OPERATIONS)[number]>>;

type OrganizationStorage = Pick<Storage, (typeof ADMIN_ORGANIZATION_STORAGE_OPERATIONS)[number]>;

/** What an admin route is given besides the request: pieces the fetch handler built. */
export interface AdminContext {
  /** The object validateConfig returned; admins.userIds is read from it. */
  readonly config: AuthConfig;
  /** createAccessTokenVerifier(config, publicSetOf(secrets)). */
  readonly verifier: AccessTokenVerifier;
  readonly storage: AdminStorage;
  /** The time in milliseconds since the epoch: the clock the storage adapter's transactions read. */
  readonly clock: () => number;
  readonly logger: Logger;
  /** The app's onInvitationCreated for this request, run after an invitation's operation has committed; optional. */
  readonly onInvitationCreated?: InvitationHook | undefined;
  /** The sender for this request (ARC-0094): an invitation to an address is sent through it; undefined with no sender. */
  readonly sendEmail?: EmailSender | undefined;
  /** The client-address HMAC, the email_send bucket's subject; needed only for an invitation sent to an address. */
  readonly addressHash?: string | undefined;
}

/** The most bytes an admin POST reads from its body. */
export const MAX_ADMIN_BODY_BYTES = 4096;
/** The longest search term, in UTF-16 code units: the longest email address, which fits an id and a login too. */
export const MAX_SEARCH_LENGTH = 254;
/** The longest cursor, in characters. */
export const MAX_CURSOR_LENGTH = 512;
/** The Cache-Control value of every admin response. */
export const ADMIN_CACHE_CONTROL = "private, no-store";

const POST_ROUTES: ReadonlySet<AdminRouteName> = new Set([
  "adminBan",
  "adminUnban",
  "adminDelete",
  "adminRevoke",
  "adminRevokeAll",
  "adminRemovePasskey",
  "adminRemoveSecondFactor",
  "adminUsername",
  "adminOrganizationUpdate",
  "adminOrganizationDelete",
  "adminOrganizationAddMember",
  "adminOrganizationSetRole",
  "adminOrganizationRemoveMember",
  "adminOrganizationCreateInvitation",
  "adminOrganizationRevokeInvitation",
]);
const ORGANIZATION_ROUTES: ReadonlySet<AdminRouteName> = new Set([
  "adminOrganizations",
  "adminOrganization",
  "adminOrganizationUpdate",
  "adminOrganizationDelete",
  "adminOrganizationAddMember",
  "adminOrganizationSetRole",
  "adminOrganizationRemoveMember",
  "adminOrganizationCreateInvitation",
  "adminOrganizationRevokeInvitation",
]);
const ROUTE_NAMES: ReadonlySet<string> = new Set(ADMIN_ROUTES);

// RFC 6750 section 2.1: the scheme (any case), one or more spaces, then one b64token.
const BEARER = /^bearer +([A-Za-z0-9\-._~+/]+=*)$/i;
const CURSOR = /^[A-Za-z0-9._-]+$/;
const fatalUtf8 = new TextDecoder("utf-8", { fatal: true });

interface Context {
  readonly config: AuthConfig;
  readonly admins: ReadonlySet<string>;
  readonly verifier: AccessTokenVerifier;
  readonly storage: AdminStorage;
  readonly clock: () => number;
  readonly logger: Logger;
  readonly onInvitationCreated: InvitationHook | undefined;
  readonly sendEmail: EmailSender | undefined;
  readonly addressHash: string | undefined;
  /** organizationPolicy(config) while organisations are on, otherwise null. */
  readonly policy: OrganizationPolicy | null;
}

/** The caller once the admin check has passed: ids and the session row, all from storage. */
interface Caller {
  readonly sessionId: string;
  readonly userId: string;
  readonly name: string;
  readonly session: SessionDoc;
}

function fault(member: string, what: string): TypeError {
  return new TypeError(`handleAdmin: ${member} must be ${what}`);
}

function requireFunction(value: unknown, member: string): void {
  if (typeof value !== "function") throw fault(member, "a function");
}

/** Reads the request and each member of ctx once and checks them; a fault in the calling code is a TypeError. */
function readContext(route: unknown, request: unknown, ctx: AdminContext): Context {
  if (typeof route !== "string" || !ROUTE_NAMES.has(route)) throw fault("route", "one of the admin route names");
  if (!(request instanceof Request)) throw fault("request", "a Request");
  if (ctx === null || typeof ctx !== "object") throw fault("ctx", "an object");
  const config: unknown = ctx.config;
  const verifier: unknown = ctx.verifier;
  const storage: unknown = ctx.storage;
  const clock: unknown = ctx.clock;
  const logger: unknown = ctx.logger;
  const onInvitationCreated: unknown = ctx.onInvitationCreated;
  if (!isValidatedConfig(config)) throw fault("ctx.config", "the object validateConfig returned");
  if (verifier === null || typeof verifier !== "object") throw fault("ctx.verifier", "the verifier createAccessTokenVerifier returned");
  requireFunction((verifier as Record<string, unknown>).verifyAccessToken, "ctx.verifier.verifyAccessToken");
  if (storage === null || typeof storage !== "object") throw fault("ctx.storage", "the storage adapter");
  for (const name of ADMIN_STORAGE_OPERATIONS) requireFunction((storage as Record<string, unknown>)[name], `ctx.storage.${name}`);
  if (config.passkeys.enabled) {
    for (const name of ADMIN_PASSKEY_STORAGE_OPERATIONS) requireFunction((storage as Record<string, unknown>)[name], `ctx.storage.${name}`);
  }
  if (config.secondFactor.enabled) {
    for (const name of ADMIN_SECOND_FACTOR_STORAGE_OPERATIONS) requireFunction((storage as Record<string, unknown>)[name], `ctx.storage.${name}`);
  } else if (route === "adminRemoveSecondFactor") {
    throw fault("ctx.config", "a config with secondFactor.enabled set to true for the second factor's removal");
  }
  if (config.usernames.enabled) {
    for (const name of ADMIN_USERNAME_STORAGE_OPERATIONS) requireFunction((storage as Record<string, unknown>)[name], `ctx.storage.${name}`);
  } else if (route === "adminUsername") {
    throw fault("ctx.config", "a config with usernames.enabled set to true for the username's clear");
  }
  if (config.organizations.enabled) {
    for (const name of ADMIN_ORGANIZATION_STORAGE_OPERATIONS) requireFunction((storage as Record<string, unknown>)[name], `ctx.storage.${name}`);
  } else if (ORGANIZATION_ROUTES.has(route as AdminRouteName)) {
    throw fault("ctx.config", "a config with organizations.enabled set to true for an organisation route");
  }
  requireFunction(clock, "ctx.clock");
  requireFunction(logger, "ctx.logger");
  if (onInvitationCreated !== undefined) requireFunction(onInvitationCreated, "ctx.onInvitationCreated");
  const sendEmail: unknown = ctx.sendEmail;
  const addressHash: unknown = ctx.addressHash;
  if (sendEmail !== undefined) requireFunction(sendEmail, "ctx.sendEmail");
  if (addressHash !== undefined && (typeof addressHash !== "string" || addressHash.length === 0)) throw fault("ctx.addressHash", "the addressHash of resolveClientAddress");
  return Object.freeze({
    config,
    admins: new Set(config.admins.userIds),
    verifier: verifier as AccessTokenVerifier,
    storage: storage as AdminStorage,
    clock: clock as () => number,
    logger: logger as Logger,
    onInvitationCreated: onInvitationCreated as InvitationHook | undefined,
    sendEmail: sendEmail as EmailSender | undefined,
    addressHash: addressHash as string | undefined,
    policy: config.organizations.enabled ? organizationPolicy(config) : null,
  });
}

function render(c: Context, error: AuthError): Response {
  const response = renderAuthError(error, { navigation: false, publicUrl: c.config.publicUrl, signInUrl: c.config.signInUrl });
  response.headers.set("Cache-Control", ADMIN_CACHE_CONTROL);
  return response;
}

/**
 * The answer to a failed admin check: the handler's 404 for a path that does not exist, from the same renderer with
 * the same headers, and nothing logged, so the answer does not show that the path is an admin route.
 */
function notAnAdmin(c: Context): Response {
  return render(c, new AuthError("not_found"));
}

/** A refusal past the admin check, logged by its code alone. */
function refuse(c: Context, code: ErrorCode, retryAfterSeconds?: number): Response {
  c.logger(code === "unavailable" ? "admin.failed" : "admin.refused", code);
  return render(c, code === "rate_limited" ? new AuthError(code, { retryAfterSeconds }) : new AuthError(code));
}

function success(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": ADMIN_CACHE_CONTROL },
  });
}

const DONE = Object.freeze({ done: true });

/** The verified claims of the request's Bearer token, or null for no header, a malformed one or a token that fails. */
async function verifyBearer(request: Request, c: Context): Promise<AccessTokenClaims | null> {
  const header = request.headers.get("Authorization");
  if (header === null) return null;
  const match = BEARER.exec(header);
  if (match === null) return null;
  const result: { readonly ok?: unknown; readonly claims?: AccessTokenClaims } | null | undefined = await c.verifier.verifyAccessToken(match[1]);
  return result?.ok === true && result.claims !== undefined ? result.claims : null;
}

/** checkSession for the token's sid: the caller when the session is live and the token's sub owns it, otherwise null. */
async function checkCaller(c: Context, claims: AccessTokenClaims): Promise<Caller | null> {
  const outcome = await c.storage.checkSession(claims.sid);
  if (outcome?.outcome !== "live") return null;
  if (outcome.userId !== claims.sub || outcome.session?.sessionId !== claims.sid) return null;
  return { sessionId: claims.sid, userId: outcome.userId, name: claims.name, session: outcome.session };
}

/** One hit on admin_read or admin_write for the caller's session: null when admitted, otherwise the refusal. */
async function countHit(c: Context, route: AdminRouteName, caller: Caller): Promise<Response | null> {
  const bucket = POST_ROUTES.has(route) ? "admin_write" : "admin_read";
  const { limit, windowSeconds } = c.config.rateLimits[bucket];
  const answer = await c.storage.hitRateLimit(bucketKey(bucket, caller.sessionId), limit, windowSeconds);
  if (answer?.outcome === "rate_limited") return refuse(c, "rate_limited", answer.retryAfterSeconds);
  if (answer?.outcome !== "allowed") throw new Error("hitRateLimit gave an outcome the storage interface does not name");
  return null;
}

// ---- input ----

/** The query's parameters when each is one of `allowed` and appears at most once; otherwise null. */
function readQuery(url: URL, allowed: readonly string[]): Map<string, string> | null {
  const values = new Map<string, string>();
  for (const [name, value] of url.searchParams) {
    if (!allowed.includes(name) || values.has(name)) return null;
    values.set(name, value);
  }
  return values;
}

function isSearchTerm(value: string): boolean {
  if (value.length === 0 || value.length > MAX_SEARCH_LENGTH) return false;
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x20 || unit === 0x7f) return false;
  }
  return value.trim() === value;
}

function isCursor(value: string): boolean {
  return value.length <= MAX_CURSOR_LENGTH && CURSOR.test(value);
}

type UsersQuery = AdminListUsersInput;
type SearchField = NonNullable<UsersQuery["search"]>["by"];

/**
 * The values of searchBy: the one field a search matches. id is the stored user id exactly; login and email match an
 * account's from the start, in any letter case (review 14 section 15.2); username matches the user's stored name from
 * the start, in any letter case (ARC-0139). The result is shown to the admin and nothing more: every route that acts on
 * a user names them by the stored id through resolveUser, never by a search.
 */
const SEARCH_FIELDS: readonly SearchField[] = ["id", "login", "email", "username"];

function isSearchField(value: string): value is SearchField {
  return (SEARCH_FIELDS as readonly string[]).includes(value);
}

/**
 * GET /admin/users: search with searchBy, banned=1 and cursor, each optional. searchBy is given exactly when search
 * is, and names one of SEARCH_FIELDS. A cursor is the nextCursor of the same list or search; storage checks it.
 */
function parseUsersQuery(url: URL): UsersQuery | null {
  const query = readQuery(url, ["search", "searchBy", "banned", "cursor"]);
  if (query === null) return null;
  const search = query.get("search") ?? null;
  const searchBy = query.get("searchBy") ?? null;
  const banned = query.get("banned");
  const cursor = query.get("cursor") ?? null;
  if ((search === null) !== (searchBy === null)) return null;
  if (search !== null && !isSearchTerm(search)) return null;
  if (searchBy !== null && !isSearchField(searchBy)) return null;
  if (banned !== undefined && banned !== "1") return null;
  if (cursor !== null && !isCursor(cursor)) return null;
  return { search: search === null || searchBy === null ? null : { by: searchBy, text: search }, banned: banned === "1", cursor };
}

/** GET /admin/user and GET /admin/user/sessions: exactly userId. */
function parseUserQuery(url: URL): string | null {
  const query = readQuery(url, ["userId"]);
  const userId = query?.get("userId");
  return userId !== undefined && isUserIdText(userId) ? userId : null;
}

type EventsQuery = { readonly userId: string | null; readonly cursor: string | null };

/** GET /admin/events: userId and cursor, each optional. */
function parseEventsQuery(url: URL): EventsQuery | null {
  const query = readQuery(url, ["userId", "cursor"]);
  if (query === null) return null;
  const userId = query.get("userId") ?? null;
  const cursor = query.get("cursor") ?? null;
  if (userId !== null && !isUserIdText(userId)) return null;
  if (cursor !== null && !isCursor(cursor)) return null;
  return { userId, cursor };
}

type WriteBody = { readonly userId: string; readonly second: string | null };

/**
 * The JSON body of an admin POST, or null. The body is read as a stream and abandoned once it passes
 * MAX_ADMIN_BODY_BYTES; it must be strict UTF-8 JSON holding an object with exactly these members: userId, a user id of
 * 1 to 64 printable ASCII characters, and the route's `second` member when it has one: for the single revoke
 * sessionId, 22 base64url characters, and for the passkey removal passkeyId, a row id of the user id's grammar. Each
 * is written once; whitespace between JSON tokens is allowed. JSON.parse keeps the last of a repeated key, so with
 * JSON's whitespace removed the text must be exactly the parsed object written again: a repeated key is refused rather
 * than guessed at.
 */
async function readBody(request: Request, second: "sessionId" | "passkeyId" | null): Promise<WriteBody | null> {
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
    if (total > MAX_ADMIN_BODY_BYTES) {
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
  const members = Object.keys(parsed).sort();
  const expected = second === null ? ["userId"] : [second, "userId"].sort();
  if (members.length !== expected.length || members.some((member, i) => member !== expected[i])) return null;
  const record = parsed as Record<string, unknown>;
  const userId = record.userId;
  const secondValue = second === null ? null : record[second];
  if (!isUserIdText(userId)) return null;
  if (second === "sessionId" && !isId22(secondValue)) return null;
  if (second === "passkeyId" && !isUserIdText(secondValue)) return null;
  if (text.replace(/[\t\n\r ]/g, "") !== JSON.stringify(parsed)) return null;
  return { userId, second: secondValue as string | null };
}

// ---- responses, built from allow-lists ----

/** A provider id from storage, or a throw (503) when storage handed back something else in its place. */
function providerId(value: unknown): string {
  if (typeof value !== "string") throw new Error("adminListUsers gave a provider the storage interface does not name");
  return value;
}

/**
 * One user of the list: the flow's allow-listed fields copied one by one, the email only as text, providers as ids
 * only, and isAdmin from admins.userIds; the list itself never leaves the server.
 */
function userEntry(c: Context, entry: AdminUserEntry): AdminUserEntry & { readonly isAdmin: boolean } {
  return {
    id: entry.id,
    displayName: entry.displayName,
    avatarUrl: entry.avatarUrl,
    ...(typeof entry.email === "string" ? { email: entry.email } : {}),
    createdAt: entry.createdAt,
    bannedAt: entry.bannedAt,
    ...(typeof entry.login === "string" ? { login: entry.login } : {}),
    providers: entry.providers.map(providerId),
    username: typeof entry.username === "string" ? entry.username : null,
    isAdmin: c.admins.has(entry.id),
  };
}

function eventEntry(event: AdminEventEntry): AdminEventEntry {
  return {
    type: event.type,
    at: event.at,
    ...(event.userId === undefined ? {} : { userId: event.userId }),
    ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
    ...(event.reason === undefined ? {} : { reason: event.reason }),
    ...(event.actorUserId === undefined ? {} : { actorUserId: event.actorUserId }),
    ...(event.provider === undefined ? {} : { provider: event.provider }),
    ...(event.providerUserId === undefined ? {} : { providerUserId: event.providerUserId }),
  };
}

// ---- the routes ----

async function users(c: Context, url: URL): Promise<Response> {
  const query = parseUsersQuery(url);
  if (query === null) return refuse(c, "invalid_request");
  const result = await c.storage.adminListUsers(query);
  switch (result?.outcome) {
    case "page":
      return success({ users: result.users.map((entry) => userEntry(c, entry)), nextCursor: result.nextCursor });
    case "search":
      return success({ users: result.users.map((entry) => userEntry(c, entry)), nextCursor: result.nextCursor });
    case "invalid_cursor":
      return refuse(c, "invalid_request");
    default:
      throw new Error("adminListUsers gave an outcome the storage interface does not name");
  }
}

/**
 * The user a request names by `text`, as storage holds them: 404 not_found when there is none (or they are deleted),
 * 400 invalid_request when storage resolved the text to a user whose stored id is spelled otherwise.
 */
async function resolveUser(c: Context, text: string): Promise<AdminUserView | Response> {
  const view = await c.storage.adminGetUser(text);
  if (view === null) return refuse(c, "not_found");
  if (view.user?.id !== text) return refuse(c, "invalid_request");
  return view;
}

async function user(c: Context, url: URL): Promise<Response> {
  const userId = parseUserQuery(url);
  if (userId === null) return refuse(c, "invalid_request");
  const view = await resolveUser(c, userId);
  if (view instanceof Response) return view;
  const { user: found, accounts, secondFactor } = view;
  // With passkeys on, the user's passkeys as the user sees them, the same five fields, never a key or a counter.
  let passkeys: { readonly passkeys: ReturnType<typeof passkeyView>[] } | null = null;
  if (c.config.passkeys.enabled) {
    const entries = await (c.storage.listPasskeys as Storage["listPasskeys"])(found.id);
    if (entries === null) return refuse(c, "not_found");
    passkeys = { passkeys: entries.map(passkeyView) };
  }
  // With organisations on, the user's memberships: each organisation's profile and the role, never metadata.
  let memberships: { readonly memberships: { organizationId: string; name: string; slug: string; imageUrl: string | null; role: string }[] } | null = null;
  if (c.policy !== null) {
    const mine = await (c.storage.listMyOrganizations as Storage["listMyOrganizations"])(found.id, c.policy);
    if (mine?.outcome === "not_found") return refuse(c, "not_found");
    if (mine?.outcome !== "found") throw new Error("listMyOrganizations gave an outcome the storage interface does not name");
    memberships = {
      memberships: mine.organizations.map((entry) => ({
        organizationId: entry.organization.id,
        name: entry.organization.name,
        slug: entry.organization.slug,
        imageUrl: entry.organization.imageUrl,
        role: entry.role,
      })),
    };
  }
  return success({
    user: {
      id: found.id,
      displayName: found.displayName,
      avatarUrl: found.avatarUrl,
      ...(typeof found.email === "string" ? { email: found.email } : {}),
      createdAt: found.createdAt,
      bannedAt: found.bannedAt,
      publicMetadata: found.publicMetadata,
      username: typeof found.username === "string" ? found.username : null,
    },
    accounts: accounts.map((account) => ({
      provider: account.provider,
      login: account.login,
      ...(typeof account.email === "string" ? { email: account.email } : {}),
      emailVerified: account.emailVerified === true,
      linkedAt: account.linkedAt,
      // The password's state on the email account only: two booleans, never anything else of the password (ARC-0102).
      ...(account.provider === "email" && typeof account.passwordSet === "boolean"
        ? { passwordSet: account.passwordSet, passwordDisabled: account.passwordDisabled === true }
        : {}),
    })),
    isAdmin: c.admins.has(found.id),
    // Whether an authenticator is confirmed, the backup codes left and, with one, when it was first confirmed (ARC-0122);
    // never a secret, a code or a hash.
    secondFactor: {
      authenticator: secondFactor.authenticator === true,
      backupCodesRemaining: secondFactor.backupCodesRemaining,
      ...(typeof secondFactor.enabledAt === "number" ? { enabledAt: secondFactor.enabledAt } : {}),
    },
    ...passkeys,
    ...memberships,
  });
}

async function userSessions(c: Context, url: URL): Promise<Response> {
  const userId = parseUserQuery(url);
  if (userId === null) return refuse(c, "invalid_request");
  const view = await resolveUser(c, userId);
  if (view instanceof Response) return view;
  const list = await c.storage.adminListSessions(view.user.id);
  if (list === null) return refuse(c, "not_found");
  return success({
    sessions: list.sessions.map((session) => ({
      sessionId: session.sessionId,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      userAgent: session.userAgent,
    })),
    truncated: list.truncated === true,
  });
}

async function events(c: Context, url: URL): Promise<Response> {
  const query = parseEventsQuery(url);
  if (query === null) return refuse(c, "invalid_request");
  let userId: string | null = null;
  if (query.userId !== null) {
    const view = await resolveUser(c, query.userId);
    if (view instanceof Response) return view;
    userId = view.user.id;
  }
  const result = await c.storage.adminListEvents({ userId, cursor: query.cursor });
  switch (result?.outcome) {
    case "page": {
      const names = Object.fromEntries(
        result.users.map((named) => [named.userId, { displayName: named.displayName, ...(named.login === undefined ? {} : { login: named.login }) }]),
      );
      return success({ events: result.events.map(eventEntry), users: names, nextCursor: result.nextCursor });
    }
    case "not_found":
      return refuse(c, "not_found");
    case "invalid_cursor":
      return refuse(c, "invalid_request");
    default:
      throw new Error("adminListEvents gave an outcome the storage interface does not name");
  }
}

/** ARC-0037's check on the caller's session row, as POST /account/delete makes it. */
function recentlyVerified(c: Context, caller: Caller): boolean {
  const clockNow: unknown = c.clock();
  if (typeof clockNow !== "number" || !Number.isFinite(clockNow)) throw new TypeError("handleAdmin: ctx.clock must return milliseconds");
  const stamp: unknown = caller.session.lastVerifiedAt;
  const skewMs = c.config.clockSkewSeconds * 1000;
  // The storage clock that wrote the stamp may run slightly ahead: a stamp ahead by no more than the skew is `now`.
  const now = typeof stamp === "number" && stamp > clockNow && stamp - clockNow <= skewMs ? stamp : clockNow;
  return requireRecentVerification(caller.session, now, c.config.reverification.maxAgeSeconds).ok;
}

async function write(c: Context, route: AdminRouteName, request: Request, caller: Caller): Promise<Response> {
  const body = await readBody(request, route === "adminRevoke" ? "sessionId" : route === "adminRemovePasskey" ? "passkeyId" : null);
  if (body === null) return refuse(c, "invalid_request");
  // The target, before any reverification: never the caller (they use their own self-service routes) and never a
  // listed admin. The request's text is compared first, with no storage call; then the id storage resolved it to, so a
  // second spelling of an admin's id is refused too. Nothing is written and no event recorded on a refusal.
  if (body.userId === caller.userId || c.admins.has(body.userId)) return refuse(c, "invalid_request");
  const view = await resolveUser(c, body.userId);
  if (view instanceof Response) return view;
  const target = view.user.id;
  if (target === caller.userId || c.admins.has(target)) return refuse(c, "invalid_request");
  const actor = caller.userId;

  if (route === "adminRevoke") {
    const sessionId = body.second as string;
    const check = await c.storage.checkSession(sessionId);
    // The session's stored owner must be the stored target, so a session of the caller or of another admin is never
    // reached, whatever spelling named the user.
    const owner = check?.outcome === "live" || check?.outcome === "not_live" ? check.userId : undefined;
    if (owner === undefined || owner !== target) return refuse(c, "not_found");
    // A session of the target that has already ended: nothing to write, and the same answer.
    if (check?.outcome !== "live") return success(DONE);
    const revoked = await c.storage.revokeSession(sessionId, "admin", actor);
    const done = revoked?.outcome === "revoked" || (revoked?.outcome === "already_ended" && revoked.userId === target);
    return done ? success(DONE) : refuse(c, "not_found");
  }
  if (route === "adminRevokeAll") {
    const revoked = await c.storage.revokeAllSessions(target, actor);
    return revoked?.outcome === "revoked" ? success(DONE) : refuse(c, "not_found");
  }
  if (route === "adminRemovePasskey") {
    // Like a session revoke, protective and asking no reverification; the user's last way to sign in stays, by the
    // same rule as the user's own removal (review 14 section 8), and is 400 invalid_request.
    const removed = await (c.storage.removePasskey as Storage["removePasskey"])({ userId: target, actorUserId: actor }, body.second as string);
    switch (removed?.outcome) {
      case "removed":
        return success(DONE);
      case "last_method":
        return refuse(c, "invalid_request");
      case "not_found":
        return refuse(c, "not_found");
      default:
        throw new Error("removePasskey gave an outcome the storage interface does not name");
    }
  }

  if (!recentlyVerified(c, caller)) return refuse(c, "reverification_required");
  switch (route) {
    case "adminRemoveSecondFactor": {
      // The admin's verification is kept; every session of the user ends, the admin is the actor, and the notice is
      // asked for only while email.sender is set (ARC-0119).
      const remover = { userId: target, actorUserId: actor };
      const removed = await (c.storage.removeSecondFactor as Storage["removeSecondFactor"])(remover, c.config.email.sender !== null);
      if (removed?.outcome === "removed") return success(DONE);
      if (removed?.outcome === "not_found") return refuse(c, "not_found");
      throw new Error("removeSecondFactor gave an outcome the storage interface does not name");
    }
    case "adminBan":
      return (await c.storage.banUser(target, actor))?.outcome === "banned" ? success(DONE) : refuse(c, "not_found");
    case "adminUnban":
      return (await c.storage.unbanUser(target, actor))?.outcome === "unbanned" ? success(DONE) : refuse(c, "not_found");
    case "adminDelete": {
      const outcome = (await c.storage.deleteUserStart(target, actor))?.outcome;
      // already_deleted: another request deleted the user after the target check; the user is gone either way.
      return outcome === "started" || outcome === "already_deleted" ? success(DONE) : refuse(c, "not_found");
    }
    case "adminUsername": {
      // Only a clear: the admin never chooses a name for someone (review 18 section 12 point 9). The admin's verification
      // is kept, as for ban; a user holding no name is unchanged, with nothing written and nothing recorded.
      const cleared = await (c.storage.changeUsername as Storage["changeUsername"])({ userId: target, actorUserId: actor }, null);
      if (cleared?.outcome === "removed" || cleared?.outcome === "unchanged") return success(DONE);
      if (cleared?.outcome === "not_found") return refuse(c, "not_found");
      throw new Error("changeUsername gave an outcome the storage interface does not name");
    }
    default:
      throw new Error("handleAdmin: a write route without a write");
  }
}

// ---- organisations ----

function refuseFor(c: Context, reason: OrganizationRefusalReason): Response {
  return organizationRefusal(c.logger, reason, ADMIN_CACHE_CONTROL);
}

function organizationStorage(c: Context): { readonly storage: OrganizationStorage; readonly policy: OrganizationPolicy } {
  if (c.policy === null) throw new Error("handleAdmin: an organisation route while organisations are off");
  return { storage: c.storage as OrganizationStorage, policy: c.policy };
}

function unnamed(operation: string): Error {
  return new Error(`${operation} gave an outcome the storage interface does not name`);
}

/** GET /admin/organizations?cursor: a page of 100 organisations in creation order, profile fields and member counts. */
async function organizations(c: Context, url: URL): Promise<Response> {
  const query = readOrganizationQuery(url, ["cursor"]);
  const cursor = query?.get("cursor") ?? null;
  if (query === null || (cursor !== null && !isOrganizationCursor(cursor))) return refuse(c, "invalid_request");
  const result = await organizationStorage(c).storage.adminListOrganizations(cursor);
  switch (result?.outcome) {
    case "page":
      return success({
        organizations: result.organizations.map((entry) => ({
          id: entry.id,
          name: entry.name,
          slug: entry.slug,
          imageUrl: entry.imageUrl,
          createdAt: entry.createdAt,
          memberCount: entry.memberCount,
        })),
        nextCursor: result.nextCursor,
      });
    case "invalid_cursor":
      return refuse(c, "invalid_request");
    default:
      throw unnamed("adminListOrganizations");
  }
}

/**
 * GET /admin/organization?organizationId&cursor: the organisation with its publicMetadata (never privateMetadata), one
 * page of its members, at most 100, oldest first, and its open invitations, at most 100, oldest first, with
 * invitationsTruncated when more may exist. 404 not_found for an organisation that does not exist.
 */
async function organization(c: Context, url: URL, caller: Caller): Promise<Response> {
  const query = readOrganizationIdQuery(url, true);
  if (query === null) return refuse(c, "invalid_request");
  const { storage, policy } = organizationStorage(c);
  const actor = { kind: "admin", userId: caller.userId } as const;
  const found = await storage.getOrganization(actor, query.organizationId, policy);
  if (found?.outcome === "not_found") return refuse(c, "not_found");
  if (found?.outcome !== "found") throw unnamed("getOrganization");
  const page = await storage.listMembers(actor, found.organization.id, query.cursor, policy);
  switch (page?.outcome) {
    case "page": {
      const open = await storage.listInvitations(actor, found.organization.id, policy);
      if (open?.outcome === "not_found") return refuse(c, "not_found");
      if (open?.outcome !== "found") throw unnamed("listInvitations");
      const view = found.organization;
      return success({
        organization: {
          id: view.id,
          name: view.name,
          slug: view.slug,
          imageUrl: view.imageUrl,
          createdBy: view.createdBy,
          createdAt: view.createdAt,
          updatedAt: view.updatedAt,
          memberCount: view.memberCount,
          publicMetadata: view.publicMetadata,
        },
        members: page.members.map(memberView),
        nextCursor: page.nextCursor,
        invitations: open.invitations.map(invitationView),
        invitationsTruncated: open.truncated,
      });
    }
    case "not_found":
      return refuse(c, "not_found");
    case "invalid_cursor":
      return refuse(c, "invalid_request");
    default:
      throw unnamed("listMembers");
  }
}

/** POST /admin/organization/update with { organizationId, name?, slug?, imageUrl? }: 404 not_found, or slug_taken. */
async function organizationUpdate(c: Context, request: Request, caller: Caller): Promise<Response> {
  const { storage, policy } = organizationStorage(c);
  const body = await readOrganizationBody(request, ["organizationId"], ["name", "slug", "imageUrl"]);
  const changes = body === null ? null : readChanges(body);
  if (body === null || changes === null || !areIds(body, ["organizationId"])) return refuse(c, "invalid_request");
  const updated = await storage.updateOrganization({ kind: "admin", userId: caller.userId }, body.organizationId as string, changes, policy);
  switch (updated?.outcome) {
    case "updated":
      return success(DONE);
    case "not_found":
      return refuse(c, "not_found");
    case "slug_taken":
      return refuseFor(c, "slug_taken");
    default:
      throw unnamed("updateOrganization");
  }
}

/**
 * POST /admin/organization/delete with { organizationId }: 404 not_found for one that does not exist, and only then the
 * recent reverification (403 reverification_required), so an admin is never sent to confirm for an organisation that
 * is not there.
 */
async function organizationDelete(c: Context, request: Request, caller: Caller): Promise<Response> {
  const { storage, policy } = organizationStorage(c);
  const actor = { kind: "admin", userId: caller.userId } as const;
  const body = await readOrganizationBody(request, ["organizationId"]);
  if (body === null || !areIds(body, ["organizationId"])) return refuse(c, "invalid_request");
  const found = await storage.getOrganization(actor, body.organizationId as string, policy);
  if (found?.outcome === "not_found") return refuse(c, "not_found");
  if (found?.outcome !== "found") throw unnamed("getOrganization");
  if (!recentlyVerified(c, caller)) return refuse(c, "reverification_required");
  const deleted = await storage.deleteOrganization(actor, found.organization.id, policy);
  switch (deleted?.outcome) {
    case "deleted":
      return success(DONE);
    case "not_found":
      return refuse(c, "not_found");
    default:
      throw unnamed("deleteOrganization");
  }
}

/**
 * POST /admin/organization/members/add, /role and /remove, with { organizationId, userId, role } (remove: no role).
 * The userId is resolved by storage first, as on the user routes: 404 not_found for no such user, 400 invalid_request
 * for another spelling of a stored id, and the operation is given the stored id. Refusals: 404 not_found for the
 * organisation, already_member and unknown_role (add), unknown_role, not_member and last_manager (role), not_member and
 * last_manager (remove).
 */
async function organizationMember(c: Context, route: AdminRouteName, request: Request, caller: Caller): Promise<Response> {
  const { storage, policy } = organizationStorage(c);
  const actor = { kind: "admin", userId: caller.userId } as const;
  const withRole = route !== "adminOrganizationRemoveMember";
  const body = await readOrganizationBody(request, withRole ? ["organizationId", "userId", "role"] : ["organizationId", "userId"]);
  if (body === null || !areIds(body, ["organizationId", "userId"]) || (withRole && !isRoleText(body.role))) return refuse(c, "invalid_request");
  const organizationId = body.organizationId as string;
  const view = await resolveUser(c, body.userId as string);
  if (view instanceof Response) return view;
  const target = view.user.id;

  if (route === "adminOrganizationAddMember") {
    const added = await storage.addMember(actor, organizationId, target, body.role as string, policy);
    switch (added?.outcome) {
      case "added":
        return success(DONE);
      case "not_found":
      case "user_not_found":
        return refuse(c, "not_found");
      case "already_member":
      case "unknown_role":
        return refuseFor(c, added.outcome);
      default:
        throw unnamed("addMember");
    }
  }
  if (route === "adminOrganizationSetRole") {
    const changed = await storage.setMemberRole(actor, organizationId, target, body.role as string, policy);
    switch (changed?.outcome) {
      case "updated":
        return success(DONE);
      case "not_found":
        return refuse(c, "not_found");
      case "unknown_role":
      case "not_member":
      case "last_manager":
        return refuseFor(c, changed.outcome);
      default:
        throw unnamed("setMemberRole");
    }
  }
  const removed = await storage.removeMember(actor, organizationId, target, policy);
  switch (removed?.outcome) {
    case "removed":
      return success(DONE);
    case "not_found":
      return refuse(c, "not_found");
    case "not_member":
    case "last_manager":
      return refuseFor(c, removed.outcome);
    default:
      throw unnamed("removeMember");
  }
}

/**
 * POST /admin/organization/invitations/create with { organizationId, role, expiresInSeconds? }: createInvitation as the
 * admin, who is invitedBy and is exempt from the rule that nobody invites beyond their own role. 200 { invitation: { id,
 * role, invitedBy, createdAt, expiresAt }, url }, the link given once; onInvitationCreated runs with it after the
 * commit, as on the member's route. Refusals: 404 not_found, unknown_role.
 *
 * POST /admin/organization/invitations/revoke with { organizationId, invitationId }: revokeInvitation as the admin.
 * 200 { done: true }; 404 not_found for no such organisation or invitation of it.
 */
async function organizationInvitation(c: Context, route: AdminRouteName, request: Request, caller: Caller): Promise<Response> {
  const { storage, policy } = organizationStorage(c);
  const actor = { kind: "admin", userId: caller.userId } as const;
  if (route === "adminOrganizationRevokeInvitation") {
    const body = await readOrganizationBody(request, ["organizationId", "invitationId"]);
    if (body === null || !areIds(body, ["organizationId", "invitationId"])) return refuse(c, "invalid_request");
    const revoked = await storage.revokeInvitation(actor, body.organizationId as string, body.invitationId as string, policy);
    switch (revoked?.outcome) {
      case "revoked":
        return success(DONE);
      case "not_found":
        return refuse(c, "not_found");
      default:
        throw unnamed("revokeInvitation");
    }
  }
  const body = await readOrganizationBody(request, ["organizationId", "role"], ["expiresInSeconds", "email"]);
  const expiresInSeconds = body === null ? null : readExpiry(body);
  if (body === null || expiresInSeconds === null || !areIds(body, ["organizationId"]) || !isRoleText(body.role)) return refuse(c, "invalid_request");
  // An address is taken only while email.sender is configured; it is for delivery and never reaches storage (REQ-0162).
  const address = readInvitationAddress(body);
  if (address === null || (address !== undefined && (c.sendEmail === undefined || c.addressHash === undefined))) return refuse(c, "invalid_request");
  if (address !== undefined) {
    const emailLimited = await countEmailSend(c.storage, c.config, c.addressHash as string, address);
    if (emailLimited !== null) return refuse(c, "rate_limited", emailLimited.retryAfterSeconds);
  }
  const link = await newInvitationLink(c.config.organizations.invitationUrl as string);
  const created = await storage.createInvitation(
    actor,
    { organizationId: body.organizationId as string, role: body.role, expiresInSeconds, invitedBy: caller.userId, tokenHash: link.tokenHash },
    policy,
  );
  switch (created?.outcome) {
    case "created":
      await deliverInvitation(
        c.onInvitationCreated,
        { organization: created.organization, role: created.invitation.role, url: link.url, invitedBy: created.invitation.invitedBy },
        c.logger,
      );
      if (address !== undefined) {
        const sent = { to: address, url: link.url, organizationName: created.organization.name, inviterName: caller.name, expiresAt: created.invitation.expiresAt };
        await sendInvitationEmail(c.sendEmail, c.config, sent, c.clock, c.logger);
      }
      return success({ invitation: invitationView(created.invitation), url: link.url });
    case "not_found":
    case "user_not_found":
      return refuse(c, "not_found");
    case "unknown_role":
      return refuseFor(c, "unknown_role");
    default:
      throw unnamed("createInvitation");
  }
}

/**
 * Runs one admin route. The handler has already matched the path and method and, for a POST, passed the Origin check.
 * Answers: the reads 200 with their bodies ({users, nextCursor}, for a search too; {user, accounts, isAdmin}, with
 * passkeys while they are on and memberships while organisations are; {organizations, nextCursor}; {organization,
 * members, nextCursor, invitations, invitationsTruncated};
 * {sessions, truncated}; {events, users, nextCursor}), the writes 200 {done: true}; 404 not_found for a failed admin
 * check, a missing target user or a session that is not the target's; 400 invalid_request for malformed input or a
 * write on the caller or another admin; 403 reverification_required; 429 rate_limited; 503 unavailable for a throw.
 */
export async function handleAdmin(route: AdminRouteName, request: Request, ctx: AdminContext): Promise<Response> {
  const c = readContext(route, request, ctx);
  try {
    const claims = await verifyBearer(request, c);
    if (claims === null || !c.admins.has(claims.sub)) return notAnAdmin(c);
    const caller = await checkCaller(c, claims);
    if (caller === null) return notAnAdmin(c);
    const limited = await countHit(c, route, caller);
    if (limited !== null) return limited;

    const url = new URL(request.url);
    switch (route) {
      case "adminUsers":
        return await users(c, url);
      case "adminUser":
        return await user(c, url);
      case "adminUserSessions":
        return await userSessions(c, url);
      case "adminEvents":
        return await events(c, url);
      case "adminOrganizations":
        return await organizations(c, url);
      case "adminOrganization":
        return await organization(c, url, caller);
      case "adminOrganizationUpdate":
        return await organizationUpdate(c, request, caller);
      case "adminOrganizationDelete":
        return await organizationDelete(c, request, caller);
      case "adminOrganizationAddMember":
      case "adminOrganizationSetRole":
      case "adminOrganizationRemoveMember":
        return await organizationMember(c, route, request, caller);
      case "adminOrganizationCreateInvitation":
      case "adminOrganizationRevokeInvitation":
        return await organizationInvitation(c, route, request, caller);
      default:
        return await write(c, route, request, caller);
    }
  } catch {
    return refuse(c, "unavailable");
  }
}
