// SPDX-License-Identifier: MIT
// The organisation routes a signed-in person calls (ARC-0085, review 14 section 7 ruling 3), under {basePath}, in the
// table only while organizations.enabled is true. GET and POST only, fixed paths, every id in the JSON body or, for a
// GET, in the query:
//
//   GET  /organizations                    the caller's own organisations and whether they may create one
//   POST /organizations                    { name, slug, imageUrl? }: creates one with the caller as its first member
//   GET  /organizations/detail             ?organizationId: one organisation, with the caller's role and permissions
//   POST /organizations/update             { organizationId, name?, slug?, imageUrl? }       org:profile:manage
//   POST /organizations/delete             { organizationId }, after a recent reverification  org:profile:delete
//   GET  /organizations/members            ?organizationId&cursor: one page of members        org:memberships:read
//   POST /organizations/members/role       { organizationId, userId, role }                   org:memberships:manage
//   POST /organizations/members/remove     { organizationId, userId }; yourself is leaving    org:memberships:manage
//   POST /organizations/leave              { organizationId }                                 none
//   GET  /organizations/invitations        ?organizationId: the open invitations               org:invitations:manage
//   POST /organizations/invitations/create { organizationId, role, expiresInSeconds? }         org:invitations:manage
//   POST /organizations/invitations/revoke { organizationId, invitationId }                    org:invitations:manage
//   POST /invitations/preview              { token }: the organisation's name and the role     no session
//   POST /invitations/accept               { token }: joins with the invitation's role         signed in
//
// An invitation's token never appears in a request address (review 14 section 7 ruling 3): preview and accept take it
// in the JSON body, so it stays out of server logs and the Referer header. The link a creation answers is built by
// newInvitationLink; storage keeps only the token's hash. No log line, refusal or event carries the token or the link.
//
// The fetch handler has already matched the method and path and, for a POST, refused a missing, null or unlisted
// Origin. Each route then verifies the Bearer token and reads the session with checkSession, exactly as the other
// self-service routes do; the caller is the user id checkSession confirmed, and each storage operation is called with
// that user as the member actor. Every permission is decided by the operation, from the membership it reads in the
// same transaction, never from a token claim. The policy the operation decides by is organizationPolicy(config), the
// function the server API builds its policy with, so the two cannot disagree about roles.
//
// Who learns what (review 14 section 11 ruling 4): someone who is not a live member of an organisation gets the same
// 404 not_found as for an organisation that does not exist, on every route about it; a member whose role lacks the
// permission gets the plain refusal `forbidden`. The plain refusals the screens tell apart are 400 invalid_request with
// a `reason` beside the code: forbidden, role_above_own (a role, or a member's role, holding a permission the caller's
// own role lacks: section 11 ruling 1), last_manager, unknown_role, not_member, slug_taken and creation_not_allowed.
// No refusal carries a value from the request or from storage, and the log names the reason alone.
//
// Buckets (ARC-0011): the GETs of one organisation's data and the list count self_read per client address once the
// token verifies, as GET /me does; every signed-in POST counts self_service per session after checkSession and the
// body, as the other self-service POSTs do; creation is also counted, on success, in organization_create by the
// operation. The preview, which needs no session, counts self_read per client address before it reads storage.
//
// Deleting is the one organisation action that needs a recent reverification (section 11 ruling 10). The caller's
// permission is checked before it, so a member who may not delete is never sent to confirm first; it is not used up.
//
// Answers are built field by field: never privateMetadata, publicMetadata, createdBy or an email.

import { deliverInvitation, invitationTokenHash, isInvitationToken, newInvitationLink, readInvitationAddress, sendInvitationEmail } from "../api/invitation.js";
import { countEmailSend } from "../email/limits.js";
import { type AuthConfig, isUserIdText } from "../config/index.js";
import { organizationPolicy } from "../config/organizations.js";
import type { Storage } from "../storage/index.js";
import { DEFAULT_INVITATION_EXPIRY_SECONDS, MAX_INVITATION_EXPIRY_SECONDS } from "../storage/flows/organizations.js";
import type { InvitationEntry, MemberEntry, OrganizationPolicy, OrganizationView } from "../storage/operations.js";
import { ROLE_KEY_PATTERN, isOrganizationImageUrl, isOrganizationName, isOrganizationSlug } from "../storage/records.js";
import {
  type Caller,
  type Context,
  type SelfServiceContext,
  type SelfServiceStorage,
  SELF_SERVICE_CACHE_CONTROL,
  checkCaller,
  countSelfRead,
  countSelfService,
  guarded,
  readContext,
  readJsonObject,
  recentlyVerified,
  refuse,
  success,
  verifyBearer,
  writtenOnce,
} from "./index.js";

/** The storage operations the organisation routes call besides the ones every self-service route has. */
export const ORGANIZATION_STORAGE_OPERATIONS = Object.freeze([
  "listMyOrganizations",
  "getOrganization",
  "getMembership",
  "createOrganization",
  "updateOrganization",
  "deleteOrganization",
  "listMembers",
  "setMemberRole",
  "removeMember",
  "leaveOrganization",
  "listInvitations",
  "createInvitation",
  "revokeInvitation",
  "previewInvitation",
  "acceptInvitation",
] as const satisfies readonly (keyof Storage)[]);

export type OrganizationStorage = SelfServiceStorage & Pick<Storage, (typeof ORGANIZATION_STORAGE_OPERATIONS)[number]>;

/** The organisation routes, by the function each one runs; `organizations` is the list (GET) and create (POST). */
export const ORGANIZATION_ROUTES = Object.freeze([
  "organizations",
  "organizationDetail",
  "organizationUpdate",
  "organizationDelete",
  "organizationMembers",
  "organizationSetRole",
  "organizationRemoveMember",
  "organizationLeave",
  "organizationInvitations",
  "organizationInvitationCreate",
  "organizationInvitationRevoke",
  "invitationPreview",
  "invitationAccept",
] as const);

export type OrganizationRouteName = (typeof ORGANIZATION_ROUTES)[number];

/**
 * The plain refusals of the organisation routes and the admin's organisation routes, sent beside invalid_request as
 * `reason`. `forbidden`: the caller's role lacks the permission. `role_above_own`: the role given, or the member's
 * current role, holds a permission the caller's own role lacks. `last_manager`: no member able to manage members
 * would be left. `unknown_role`: the role is not in organizations.roles. `not_member`: the user named is not a member.
 * `already_member`: the user to add is one already. `slug_taken`: another organisation has the slug.
 * `creation_not_allowed`: organizations.creation is "admins" and the caller is not an app admin.
 */
export type OrganizationRefusalReason =
  | "forbidden"
  | "role_above_own"
  | "last_manager"
  | "unknown_role"
  | "not_member"
  | "already_member"
  | "slug_taken"
  | "creation_not_allowed";

/** The longest cursor a members query may carry, in characters. */
export const MAX_ORGANIZATION_CURSOR_LENGTH = 512;

const CURSOR = /^[A-Za-z0-9._-]+$/;
const MANAGE_MEMBERSHIPS = "org:memberships:manage";
const MANAGE_INVITATIONS = "org:invitations:manage";
const DELETE_PROFILE = "org:profile:delete";

interface OrganizationRun {
  readonly c: Context;
  readonly storage: OrganizationStorage;
  readonly policy: OrganizationPolicy;
}

function fault(route: string, member: string, what: string): TypeError {
  return new TypeError(`${route}: ${member} must be ${what}`);
}

/** The plain refusal for `reason`: 400 invalid_request with the reason, logged by the reason alone. */
export function organizationRefusal(logger: (event: string, code: "invalid_request") => void, reason: OrganizationRefusalReason, cacheControl: string): Response {
  logger(`organization.${reason}`, "invalid_request");
  return new Response(JSON.stringify({ error: "invalid_request", reason }), {
    status: 400,
    headers: { "Content-Type": "application/json", "Cache-Control": cacheControl },
  });
}

function refuseFor(run: OrganizationRun, reason: OrganizationRefusalReason): Response {
  return organizationRefusal(run.c.logger, reason, SELF_SERVICE_CACHE_CONTROL);
}

// ---- input, shared with the admin's organisation routes ----

/** The query's parameters when each is one of `allowed` and appears at most once; otherwise null. */
export function readOrganizationQuery(url: URL, allowed: readonly string[]): Map<string, string> | null {
  const values = new Map<string, string>();
  for (const [name, value] of url.searchParams) {
    if (!allowed.includes(name) || values.has(name)) return null;
    values.set(name, value);
  }
  return values;
}

/** A query of exactly organizationId, a row id, and, when `paged`, an optional cursor; null when malformed. */
export function readOrganizationIdQuery(url: URL, paged: boolean): { readonly organizationId: string; readonly cursor: string | null } | null {
  const query = readOrganizationQuery(url, paged ? ["organizationId", "cursor"] : ["organizationId"]);
  const organizationId = query?.get("organizationId");
  if (query === null || organizationId === undefined || !isUserIdText(organizationId)) return null;
  const cursor = query.get("cursor") ?? null;
  if (cursor !== null && !isCursor(cursor)) return null;
  return { organizationId, cursor };
}

/** A cursor as the list operations write one: 1 to 512 characters of A-Z, a-z, 0-9, ".", "_" and "-". */
export function isCursor(value: string): boolean {
  return value.length <= MAX_ORGANIZATION_CURSOR_LENGTH && CURSOR.test(value);
}

/**
 * A POST body: a JSON object, written once, whose members are all `required` and any of `optional`, and nothing else;
 * null otherwise. The values are judged by the caller.
 */
export async function readOrganizationBody(
  request: Request,
  required: readonly string[],
  optional: readonly string[] = [],
): Promise<Record<string, unknown> | null> {
  const body = await readJsonObject(request);
  if (body === null || !writtenOnce(body)) return null;
  const members = Object.keys(body.record);
  if (!required.every((name) => members.includes(name))) return null;
  if (!members.every((name) => required.includes(name) || optional.includes(name))) return null;
  return body.record;
}

/** True when every value named is a row id: 1 to 64 printable ASCII characters, the user id's grammar. */
export function areIds(record: Record<string, unknown>, names: readonly string[]): boolean {
  return names.every((name) => isUserIdText(record[name]));
}

/** True for a role key's grammar; whether the role is in organizations.roles is the operation's to say. */
export function isRoleText(value: unknown): value is string {
  return typeof value === "string" && ROLE_KEY_PATTERN.test(value);
}

/**
 * The profile changes of an update body: one or more of name, slug and imageUrl, each under the organisation's rules;
 * null when there is none or one is malformed.
 */
export function readChanges(record: Record<string, unknown>): { name?: string; slug?: string; imageUrl?: string | null } | null {
  const changes: { name?: string; slug?: string; imageUrl?: string | null } = {};
  if (Object.hasOwn(record, "name")) {
    if (!isOrganizationName(record.name)) return null;
    changes.name = record.name;
  }
  if (Object.hasOwn(record, "slug")) {
    if (!isOrganizationSlug(record.slug)) return null;
    changes.slug = record.slug;
  }
  if (Object.hasOwn(record, "imageUrl")) {
    if (!isOrganizationImageUrl(record.imageUrl)) return null;
    changes.imageUrl = record.imageUrl;
  }
  return Object.keys(changes).length === 0 ? null : changes;
}

/** The fields of an organisation a member sees: no metadata, no creator; the member count. */
export function organizationProfile(view: OrganizationView): {
  id: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  createdAt: number;
  memberCount: number;
} {
  return { id: view.id, name: view.name, slug: view.slug, imageUrl: view.imageUrl, createdAt: view.createdAt, memberCount: view.memberCount };
}

/** One member as a members page shows it: the five fields, built one by one. */
export function memberView(entry: MemberEntry): { userId: string; displayName: string; avatarUrl: string | null; role: string; createdAt: number } {
  return { userId: entry.userId, displayName: entry.displayName, avatarUrl: entry.avatarUrl, role: entry.role, createdAt: entry.createdAt };
}

/** One open invitation as a list or a creation shows it: never its token or its hash. */
export function invitationView(entry: InvitationEntry): { id: string; role: string; invitedBy: string; createdAt: number; expiresAt: number } {
  return { id: entry.id, role: entry.role, invitedBy: entry.invitedBy, createdAt: entry.createdAt, expiresAt: entry.expiresAt };
}

/**
 * An invitation's expiry from a body: DEFAULT_INVITATION_EXPIRY_SECONDS when absent, a whole number from 1 to
 * MAX_INVITATION_EXPIRY_SECONDS when given; null for anything else.
 */
export function readExpiry(record: Record<string, unknown>): number | null {
  if (!Object.hasOwn(record, "expiresInSeconds")) return DEFAULT_INVITATION_EXPIRY_SECONDS;
  const value = record.expiresInSeconds;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_INVITATION_EXPIRY_SECONDS ? value : null;
}

/** True when `userId` is in admins.userIds, the one source of who an app admin is. */
function isAppAdmin(config: AuthConfig, userId: string): boolean {
  return config.admins.userIds.includes(userId);
}

// ---- the routes ----

/** The caller of a POST: the Bearer token, then checkSession, each refusal the other routes' own. */
async function signedIn(run: OrganizationRun, request: Request): Promise<Caller | Response> {
  const claims = await verifyBearer(request, run.c);
  if (claims === null) return refuse(run.c, "unauthenticated");
  const caller = await checkCaller(run.c, claims);
  return caller ?? refuse(run.c, "session_ended");
}

/** The caller of a GET: the Bearer token, one self_read hit, then checkSession, as GET /me does. */
async function signedInRead(run: OrganizationRun, request: Request): Promise<Caller | Response> {
  const claims = await verifyBearer(request, run.c);
  if (claims === null) return refuse(run.c, "unauthenticated");
  const limited = await countSelfRead(run.c);
  if (limited !== null) return limited;
  const caller = await checkCaller(run.c, claims);
  return caller ?? refuse(run.c, "session_ended");
}

/**
 * The refusal for a `forbidden` from addMember, setMemberRole or removeMember, which answer it both for a role without
 * org:memberships:manage and for a role or member above the caller's own. The caller's membership, read again, tells
 * the two apart; nothing was written either way.
 */
async function forbiddenMembership(run: OrganizationRun, organizationId: string, caller: Caller, permission = MANAGE_MEMBERSHIPS): Promise<Response> {
  const membership = await run.storage.getMembership(organizationId, caller.userId, run.policy);
  if (membership === null) return refuse(run.c, "not_found");
  return refuseFor(run, membership.permissions.includes(permission) ? "role_above_own" : "forbidden");
}

function unnamed(operation: string): Error {
  return new Error(`${operation} gave an outcome the storage interface does not name`);
}

/**
 * GET {basePath}/organizations: 200 { organizations: [{ id, name, slug, imageUrl, memberCount, role }], canCreate }, the caller's
 * memberships oldest first (at most 100), and whether the caller may create one: organizations.creation "anyone", or
 * "admins" and the caller in admins.userIds (review 14 section 9 ruling 9). Refusals as GET /me.
 */
async function list(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedInRead(run, request);
  if (caller instanceof Response) return caller;
  const mine = await run.storage.listMyOrganizations(caller.userId, run.policy);
  if (mine?.outcome === "not_found") return refuse(run.c, "session_ended");
  if (mine?.outcome !== "found") throw unnamed("listMyOrganizations");
  const { config } = run.c;
  return success({
    organizations: mine.organizations.map((entry) => ({
      id: entry.organization.id,
      name: entry.organization.name,
      slug: entry.organization.slug,
      imageUrl: entry.organization.imageUrl,
      memberCount: entry.organization.memberCount,
      role: entry.role,
    })),
    canCreate: config.organizations.creation === "anyone" || isAppAdmin(config, caller.userId),
  });
}

/**
 * POST {basePath}/organizations with { name, slug, imageUrl? }: the token and checkSession (401), the body (400
 * invalid_request), one self_service hit (429), then createOrganization as the caller, who becomes its first member in
 * organizations.creatorRole. 200 { organization: { id, name, slug, imageUrl, createdAt, memberCount }, role }. Refusals:
 * creation_not_allowed, slug_taken, and 429 rate_limited for a full organization_create bucket.
 */
async function create(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readOrganizationBody(request, ["name", "slug"], ["imageUrl"]);
  if (body === null) return refuse(run.c, "invalid_request");
  const imageUrl = Object.hasOwn(body, "imageUrl") ? body.imageUrl : null;
  if (!isOrganizationName(body.name) || !isOrganizationSlug(body.slug) || !isOrganizationImageUrl(imageUrl)) return refuse(run.c, "invalid_request");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;

  const created = await run.storage.createOrganization(
    { kind: "member", userId: caller.userId },
    caller.userId,
    { name: body.name, slug: body.slug, imageUrl },
    run.policy,
  );
  switch (created?.outcome) {
    case "created":
      return success({ organization: organizationProfile(created.organization), role: run.policy.creatorRole });
    case "slug_taken":
      return refuseFor(run, "slug_taken");
    case "not_allowed":
      return refuseFor(run, "creation_not_allowed");
    case "rate_limited":
      return refuse(run.c, "rate_limited", created.retryAfterSeconds);
    case "user_not_found":
      // The caller was banned or deleted since checkSession.
      return refuse(run.c, "session_ended");
    default:
      throw unnamed("createOrganization");
  }
}

/**
 * GET {basePath}/organizations/detail?organizationId: 200 { organization: { id, name, slug, imageUrl, createdAt, memberCount },
 * role, permissions }, the caller's role and the permissions organizations.roles gives it now. Someone who is not a live
 * member, and an organisation that does not exist, are 404 not_found. Refusals otherwise as GET /me, and 400
 * invalid_request for a malformed query.
 */
async function detail(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedInRead(run, request);
  if (caller instanceof Response) return caller;
  const query = readOrganizationIdQuery(new URL(request.url), false);
  if (query === null) return refuse(run.c, "invalid_request");
  const actor = { kind: "member", userId: caller.userId } as const;
  const found = await run.storage.getOrganization(actor, query.organizationId, run.policy);
  if (found?.outcome === "not_found") return refuse(run.c, "not_found");
  if (found?.outcome !== "found") throw unnamed("getOrganization");
  const membership = await run.storage.getMembership(found.organization.id, caller.userId, run.policy);
  // Left or removed a moment ago: the same answer as for someone who never was a member.
  if (membership === null) return refuse(run.c, "not_found");
  return success({ organization: organizationProfile(found.organization), role: membership.role, permissions: [...membership.permissions] });
}

/**
 * POST {basePath}/organizations/update with { organizationId, name?, slug?, imageUrl? }, one or more of the three:
 * updateOrganization as the caller (org:profile:manage). 200 { organization: { id, name, slug, imageUrl, createdAt, memberCount } }.
 * Refusals: 404 not_found, forbidden, slug_taken.
 */
async function update(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readOrganizationBody(request, ["organizationId"], ["name", "slug", "imageUrl"]);
  const changes = body === null ? null : readChanges(body);
  if (body === null || changes === null || !areIds(body, ["organizationId"])) return refuse(run.c, "invalid_request");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const updated = await run.storage.updateOrganization({ kind: "member", userId: caller.userId }, body.organizationId as string, changes, run.policy);
  switch (updated?.outcome) {
    case "updated":
      return success({ organization: organizationProfile(updated.organization) });
    case "not_found":
      return refuse(run.c, "not_found");
    case "forbidden":
      return refuseFor(run, "forbidden");
    case "slug_taken":
      return refuseFor(run, "slug_taken");
    default:
      throw unnamed("updateOrganization");
  }
}

/**
 * POST {basePath}/organizations/delete with { organizationId }. The token and checkSession (401), the body (400), one
 * self_service hit (429); the caller's membership (404 not_found for a non-member) and its permission
 * org:profile:delete (forbidden); a recent reverification (403 reverification_required), which is not used up; then
 * deleteOrganization as the caller, which decides again. 200 { done: true }.
 */
async function remove(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readOrganizationBody(request, ["organizationId"]);
  if (body === null || !areIds(body, ["organizationId"])) return refuse(run.c, "invalid_request");
  const organizationId = body.organizationId as string;
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const membership = await run.storage.getMembership(organizationId, caller.userId, run.policy);
  if (membership === null) return refuse(run.c, "not_found");
  if (!membership.permissions.includes(DELETE_PROFILE)) return refuseFor(run, "forbidden");
  if (!recentlyVerified(run.c, caller, "organizationDelete")) return refuse(run.c, "reverification_required");
  const deleted = await run.storage.deleteOrganization({ kind: "member", userId: caller.userId }, organizationId, run.policy);
  switch (deleted?.outcome) {
    case "deleted":
      return success({ done: true });
    case "not_found":
      return refuse(run.c, "not_found");
    case "forbidden":
      return refuseFor(run, "forbidden");
    default:
      throw unnamed("deleteOrganization");
  }
}

/**
 * GET {basePath}/organizations/members?organizationId&cursor: listMembers as the caller (org:memberships:read), at most
 * 100 a page, oldest membership first. 200 { members: [{ userId, displayName, avatarUrl, role, createdAt }], nextCursor }.
 * Refusals: 404 not_found, forbidden, 400 invalid_request for a malformed query or a cursor the list did not write.
 */
async function members(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedInRead(run, request);
  if (caller instanceof Response) return caller;
  const query = readOrganizationIdQuery(new URL(request.url), true);
  if (query === null) return refuse(run.c, "invalid_request");
  const page = await run.storage.listMembers({ kind: "member", userId: caller.userId }, query.organizationId, query.cursor, run.policy);
  switch (page?.outcome) {
    case "page":
      return success({ members: page.members.map(memberView), nextCursor: page.nextCursor });
    case "not_found":
      return refuse(run.c, "not_found");
    case "forbidden":
      return refuseFor(run, "forbidden");
    case "invalid_cursor":
      return refuse(run.c, "invalid_request");
    default:
      throw unnamed("listMembers");
  }
}

/**
 * POST {basePath}/organizations/members/role with { organizationId, userId, role }: setMemberRole as the caller
 * (org:memberships:manage). 200 { done: true }, the same role again included. Refusals: 404 not_found, forbidden,
 * role_above_own, unknown_role, not_member, last_manager.
 */
async function setRole(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readOrganizationBody(request, ["organizationId", "userId", "role"]);
  if (body === null || !areIds(body, ["organizationId", "userId"]) || !isRoleText(body.role)) return refuse(run.c, "invalid_request");
  const organizationId = body.organizationId as string;
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const changed = await run.storage.setMemberRole({ kind: "member", userId: caller.userId }, organizationId, body.userId as string, body.role, run.policy);
  switch (changed?.outcome) {
    case "updated":
      return success({ done: true });
    case "not_found":
      return refuse(run.c, "not_found");
    case "forbidden":
      return forbiddenMembership(run, organizationId, caller);
    case "unknown_role":
    case "not_member":
    case "last_manager":
      return refuseFor(run, changed.outcome);
    default:
      throw unnamed("setMemberRole");
  }
}

/**
 * POST {basePath}/organizations/members/remove with { organizationId, userId }: removeMember as the caller
 * (org:memberships:manage); naming yourself is leaving, which needs no permission. 200 { done: true }. Refusals: 404
 * not_found, forbidden, role_above_own, not_member, last_manager.
 */
async function removeMember(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readOrganizationBody(request, ["organizationId", "userId"]);
  if (body === null || !areIds(body, ["organizationId", "userId"])) return refuse(run.c, "invalid_request");
  const organizationId = body.organizationId as string;
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const removed = await run.storage.removeMember({ kind: "member", userId: caller.userId }, organizationId, body.userId as string, run.policy);
  switch (removed?.outcome) {
    case "removed":
      return success({ done: true });
    case "not_found":
      return refuse(run.c, "not_found");
    case "forbidden":
      return forbiddenMembership(run, organizationId, caller);
    case "not_member":
    case "last_manager":
      return refuseFor(run, removed.outcome);
    default:
      throw unnamed("removeMember");
  }
}

/**
 * POST {basePath}/organizations/leave with { organizationId }: leaveOrganization for the caller, which needs no
 * permission. 200 { done: true }. Refusals: 404 not_found, last_manager.
 */
async function leave(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readOrganizationBody(request, ["organizationId"]);
  if (body === null || !areIds(body, ["organizationId"])) return refuse(run.c, "invalid_request");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const left = await run.storage.leaveOrganization(caller.userId, body.organizationId as string, run.policy);
  switch (left?.outcome) {
    case "left":
      return success({ done: true });
    case "not_found":
      return refuse(run.c, "not_found");
    case "last_manager":
      return refuseFor(run, "last_manager");
    default:
      throw unnamed("leaveOrganization");
  }
}

/**
 * GET {basePath}/organizations/invitations?organizationId: listInvitations as the caller (org:invitations:manage). 200
 * { invitations: [{ id, role, invitedBy, createdAt, expiresAt }], truncated }, at most 100 open invitations, oldest
 * first. Refusals: 404 not_found, forbidden, 400 invalid_request for a malformed query.
 */
async function invitations(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedInRead(run, request);
  if (caller instanceof Response) return caller;
  const query = readOrganizationIdQuery(new URL(request.url), false);
  if (query === null) return refuse(run.c, "invalid_request");
  const found = await run.storage.listInvitations({ kind: "member", userId: caller.userId }, query.organizationId, run.policy);
  switch (found?.outcome) {
    case "found":
      return success({ invitations: found.invitations.map(invitationView), truncated: found.truncated });
    case "not_found":
      return refuse(run.c, "not_found");
    case "forbidden":
      return refuseFor(run, "forbidden");
    default:
      throw unnamed("listInvitations");
  }
}

/**
 * POST {basePath}/organizations/invitations/create with { organizationId, role, expiresInSeconds? }: createInvitation as
 * the caller (org:invitations:manage, and a role holding no permission the caller's own role lacks), expiring after
 * expiresInSeconds (604,800 when left out; 1 to 2,592,000). 200 { invitation: { id, role, invitedBy, createdAt,
 * expiresAt }, url }: the link, given here once and never again; onInvitationCreated runs with it once the operation has
 * committed, and a hook that throws changes neither the invitation nor this answer. Refusals: 404 not_found, forbidden, role_above_own,
 * unknown_role.
 */
async function createInvitation(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readOrganizationBody(request, ["organizationId", "role"], ["expiresInSeconds", "email"]);
  const expiresInSeconds = body === null ? null : readExpiry(body);
  if (body === null || expiresInSeconds === null || !areIds(body, ["organizationId"]) || !isRoleText(body.role)) return refuse(run.c, "invalid_request");
  // An address is taken only while email.sender is configured; it is for delivery and never reaches storage (REQ-0162).
  const address = readInvitationAddress(body);
  if (address === null || (address !== undefined && run.c.sendEmail === undefined)) return refuse(run.c, "invalid_request");
  const organizationId = body.organizationId as string;
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  if (address !== undefined) {
    const emailLimited = await countEmailSend(run.c.storage, run.c.config, run.c.addressHash, address);
    if (emailLimited !== null) return refuse(run.c, "rate_limited", emailLimited.retryAfterSeconds);
  }
  const link = await newInvitationLink(run.c.config.organizations.invitationUrl as string);
  const created = await run.storage.createInvitation(
    { kind: "member", userId: caller.userId },
    { organizationId, role: body.role, expiresInSeconds, invitedBy: caller.userId, tokenHash: link.tokenHash },
    run.policy,
  );
  switch (created?.outcome) {
    case "created":
      await deliverInvitation(
        run.c.onInvitationCreated,
        { organization: created.organization, role: created.invitation.role, url: link.url, invitedBy: created.invitation.invitedBy },
        run.c.logger,
      );
      if (address !== undefined) {
        const sent = { to: address, url: link.url, organizationName: created.organization.name, inviterName: caller.name, expiresAt: created.invitation.expiresAt };
        await sendInvitationEmail(run.c.sendEmail, run.c.config, sent, run.c.clock, run.c.logger);
      }
      return success({ invitation: invitationView(created.invitation), url: link.url });
    case "not_found":
      return refuse(run.c, "not_found");
    case "forbidden":
      return forbiddenMembership(run, organizationId, caller, MANAGE_INVITATIONS);
    case "unknown_role":
      return refuseFor(run, "unknown_role");
    case "user_not_found":
      // The caller was banned or deleted since checkSession.
      return refuse(run.c, "session_ended");
    default:
      throw unnamed("createInvitation");
  }
}

/**
 * POST {basePath}/organizations/invitations/revoke with { organizationId, invitationId }: revokeInvitation as the caller
 * (org:invitations:manage). 200 { done: true }. Refusals: 404 not_found (no such organisation or invitation of it),
 * forbidden.
 */
async function revokeInvitation(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const body = await readOrganizationBody(request, ["organizationId", "invitationId"]);
  if (body === null || !areIds(body, ["organizationId", "invitationId"])) return refuse(run.c, "invalid_request");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  const revoked = await run.storage.revokeInvitation({ kind: "member", userId: caller.userId }, body.organizationId as string, body.invitationId as string, run.policy);
  switch (revoked?.outcome) {
    case "revoked":
      return success({ done: true });
    case "not_found":
      return refuse(run.c, "not_found");
    case "forbidden":
      return refuseFor(run, "forbidden");
    default:
      throw unnamed("revokeInvitation");
  }
}

/** A body of exactly { token } with a string; null otherwise. The token's shape is judged by the caller. */
async function readTokenBody(request: Request): Promise<string | null> {
  const body = await readOrganizationBody(request, ["token"]);
  return body === null || typeof body.token !== "string" ? null : body.token;
}

/**
 * POST {basePath}/invitations/preview with { token }, no session needed: one self_read hit for the client address (429),
 * then previewInvitation by the token's hash. 200 { organizationName, role }, nothing more. A missing, expired, revoked
 * or used link, one whose creator may no longer grant its role (review 14 section 16.1), and text that is not a token,
 * are the one 404 not_found. 400 invalid_request for a malformed body.
 */
async function previewInvitation(run: OrganizationRun, request: Request): Promise<Response> {
  const token = await readTokenBody(request);
  if (token === null) return refuse(run.c, "invalid_request");
  const limited = await countSelfRead(run.c);
  if (limited !== null) return limited;
  if (!isInvitationToken(token)) return refuse(run.c, "not_found");
  const found = await run.storage.previewInvitation(await invitationTokenHash(token), run.policy);
  switch (found?.outcome) {
    case "found":
      return success({ organizationName: found.organizationName, role: found.role });
    case "not_found":
      return refuse(run.c, "not_found");
    default:
      throw unnamed("previewInvitation");
  }
}

/**
 * POST {basePath}/invitations/accept with { token }: the token and checkSession (401), the body (400), one self_service
 * hit (429), then acceptInvitation for the caller, which adds the membership with the invitation's role and deletes the
 * invitation, so the link works once. 200 { organization: { id, name, slug, imageUrl, createdAt, memberCount }, role }.
 * Refusals: 404 not_found for a missing, expired, revoked or used link and for one whose creator may no longer grant its
 * role (review 14 section 16.1), already_member, unknown_role.
 */
async function acceptInvitation(run: OrganizationRun, request: Request): Promise<Response> {
  const caller = await signedIn(run, request);
  if (caller instanceof Response) return caller;
  const token = await readTokenBody(request);
  if (token === null) return refuse(run.c, "invalid_request");
  const limited = await countSelfService(run.c, caller);
  if (limited !== null) return limited;
  if (!isInvitationToken(token)) return refuse(run.c, "not_found");
  const accepted = await run.storage.acceptInvitation(caller.userId, await invitationTokenHash(token), run.policy);
  switch (accepted?.outcome) {
    case "accepted":
      return success({ organization: organizationProfile(accepted.organization), role: accepted.role });
    case "not_found":
      return refuse(run.c, "not_found");
    case "already_member":
    case "unknown_role":
      return refuseFor(run, accepted.outcome);
    case "user_not_found":
      // The caller was banned or deleted since checkSession.
      return refuse(run.c, "session_ended");
    default:
      throw unnamed("acceptInvitation");
  }
}

/**
 * Runs one organisation route. The context is checked first (a fault in the calling code is a TypeError, and
 * organisations must be on); a throw past it is 503 unavailable, as for every self-service route.
 */
export async function handleOrganizations(route: OrganizationRouteName, request: Request, ctx: SelfServiceContext): Promise<Response> {
  if (!ORGANIZATION_ROUTES.includes(route)) throw fault("handleOrganizations", "route", "one of the organisation route names");
  const c = readContext(request, ctx, route, ORGANIZATION_STORAGE_OPERATIONS);
  if (!c.config.organizations.enabled) throw fault(route, "ctx.config", "a config with organizations.enabled set to true");
  const run: OrganizationRun = { c, storage: c.storage as OrganizationStorage, policy: organizationPolicy(c.config) };
  return guarded(c, async () => {
    switch (route) {
      case "organizations":
        return request.method === "POST" ? create(run, request) : list(run, request);
      case "organizationDetail":
        return detail(run, request);
      case "organizationUpdate":
        return update(run, request);
      case "organizationDelete":
        return remove(run, request);
      case "organizationMembers":
        return members(run, request);
      case "organizationSetRole":
        return setRole(run, request);
      case "organizationRemoveMember":
        return removeMember(run, request);
      case "organizationLeave":
        return leave(run, request);
      case "organizationInvitations":
        return invitations(run, request);
      case "organizationInvitationCreate":
        return createInvitation(run, request);
      case "organizationInvitationRevoke":
        return revokeInvitation(run, request);
      case "invitationPreview":
        return previewInvitation(run, request);
      case "invitationAccept":
        return acceptInvitation(run, request);
    }
  });
}
