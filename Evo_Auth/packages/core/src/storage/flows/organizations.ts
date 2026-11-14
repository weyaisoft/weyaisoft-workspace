// SPDX-License-Identifier: MIT
// The flow family 'organizations' (ARC-0081, ARC-0082, ARC-0086, ARC-0087): organisations, their memberships and the
// rules that guard them, on the unchanged Transaction interface.
//
// - Who may act. Every operation a member calls takes the acting user (OrganizationActor) and reads, from storage, that
//   the user is live (not missing, banned or deleted) and a member of the organisation whose role holds the permission
//   the action needs. A role key that is not in the policy holds no permission (roleHolds). Someone who is not a live
//   member is answered `not_found`, so they learn nothing of the organisation; a member without the permission is
//   answered `forbidden`. An app admin and the server API act on any organisation and check no role; an admin is
//   written on the event as actorUserId, and must be one of policy.adminUserIds.
// - Nobody grants beyond their own role (review 14 section 11 ruling 1). A member may give a role to anyone, themselves
//   included, and may change or remove another member, only when the role involved (the role given, and the target's
//   current role) holds no permission the member's own role lacks (withinRole); otherwise `forbidden`. An app admin
//   and the server API are exempt; a member leaving is not affected.
// - The last-manager rule. Every organisation keeps at least one member, whose user is not deleted, with a role
//   holding org:memberships:manage. A role change, a removal or a leaving that would leave none is refused with
//   `last_manager`, whoever asks. Managers are counted by reading the organisation's memberships and mapping each role
//   through the policy, so a change to organizations.roles takes effect at once; no manager count is stored. A user's
//   deletion is not stopped by it (cleanupBatch, revoke.ts).
// - The member count (review 14 section 12 ruling 3). The organisation row's memberCount is the number of its
//   memberships rows. Every membership is written by insertMembership and deleted by deleteMembership, which change the
//   count in the same operation, so no path changes one without the other. The field is required on every adapter
//   (review 14 section 13 ruling 4): no count is worked out when a row is read.
// - Creation writes the organisation and the creator's membership in creatorRole in one operation. A member's
//   creation follows organizations.creation and counts the organization_create bucket per user, once a creation
//   succeeds; the server API's and an admin's do neither.
// - Invitations (ARC-0084). A member who holds org:invitations:manage creates one for a role within their own; the row
//   holds the SHA-256 of a 32-byte token, never the token; neither the token nor the link is an argument here, and
//   onInvitationCreated runs after the operation commits, outside storage (review 14 section 13 ruling 1). Whoever signed in
//   accepts it once: the membership is added and the row deleted in the same operation. A sweep removes expired rows.
//   The row records its issuer, and accept and preview re-check it each time, so a link stops working when the member
//   or admin who made it may no longer grant its role (review 14 section 16.1); such a link is `not_found`, as a
//   revoked one is.
// - Deletion removes the row at once, so every read here treats the organisation as gone, then removes its
//   memberships and invitations in batches of at most ORGANIZATION_CLEANUP_BATCH_SIZE through organizationCleanupBatch,
//   the scheduled-job pattern of the user deletion (ARC-0036). A membership whose organisation row is missing is
//   never read as a membership.
// - The active organisation is per session (ARC-0083). setActiveOrganization sets it for a live member; every
//   operation that issues a token reads it again with sessionOrganization, so a removal or a role change reaches the
//   next token, and a membership that is gone clears it.
//
// Each event carries the organisation's id and the user it is about. No hook runs. The webhook slot (ARC-0089) is called
// in the operation that makes the change: organization.created, .updated (name, slug, image or public metadata; a change
// of memberCount alone is not one) and .deleted, and organizationMembership.created, .updated (a role change) and
// .deleted, from the helpers that write and delete those rows. Deleting an organisation gives only organization.deleted;
// deleting a user, through cleanupBatch, gives one organizationMembership.deleted per membership. An invitation has no
// event. Every time is tx.now(). A wrong argument is a fault in the calling code, never request input, so it throws a TypeError naming the
// argument, before anything is read; no message quotes a value. Nothing logs.

import type {
  AcceptInvitationOutcome,
  AddMemberOutcome,
  AdminListOrganizationsOutcome,
  AdminOrganizationEntry,
  CleanupBatchOutcome,
  CreateInvitationInput,
  CreateInvitationOutcome,
  CreateOrganizationOutcome,
  DeleteOrganizationOutcome,
  GetOrganizationOutcome,
  InvitationEntry,
  LeaveOrganizationOutcome,
  ListInvitationsOutcome,
  ListMembersOutcome,
  ListMyOrganizationsOutcome,
  MemberEntry,
  MembershipView,
  MyOrganizationEntry,
  OrganizationActor,
  OrganizationChanges,
  OrganizationInput,
  OrganizationPage,
  OrganizationPolicy,
  OrganizationView,
  PreviewInvitationOutcome,
  RemoveMemberOutcome,
  RevokeInvitationOutcome,
  SetActiveOrganizationOutcome,
  SetMemberRoleOutcome,
  SetMetadataOutcome,
  SweepOutcome,
  UpdateOrganizationOutcome,
} from "../operations.js";
import {
  ROLE_KEY_PATTERN,
  isOrganizationImageUrl,
  isOrganizationName,
  isOrganizationSlug,
  type AuthEventType,
  type InvitationDoc,
  type InvitationIssuer,
  type Metadata,
  type MembershipDoc,
  type MembershipFields,
  type OrganizationDoc,
  type UserDoc,
} from "../records.js";
import type { IndexRange, Patch, Transaction } from "../transaction.js";
import { fromBase64url, metadataCopy, toBase64url } from "./admin.js";
import { recordEvent } from "./audit.js";
import { activeOrganizationOf } from "./active-organization.js";
import { sessionIsLive } from "./match.js";
import { hitRateLimit } from "./ratelimit.js";
import { membershipDeletedSlot, membershipSlot, organizationDeletedSlot, organizationSlot } from "./webhook-slot.js";

/** The most rows one organizationCleanupBatch run deletes (ARC-0087, ARC-0036). */
export const ORGANIZATION_CLEANUP_BATCH_SIZE = 1000;
/** The most organisations one page of listOrganizations or adminListOrganizations holds. */
export const ORGANIZATIONS_PAGE_LIMIT = 100;
/** The most members one page of listMembers holds. */
export const MEMBERS_PAGE_LIMIT = 100;
/** The most of a user's organisations listMyOrganizations answers. */
export const MY_ORGANIZATIONS_LIMIT = 100;
/** How many memberships the last-manager count reads at a time. */
const MANAGER_SCAN_PAGE = 100;

/** The rate-limit bucket that counts a member's creations (ARC-0082). */
export const ORGANIZATION_CREATE_BUCKET = "organization_create";

const MANAGE_MEMBERSHIPS = "org:memberships:manage";
const READ_MEMBERSHIPS = "org:memberships:read";
const MANAGE_PROFILE = "org:profile:manage";
const DELETE_PROFILE = "org:profile:delete";

const ORGANIZATIONS_CURSOR_PREFIX = "organizations.";
const MEMBERS_CURSOR_PREFIX = "members.";
const CREATION_TIME = /^(0|[1-9][0-9]{0,15})$/;

const NOT_FOUND = Object.freeze({ outcome: "not_found" } as const);
const FORBIDDEN = Object.freeze({ outcome: "forbidden" } as const);

function fault(caller: string, name: string, rule: string): TypeError {
  return new TypeError(`${caller}: ${name} must be ${rule}`);
}

function requireNonEmptyString(value: unknown, caller: string, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw fault(caller, name, "a non-empty string");
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** An own data property of a plain object, read once; undefined when absent. A getter is a fault. */
function member(source: Record<string, unknown>, key: string, caller: string, name: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  if (descriptor === undefined) return undefined;
  if (!("value" in descriptor)) throw fault(caller, name, "a plain data property");
  return descriptor.value;
}

/** The policy as the flows read it: each role's permissions in a map, so no inherited name is ever a role. */
interface Policy {
  readonly roles: ReadonlyMap<string, readonly string[]>;
  readonly creatorRole: string;
  readonly creation: "anyone" | "admins";
  readonly adminUserIds: ReadonlySet<string>;
  readonly createLimit: { readonly limit: number; readonly windowSeconds: number };
}

function requirePositiveInteger(value: unknown, caller: string, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw fault(caller, name, "a positive whole number");
  return value;
}

function readStringList(value: unknown, caller: string, name: string): string[] {
  if (!Array.isArray(value)) throw fault(caller, name, "a list of strings");
  const length = value.length;
  const copy: string[] = [];
  for (let i = 0; i < length; i += 1) {
    const item: unknown = value[i];
    if (typeof item !== "string" || item.length === 0) throw fault(caller, name, "a list of strings");
    copy.push(item);
  }
  return copy;
}

/** The policy argument, each member read once into a copy, so what is checked is what is used. */
function readPolicy(policy: unknown, caller: string): Policy {
  if (!isPlainObject(policy)) throw fault(caller, "policy", "an organisation policy object");
  const rolesValue = member(policy, "roles", caller, "policy.roles");
  if (!isPlainObject(rolesValue)) throw fault(caller, "policy.roles", "an object mapping role keys to permission lists");
  const roles = new Map<string, readonly string[]>();
  for (const key of Object.keys(rolesValue)) {
    if (!ROLE_KEY_PATTERN.test(key)) throw fault(caller, "policy.roles", "keyed by role keys");
    roles.set(key, Object.freeze(readStringList(member(rolesValue, key, caller, "policy.roles"), caller, "policy.roles")));
  }
  const creatorRole = member(policy, "creatorRole", caller, "policy.creatorRole");
  if (typeof creatorRole !== "string" || !roles.has(creatorRole)) throw fault(caller, "policy.creatorRole", "a key of policy.roles");
  const creation = member(policy, "creation", caller, "policy.creation");
  if (creation !== "anyone" && creation !== "admins") throw fault(caller, "policy.creation", '"anyone" or "admins"');
  const adminUserIds = new Set(readStringList(member(policy, "adminUserIds", caller, "policy.adminUserIds"), caller, "policy.adminUserIds"));
  const limitValue = member(policy, "createLimit", caller, "policy.createLimit");
  if (!isPlainObject(limitValue)) throw fault(caller, "policy.createLimit", "{ limit, windowSeconds }");
  const createLimit = {
    limit: requirePositiveInteger(member(limitValue, "limit", caller, "policy.createLimit.limit"), caller, "policy.createLimit.limit"),
    windowSeconds: requirePositiveInteger(
      member(limitValue, "windowSeconds", caller, "policy.createLimit.windowSeconds"),
      caller,
      "policy.createLimit.windowSeconds",
    ),
  };
  return { roles, creatorRole, creation, adminUserIds, createLimit };
}

type Actor = { readonly kind: "member" | "admin"; readonly userId: string } | { readonly kind: "app" };

/** The actor argument, read once: exactly { kind: "member" | "admin", userId } or { kind: "app" }. */
function readActor(actor: unknown, caller: string): Actor {
  const rule = '{ kind: "member", userId }, { kind: "admin", userId } or { kind: "app" }';
  if (!isPlainObject(actor)) throw fault(caller, "actor", rule);
  const keys = Object.keys(actor).sort().join(",");
  const kind = member(actor, "kind", caller, "actor.kind");
  if (kind === "app" && keys === "kind") return { kind };
  if ((kind === "member" || kind === "admin") && keys === "kind,userId") {
    return { kind, userId: requireNonEmptyString(member(actor, "userId", caller, "actor.userId"), caller, "actor.userId") };
  }
  throw fault(caller, "actor", rule);
}

/**
 * The policy of a call with an actor. An admin's call must name a user in policy.adminUserIds: the admin route checks
 * admins.userIds first, and this check keeps any other caller from passing a user off as an admin.
 */
function policyFor(by: Actor, policy: unknown, caller: string): Policy {
  const p = readPolicy(policy, caller);
  if (by.kind === "admin" && !p.adminUserIds.has(by.userId)) throw fault(caller, "actor.userId", "a user in policy.adminUserIds for an admin's call");
  return p;
}

function requireRole(value: unknown, caller: string): string {
  if (typeof value !== "string" || !ROLE_KEY_PATTERN.test(value)) throw fault(caller, "role", "a role key");
  return value;
}

/** createOrganization's profile, each member read once and checked. */
function readInput(input: unknown, caller: string): OrganizationInput {
  if (!isPlainObject(input)) throw fault(caller, "input", "{ name, slug, imageUrl }");
  for (const key of Object.keys(input)) if (key !== "name" && key !== "slug" && key !== "imageUrl") throw fault(caller, "input", "{ name, slug, imageUrl }");
  const name = member(input, "name", caller, "input.name");
  const slug = member(input, "slug", caller, "input.slug");
  const imageUrl = member(input, "imageUrl", caller, "input.imageUrl");
  if (!isOrganizationName(name)) throw fault(caller, "input.name", "1 to 64 characters with no control character");
  if (!isOrganizationSlug(slug)) throw fault(caller, "input.slug", "1 to 40 characters, each a-z, 0-9 or -");
  if (!isOrganizationImageUrl(imageUrl)) throw fault(caller, "input.imageUrl", "null or an https URL of at most 2048 visible ASCII characters");
  return { name, slug, imageUrl };
}

/** updateOrganization's changes: one or more of name, slug and imageUrl, each under createOrganization's rules. */
function readChanges(changes: unknown, caller: string): OrganizationChanges {
  const rule = "an object holding one or more of name, slug and imageUrl";
  if (!isPlainObject(changes)) throw fault(caller, "changes", rule);
  const keys = Object.keys(changes);
  if (keys.length === 0 || keys.some((key) => key !== "name" && key !== "slug" && key !== "imageUrl")) throw fault(caller, "changes", rule);
  const read: { name?: string; slug?: string; imageUrl?: string | null } = {};
  if (keys.includes("name")) {
    const name = member(changes, "name", caller, "changes.name");
    if (!isOrganizationName(name)) throw fault(caller, "changes.name", "1 to 64 characters with no control character");
    read.name = name;
  }
  if (keys.includes("slug")) {
    const slug = member(changes, "slug", caller, "changes.slug");
    if (!isOrganizationSlug(slug)) throw fault(caller, "changes.slug", "1 to 40 characters, each a-z, 0-9 or -");
    read.slug = slug;
  }
  if (keys.includes("imageUrl")) {
    const imageUrl = member(changes, "imageUrl", caller, "changes.imageUrl");
    if (!isOrganizationImageUrl(imageUrl)) throw fault(caller, "changes.imageUrl", "null or an https URL of at most 2048 visible ASCII characters");
    read.imageUrl = imageUrl;
  }
  return read;
}

/** True when the role is a key of the policy and holds the permission; a role not in the policy holds none. */
function roleHolds(policy: Pick<Policy, "roles">, role: string, permission: string): boolean {
  return policy.roles.get(role)?.includes(permission) === true;
}

/**
 * True when `role` holds no permission `actorRole` lacks, so a member in `actorRole` may give it, or change or remove
 * a member holding it. A role not in the policy holds none, so it is always within.
 */
function withinRole(policy: Pick<Policy, "roles">, actorRole: string, role: string): boolean {
  const held = policy.roles.get(actorRole) ?? [];
  return (policy.roles.get(role) ?? []).every((permission) => held.includes(permission));
}

/** True when the caller may give `role` or act on a member holding it; an app admin and the server API always may. */
function mayHandle(allowed: Allowed, policy: Policy, role: string): boolean {
  return allowed.actorRole === null || withinRole(policy, allowed.actorRole, role);
}

function permissionsOf(policy: Policy, role: string): readonly string[] {
  return [...(policy.roles.get(role) ?? [])];
}

/** The user row when it exists and is neither banned nor deleted, else null. */
async function liveUser(tx: Transaction, userId: string): Promise<UserDoc | null> {
  const user = await tx.get("users", userId);
  return user === null || user.bannedAt !== undefined || user.deletedAt !== undefined ? null : user;
}

async function membershipOf(tx: Transaction, organizationId: string, userId: string): Promise<MembershipDoc | null> {
  const [row] = await tx.query("memberships", "by_organizationId_userId", { eq: [organizationId, userId], limit: 1 });
  return row ?? null;
}

/** A call that passed authorize: the acting member's role, or null for an app admin and the server API. */
interface Allowed {
  readonly actorRole: string | null;
}

/**
 * The permission check of a member's call: a live user with a membership of the organisation whose role holds
 * `permission` (none asked: any live member). `not_found` for someone who is not a live member, `forbidden` for a
 * member without the permission. An admin's and the server API's calls pass.
 */
async function authorize(
  tx: Transaction,
  actor: Actor,
  organization: OrganizationDoc,
  permission: string | null,
  policy: Policy,
): Promise<Allowed | "not_found" | "forbidden"> {
  if (actor.kind !== "member") return { actorRole: null };
  const user = await liveUser(tx, actor.userId);
  if (user === null) return "not_found";
  const membership = await membershipOf(tx, organization._id, user._id);
  if (membership === null) return "not_found";
  if (permission === null || roleHolds(policy, membership.role, permission)) return { actorRole: membership.role };
  return "forbidden";
}

/**
 * The last-manager rule's count: true when the organisation has a member other than `userId`, whose user row exists and
 * is not deleted, with a role that holds org:memberships:manage. Reads the memberships a page at a time and stops at
 * the first such member.
 */
async function keepsAnotherManager(tx: Transaction, organizationId: string, userId: string, policy: Policy): Promise<boolean> {
  let after: string | undefined;
  for (;;) {
    const range: IndexRange = after === undefined ? { eq: [organizationId], limit: MANAGER_SCAN_PAGE } : { eq: [organizationId], limit: MANAGER_SCAN_PAGE, after };
    const rows = await tx.query("memberships", "by_organizationId", range);
    for (const row of rows) {
      if (row.userId === userId || !roleHolds(policy, row.role, MANAGE_MEMBERSHIPS)) continue;
      const user = await tx.get("users", row.userId);
      if (user !== null && user.deletedAt === undefined) return true;
    }
    if (rows.length < MANAGER_SCAN_PAGE) return false;
    after = (rows[rows.length - 1] as MembershipDoc)._id;
  }
}

/** True when removing or demoting this membership would break the last-manager rule. */
async function wouldLeaveNoManager(tx: Transaction, membership: MembershipDoc, policy: Policy): Promise<boolean> {
  if (!roleHolds(policy, membership.role, MANAGE_MEMBERSHIPS)) return false;
  return !(await keepsAnotherManager(tx, membership.organizationId, membership.userId, policy));
}

/** Writes one organisation event with the organisation, the user it is about, and an admin as actor. */
async function organizationEvent(tx: Transaction, type: AuthEventType, organizationId: string, userId: string | undefined, actor: Actor): Promise<void> {
  await recordEvent(tx, { type, organizationId, ...(userId === undefined ? {} : { userId }) }, actor.kind === "admin" ? actor.userId : undefined);
}

/**
 * Writes the count after a membership of the organisation was inserted (+1) or deleted (-1) in this operation. An
 * organisation that is gone has no count to keep.
 */
async function changeCount(tx: Transaction, organizationId: string, delta: 1 | -1): Promise<boolean> {
  const row = await tx.get("organizations", organizationId);
  if (row === null) return false;
  await tx.patch("organizations", row._id, { memberCount: row.memberCount + delta });
  return true;
}

/** Inserts a membership and adds it to its organisation's count, in the same operation. No event is sent. */
async function writeMembership(tx: Transaction, fields: MembershipFields): Promise<string> {
  const id = await tx.insert("memberships", fields);
  await changeCount(tx, fields.organizationId, 1);
  return id;
}

/**
 * Inserts a membership, adds it to its organisation's count and sends `organizationMembership.created`, in the same
 * operation (ARC-0089).
 */
export async function insertMembership(tx: Transaction, fields: MembershipFields): Promise<string> {
  const id = await writeMembership(tx, fields);
  await membershipSlot(tx, "insertMembership", "organizationMembership.created", id);
  return id;
}

/**
 * Deletes a membership and takes it from its organisation's count, when the organisation still exists. No event is
 * sent: an organisation's deletion sends only `organization.deleted`.
 */
async function deleteMembershipRow(tx: Transaction, membership: MembershipDoc): Promise<boolean> {
  await tx.delete("memberships", membership._id);
  return changeCount(tx, membership.organizationId, -1);
}

/**
 * Deletes a membership, takes it from its organisation's count and sends `organizationMembership.deleted` with the row
 * as it was (ARC-0089). A membership whose organisation row is already gone sends nothing: the receiver dropped it
 * with `organization.deleted`.
 */
export async function deleteMembership(tx: Transaction, membership: MembershipDoc): Promise<void> {
  if (await deleteMembershipRow(tx, membership)) await membershipDeletedSlot(tx, membership);
}

function view(row: OrganizationDoc, withPrivate: boolean): OrganizationView {
  return {
    id: row._id,
    name: row.name,
    slug: row.slug,
    imageUrl: row.imageUrl,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    memberCount: row.memberCount,
    publicMetadata: row.publicMetadata,
    ...(withPrivate ? { privateMetadata: row.privateMetadata } : {}),
  };
}

function bucketKey(userId: string): string {
  return `${ORGANIZATION_CREATE_BUCKET}:${userId}`;
}

/**
 * Creates an organisation (ARC-0082, REQ-0138), as one operation:
 * 1. Argument checks. A member's call must name the member as `createdBy`.
 * 2. `createdBy` missing, banned or deleted: `user_not_found`.
 * 3. A member's call: with policy.creation "admins", a member not in policy.adminUserIds is `not_allowed`; a full
 *    organization_create bucket for the member is `rate_limited`, read without counting.
 * 4. A slug another organisation holds is `slug_taken`, read before the insert, so the unique index never refuses it.
 * 5. The organisation row, then the creator's membership in policy.creatorRole; a member's call counts one hit on the
 *    bucket; organization_created is recorded with the creator.
 */
export async function createOrganization(
  tx: Transaction,
  actor: OrganizationActor,
  createdBy: string,
  input: OrganizationInput,
  policy: OrganizationPolicy,
): Promise<CreateOrganizationOutcome> {
  const caller = "createOrganization";
  const by = readActor(actor, caller);
  const creatorId = requireNonEmptyString(createdBy, caller, "createdBy");
  const given = readInput(input, caller);
  const p = policyFor(by, policy, caller);
  if (by.kind === "member" && by.userId !== creatorId) throw fault(caller, "createdBy", "the acting member's own id");

  const user = await liveUser(tx, creatorId);
  if (user === null) return { outcome: "user_not_found" };
  if (by.kind === "member") {
    if (p.creation === "admins" && !p.adminUserIds.has(user._id)) return { outcome: "not_allowed" };
    const peek = await hitRateLimit(tx, bucketKey(user._id), p.createLimit.limit, p.createLimit.windowSeconds, true);
    if (peek.outcome === "rate_limited") return peek;
  }
  const [taken] = await tx.query("organizations", "by_slug", { eq: [given.slug], limit: 1 });
  if (taken !== undefined) return { outcome: "slug_taken" };

  const now = tx.now();
  const id = await tx.insert("organizations", {
    name: given.name,
    slug: given.slug,
    imageUrl: given.imageUrl,
    createdBy: user._id,
    createdAt: now,
    updatedAt: now,
    publicMetadata: {},
    privateMetadata: {},
    memberCount: 0,
  });
  const membershipId = await writeMembership(tx, { organizationId: id, userId: user._id, role: p.creatorRole, createdAt: now, updatedAt: now });
  if (by.kind === "member") await hitRateLimit(tx, bucketKey(user._id), p.createLimit.limit, p.createLimit.windowSeconds);
  await organizationEvent(tx, "organization_created", id, user._id, by);
  // The organisation's event goes first, with its count including the creator, so a receiver has the organisation
  // before it is given the membership.
  await organizationSlot(tx, caller, "organization.created", id);
  await membershipSlot(tx, caller, "organizationMembership.created", membershipId);
  const row = await tx.get("organizations", id);
  if (row === null) throw new Error("createOrganization: the organisation row cannot be read back");
  return { outcome: "created", organization: view(row, by.kind === "app") };
}

/** One organisation; a member's call needs only a live membership. privateMetadata only for the server API. */
export async function getOrganization(
  tx: Transaction,
  actor: OrganizationActor,
  organizationId: string,
  policy: OrganizationPolicy,
): Promise<GetOrganizationOutcome> {
  const caller = "getOrganization";
  const by = readActor(actor, caller);
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  const p = policyFor(by, policy, caller);
  const row = await tx.get("organizations", id);
  if (row === null || typeof (await authorize(tx, by, row, null, p)) === "string") return NOT_FOUND;
  return { outcome: "found", organization: view(row, by.kind === "app") };
}

function organizationsCursor(row: OrganizationDoc): string {
  return `${ORGANIZATIONS_CURSOR_PREFIX}${row._creationTime}.${toBase64url(row._id)}`;
}

/**
 * One page of organisations in creation order, or null for a cursor this code did not write. A cursor whose
 * organisation has since been deleted carries its creation time, so the page starts after that time.
 */
async function organizationRows(tx: Transaction, cursor: string | null, limit: number): Promise<{ rows: OrganizationDoc[]; nextCursor: string | null } | null> {
  let range: IndexRange = { limit: limit + 1 };
  if (cursor !== null) {
    if (!cursor.startsWith(ORGANIZATIONS_CURSOR_PREFIX)) return null;
    const body = cursor.slice(ORGANIZATIONS_CURSOR_PREFIX.length);
    const dot = body.indexOf(".");
    const time = dot === -1 ? "" : body.slice(0, dot);
    const id = dot === -1 ? null : fromBase64url(body.slice(dot + 1));
    if (!CREATION_TIME.test(time) || id === null) return null;
    const at = Number(time);
    const row = await tx.get("organizations", id);
    if (row !== null && row._creationTime === at && row._id === id) range = { limit: limit + 1, after: row._id };
    else if (row !== null) return null;
    else range = { gt: at, limit: limit + 1 };
  }
  const found = await tx.query("organizations", "by_creationTime", range);
  const rows = found.slice(0, limit);
  const last = rows[rows.length - 1];
  return { rows, nextCursor: found.length > limit && last !== undefined ? organizationsCursor(last) : null };
}

/**
 * The server API's page of every organisation in creation order, privateMetadata included. `limit` is 1 to
 * ORGANIZATIONS_PAGE_LIMIT; a cursor this code did not write is a TypeError, as listUsers answers.
 */
export async function listOrganizations(tx: Transaction, cursor: string | null, limit: number): Promise<OrganizationPage> {
  const caller = "listOrganizations";
  if (cursor !== null && typeof cursor !== "string") throw fault(caller, "cursor", "null or a string");
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > ORGANIZATIONS_PAGE_LIMIT) {
    throw fault(caller, "limit", `a whole number from 1 to ${ORGANIZATIONS_PAGE_LIMIT}`);
  }
  const page = await organizationRows(tx, cursor, limit);
  if (page === null) throw fault(caller, "cursor", "the nextCursor of an earlier page, passed back unchanged");
  const organizations: OrganizationView[] = [];
  for (const row of page.rows) organizations.push(view(row, true));
  return { organizations, nextCursor: page.nextCursor };
}

/** The admin's page of organisations in creation order, profile fields only (ARC-0086). */
export async function adminListOrganizations(tx: Transaction, cursor: string | null): Promise<AdminListOrganizationsOutcome> {
  if (cursor !== null && typeof cursor !== "string") throw fault("adminListOrganizations", "cursor", "null or a string");
  const page = await organizationRows(tx, cursor, ORGANIZATIONS_PAGE_LIMIT);
  if (page === null) return { outcome: "invalid_cursor" };
  const organizations: AdminOrganizationEntry[] = [];
  for (const row of page.rows) {
    organizations.push({ id: row._id, name: row.name, slug: row.slug, imageUrl: row.imageUrl, createdAt: row.createdAt, memberCount: row.memberCount });
  }
  return { outcome: "page", organizations, nextCursor: page.nextCursor };
}

/**
 * Changes an organisation's name, slug or image (ARC-0086). A member needs org:profile:manage. A slug another
 * organisation holds is `slug_taken`. The fields that differ are written with updatedAt; no event is recorded.
 */
export async function updateOrganization(
  tx: Transaction,
  actor: OrganizationActor,
  organizationId: string,
  changes: OrganizationChanges,
  policy: OrganizationPolicy,
): Promise<UpdateOrganizationOutcome> {
  const caller = "updateOrganization";
  const by = readActor(actor, caller);
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  const given = readChanges(changes, caller);
  const p = policyFor(by, policy, caller);

  const row = await tx.get("organizations", id);
  if (row === null) return NOT_FOUND;
  const allowed = await authorize(tx, by, row, MANAGE_PROFILE, p);
  if (typeof allowed === "string") return allowed === "forbidden" ? FORBIDDEN : NOT_FOUND;
  if (given.slug !== undefined && given.slug !== row.slug) {
    const [taken] = await tx.query("organizations", "by_slug", { eq: [given.slug], limit: 1 });
    if (taken !== undefined) return { outcome: "slug_taken" };
  }
  const patch: Patch<"organizations"> = {};
  if (given.name !== undefined && given.name !== row.name) patch.name = given.name;
  if (given.slug !== undefined && given.slug !== row.slug) patch.slug = given.slug;
  if (given.imageUrl !== undefined && given.imageUrl !== row.imageUrl) patch.imageUrl = given.imageUrl;
  if (Object.keys(patch).length > 0) {
    await tx.patch("organizations", row._id, { ...patch, updatedAt: tx.now() });
    await organizationSlot(tx, caller, "organization.updated", row._id);
  }
  const updated = await tx.get("organizations", row._id);
  if (updated === null) throw new Error("updateOrganization: the organisation row cannot be read back");
  return { outcome: "updated", organization: view(updated, by.kind === "app") };
}

/**
 * Deletes an organisation (ARC-0087, REQ-0146). A member needs org:profile:delete. The row is deleted,
 * organization_deleted is recorded with the acting member (none for the server API or an admin, who is the actor), and
 * the first organizationCleanupBatch run is scheduled at once.
 */
export async function deleteOrganization(
  tx: Transaction,
  actor: OrganizationActor,
  organizationId: string,
  policy: OrganizationPolicy,
): Promise<DeleteOrganizationOutcome> {
  const caller = "deleteOrganization";
  const by = readActor(actor, caller);
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  const p = policyFor(by, policy, caller);

  const row = await tx.get("organizations", id);
  if (row === null) return NOT_FOUND;
  const allowed = await authorize(tx, by, row, DELETE_PROFILE, p);
  if (typeof allowed === "string") return allowed === "forbidden" ? FORBIDDEN : NOT_FOUND;
  await tx.delete("organizations", row._id);
  await organizationEvent(tx, "organization_deleted", row._id, by.kind === "member" ? by.userId : undefined, by);
  await organizationDeletedSlot(tx, row._id);
  await tx.schedule(0, { operation: "organizationCleanupBatch", organizationId: row._id });
  return { outcome: "deleted" };
}

/**
 * One run of the cleanup after deleteOrganization (ARC-0087, ARC-0036). It deletes nothing while the organisation row
 * exists: that is a fault in the caller and throws. Then at most ORGANIZATION_CLEANUP_BATCH_SIZE deletes, the
 * memberships through by_organizationId and then the invitations; a run that used every delete schedules the next at
 * once and answers `more`, as cleanupBatch does.
 */
export async function organizationCleanupBatch(tx: Transaction, organizationId: string): Promise<CleanupBatchOutcome> {
  const id = requireNonEmptyString(organizationId, "organizationCleanupBatch", "organizationId");
  if ((await tx.get("organizations", id)) !== null) throw fault("organizationCleanupBatch", "organizationId", "the id of a deleted organisation");

  let left = ORGANIZATION_CLEANUP_BATCH_SIZE;
  const memberships = await tx.query("memberships", "by_organizationId", { eq: [id], limit: left });
  for (const row of memberships) await deleteMembershipRow(tx, row);
  left -= memberships.length;
  if (left > 0) {
    const invitations = await tx.query("invitations", "by_organizationId", { eq: [id], limit: left });
    for (const row of invitations) await tx.delete("invitations", row._id);
    left -= invitations.length;
  }
  const deleted = ORGANIZATION_CLEANUP_BATCH_SIZE - left;
  if (left === 0) {
    await tx.schedule(0, { operation: "organizationCleanupBatch", organizationId: id });
    return { outcome: "more", deleted };
  }
  return { outcome: "done", deleted };
}

/**
 * Adds an existing user to an organisation with a role (ARC-0086, REQ-0144). A member needs org:memberships:manage. A
 * role that is not a key of the policy is `unknown_role`; a member giving a role that holds a permission their own lacks
 * is `forbidden`; a missing, banned or deleted user is `user_not_found`; a
 * user already in the organisation is `already_member`. Records member_added with the user.
 */
export async function addMember(
  tx: Transaction,
  actor: OrganizationActor,
  organizationId: string,
  userId: string,
  role: string,
  policy: OrganizationPolicy,
): Promise<AddMemberOutcome> {
  const caller = "addMember";
  const by = readActor(actor, caller);
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  const targetId = requireNonEmptyString(userId, caller, "userId");
  const newRole = requireRole(role, caller);
  const p = policyFor(by, policy, caller);

  const row = await tx.get("organizations", id);
  if (row === null) return NOT_FOUND;
  const allowed = await authorize(tx, by, row, MANAGE_MEMBERSHIPS, p);
  if (typeof allowed === "string") return allowed === "forbidden" ? FORBIDDEN : NOT_FOUND;
  if (!p.roles.has(newRole)) return { outcome: "unknown_role" };
  if (!mayHandle(allowed, p, newRole)) return FORBIDDEN;
  const user = await liveUser(tx, targetId);
  if (user === null) return { outcome: "user_not_found" };
  if ((await membershipOf(tx, row._id, user._id)) !== null) return { outcome: "already_member" };
  const now = tx.now();
  await insertMembership(tx, { organizationId: row._id, userId: user._id, role: newRole, createdAt: now, updatedAt: now });
  await organizationEvent(tx, "member_added", row._id, user._id, by);
  return { outcome: "added" };
}

/**
 * Changes a member's role (ARC-0086). A member needs org:memberships:manage. A role not in the policy is
 * `unknown_role`; a user with no membership is `not_member`; a member giving a role, or changing a member whose
 * current role, holds a permission their own role lacks is `forbidden`; a change that takes org:memberships:manage from the last
 * member holding it is `last_manager`. The same role again is `updated` with nothing written. Records
 * member_role_changed with the member.
 */
export async function setMemberRole(
  tx: Transaction,
  actor: OrganizationActor,
  organizationId: string,
  userId: string,
  role: string,
  policy: OrganizationPolicy,
): Promise<SetMemberRoleOutcome> {
  const caller = "setMemberRole";
  const by = readActor(actor, caller);
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  const targetId = requireNonEmptyString(userId, caller, "userId");
  const newRole = requireRole(role, caller);
  const p = policyFor(by, policy, caller);

  const row = await tx.get("organizations", id);
  if (row === null) return NOT_FOUND;
  const allowed = await authorize(tx, by, row, MANAGE_MEMBERSHIPS, p);
  if (typeof allowed === "string") return allowed === "forbidden" ? FORBIDDEN : NOT_FOUND;
  if (!p.roles.has(newRole)) return { outcome: "unknown_role" };
  const membership = await membershipOf(tx, row._id, targetId);
  if (membership === null) return { outcome: "not_member" };
  if (!mayHandle(allowed, p, newRole) || !mayHandle(allowed, p, membership.role)) return FORBIDDEN;
  if (membership.role === newRole) return { outcome: "updated" };
  if (!roleHolds(p, newRole, MANAGE_MEMBERSHIPS) && (await wouldLeaveNoManager(tx, membership, p))) return { outcome: "last_manager" };
  await tx.patch("memberships", membership._id, { role: newRole, updatedAt: tx.now() });
  await organizationEvent(tx, "member_role_changed", row._id, membership.userId, by);
  await membershipSlot(tx, caller, "organizationMembership.updated", membership._id);
  return { outcome: "updated" };
}

/** Deletes a membership and records member_removed; the caller has checked the last-manager rule. */
async function removeMembership(tx: Transaction, membership: MembershipDoc, by: Actor): Promise<void> {
  await deleteMembership(tx, membership);
  await organizationEvent(tx, "member_removed", membership.organizationId, membership.userId, by);
}

/**
 * Removes a member (ARC-0086). A member removing someone else needs org:memberships:manage; a member removing
 * themselves is leaving (leaveOrganization), which needs no permission. A user with no membership is `not_member`; a
 * member removing someone whose role holds a permission their own lacks is `forbidden`;
 * removing the last member holding org:memberships:manage is `last_manager`. Records member_removed with the member.
 */
export async function removeMember(
  tx: Transaction,
  actor: OrganizationActor,
  organizationId: string,
  userId: string,
  policy: OrganizationPolicy,
): Promise<RemoveMemberOutcome> {
  const caller = "removeMember";
  const by = readActor(actor, caller);
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  const targetId = requireNonEmptyString(userId, caller, "userId");
  const p = policyFor(by, policy, caller);

  if (by.kind === "member" && by.userId === targetId) {
    const left = await leave(tx, targetId, id, p);
    return left.outcome === "left" ? { outcome: "removed" } : left;
  }
  const row = await tx.get("organizations", id);
  if (row === null) return NOT_FOUND;
  const allowed = await authorize(tx, by, row, MANAGE_MEMBERSHIPS, p);
  if (typeof allowed === "string") return allowed === "forbidden" ? FORBIDDEN : NOT_FOUND;
  const membership = await membershipOf(tx, row._id, targetId);
  if (membership === null) return { outcome: "not_member" };
  if (!mayHandle(allowed, p, membership.role)) return FORBIDDEN;
  if (await wouldLeaveNoManager(tx, membership, p)) return { outcome: "last_manager" };
  await removeMembership(tx, membership, by);
  return { outcome: "removed" };
}

async function leave(tx: Transaction, userId: string, organizationId: string, p: Policy): Promise<LeaveOrganizationOutcome> {
  const row = await tx.get("organizations", organizationId);
  if (row === null) return NOT_FOUND;
  const user = await liveUser(tx, userId);
  if (user === null) return NOT_FOUND;
  const membership = await membershipOf(tx, row._id, user._id);
  if (membership === null) return NOT_FOUND;
  if (await wouldLeaveNoManager(tx, membership, p)) return { outcome: "last_manager" };
  await removeMembership(tx, membership, { kind: "member", userId: user._id });
  return { outcome: "left" };
}

/**
 * The user leaves the organisation (ARC-0087, REQ-0145). No permission is needed. A missing organisation, a user who is
 * not a live member of it: `not_found`. The last member holding org:memberships:manage gets `last_manager`. Records
 * member_removed with the user.
 */
export async function leaveOrganization(tx: Transaction, userId: string, organizationId: string, policy: OrganizationPolicy): Promise<LeaveOrganizationOutcome> {
  const caller = "leaveOrganization";
  const id = requireNonEmptyString(userId, caller, "userId");
  const orgId = requireNonEmptyString(organizationId, caller, "organizationId");
  return leave(tx, id, orgId, readPolicy(policy, caller));
}

/**
 * One page of an organisation's members, oldest membership first, at most MEMBERS_PAGE_LIMIT (ARC-0086). A member needs
 * org:memberships:read. A member whose user is missing or deleted is left out. The cursor names the last membership of
 * the page before; one this code did not write, or whose membership has since gone, is `invalid_cursor`.
 */
export async function listMembers(
  tx: Transaction,
  actor: OrganizationActor,
  organizationId: string,
  cursor: string | null,
  policy: OrganizationPolicy,
): Promise<ListMembersOutcome> {
  const caller = "listMembers";
  const by = readActor(actor, caller);
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  if (cursor !== null && typeof cursor !== "string") throw fault(caller, "cursor", "null or a string");
  const p = policyFor(by, policy, caller);

  const row = await tx.get("organizations", id);
  if (row === null) return NOT_FOUND;
  const allowed = await authorize(tx, by, row, READ_MEMBERSHIPS, p);
  if (typeof allowed === "string") return allowed === "forbidden" ? FORBIDDEN : NOT_FOUND;

  const take = MEMBERS_PAGE_LIMIT + 1;
  let range: IndexRange = { eq: [row._id], limit: take };
  if (cursor !== null) {
    const membershipId = cursor.startsWith(MEMBERS_CURSOR_PREFIX) ? fromBase64url(cursor.slice(MEMBERS_CURSOR_PREFIX.length)) : null;
    const from = membershipId === null ? null : await tx.get("memberships", membershipId);
    if (from === null || from.organizationId !== row._id || from._id !== membershipId) return { outcome: "invalid_cursor" };
    range = { eq: [row._id], limit: take, after: from._id };
  }
  const rows = await tx.query("memberships", "by_organizationId", range);
  const page = rows.slice(0, MEMBERS_PAGE_LIMIT);
  const members: MemberEntry[] = [];
  for (const membership of page) {
    const user = await tx.get("users", membership.userId);
    if (user === null || user.deletedAt !== undefined) continue;
    members.push({
      userId: user._id,
      role: membership.role,
      createdAt: membership.createdAt,
      updatedAt: membership.updatedAt,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
    });
  }
  const last = page[page.length - 1];
  const nextCursor = rows.length > MEMBERS_PAGE_LIMIT && last !== undefined ? `${MEMBERS_CURSOR_PREFIX}${toBase64url(last._id)}` : null;
  return { outcome: "page", members, nextCursor };
}

/**
 * The user's own organisations, oldest membership first, each with the user's role and the permissions the policy
 * gives it now (ARC-0087). At most MY_ORGANIZATIONS_LIMIT; `truncated` when more memberships exist. A membership whose
 * organisation was deleted is left out. A missing or deleted user is `not_found`. No privateMetadata.
 */
export async function listMyOrganizations(tx: Transaction, userId: string, policy: OrganizationPolicy): Promise<ListMyOrganizationsOutcome> {
  const caller = "listMyOrganizations";
  const id = requireNonEmptyString(userId, caller, "userId");
  const p = readPolicy(policy, caller);
  const user = await tx.get("users", id);
  if (user === null || user.deletedAt !== undefined) return NOT_FOUND;
  const rows = await tx.query("memberships", "by_userId", { eq: [user._id], limit: MY_ORGANIZATIONS_LIMIT + 1 });
  const organizations: MyOrganizationEntry[] = [];
  for (const membership of rows.slice(0, MY_ORGANIZATIONS_LIMIT)) {
    const organization = await tx.get("organizations", membership.organizationId);
    if (organization === null) continue;
    organizations.push({ organization: view(organization, false), role: membership.role, permissions: permissionsOf(p, membership.role) });
  }
  return { outcome: "found", organizations, truncated: rows.length > MY_ORGANIZATIONS_LIMIT };
}

/**
 * The user's membership of the organisation with the permissions its role holds now, or null: no such organisation, a
 * missing, banned or deleted user, or no membership (ARC-0087, read by requireMembership).
 */
export async function getMembership(tx: Transaction, organizationId: string, userId: string, policy: OrganizationPolicy): Promise<MembershipView | null> {
  const caller = "getMembership";
  const orgId = requireNonEmptyString(organizationId, caller, "organizationId");
  const id = requireNonEmptyString(userId, caller, "userId");
  const p = readPolicy(policy, caller);
  const organization = await tx.get("organizations", orgId);
  if (organization === null) return null;
  const user = await liveUser(tx, id);
  if (user === null) return null;
  const membership = await membershipOf(tx, organization._id, user._id);
  if (membership === null) return null;
  return {
    organizationId: organization._id,
    userId: user._id,
    role: membership.role,
    permissions: permissionsOf(p, membership.role),
    createdAt: membership.createdAt,
    updatedAt: membership.updatedAt,
  };
}

const NOT_LIVE = Object.freeze({ outcome: "not_live" } as const);

/**
 * Sets the active organisation of the live session `sessionId` (ARC-0083, REQ-0141). A missing or ended session is
 * `not_live`. For an organisation id, the session's user must be a live member of it, read now; otherwise `not_found`
 * and nothing is written. Then the session's activeOrganizationId and the user's lastActiveOrganizationId both name it,
 * or for null both are cleared. The user row's updatedAt does not change and no hook or webhook runs: the field is
 * where the user's next session starts, not part of the user's profile. Records no event.
 */
export async function setActiveOrganization(tx: Transaction, sessionId: string, organizationId: string | null): Promise<SetActiveOrganizationOutcome> {
  const caller = "setActiveOrganization";
  const id = requireNonEmptyString(sessionId, caller, "sessionId");
  const orgId = organizationId === null ? null : requireNonEmptyString(organizationId, caller, "organizationId");

  const [session] = await tx.query("sessions", "by_sessionId", { eq: [id], limit: 1 });
  if (session === undefined) return NOT_LIVE;
  const user = await tx.get("users", session.userId);
  if (user === null || !sessionIsLive(user, session, tx.now())) return NOT_LIVE;

  if (orgId === null) {
    if (session.activeOrganizationId !== undefined) await tx.patch("sessions", session._id, { activeOrganizationId: undefined });
    if (user.lastActiveOrganizationId !== undefined) await tx.patch("users", user._id, { lastActiveOrganizationId: undefined });
    return { outcome: "set", organization: null };
  }
  const organization = await activeOrganizationOf(tx, orgId, user);
  if (organization === null) return NOT_FOUND;
  if (session.activeOrganizationId !== organization.id) await tx.patch("sessions", session._id, { activeOrganizationId: organization.id });
  if (user.lastActiveOrganizationId !== organization.id) await tx.patch("users", user._id, { lastActiveOrganizationId: organization.id });
  return { outcome: "set", organization };
}

async function setOrganizationMetadata(
  tx: Transaction,
  caller: string,
  field: "publicMetadata" | "privateMetadata",
  organizationId: string,
  metadata: Metadata,
): Promise<SetMetadataOutcome> {
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  const value = metadataCopy(metadata, caller);
  const row = await tx.get("organizations", id);
  if (row === null) return NOT_FOUND;
  await tx.patch("organizations", row._id, { [field]: value, updatedAt: tx.now() });
  // privateMetadata is in no payload, so only a change to the public one is an organisation update.
  if (field === "publicMetadata") await organizationSlot(tx, caller, "organization.updated", row._id);
  return { outcome: "updated" };
}

/**
 * Replaces the organisation's publicMetadata with a copy of `metadata`, under setPublicMetadata's rules for a JSON
 * object (ARC-0086). The server API's only; no event is recorded.
 */
export function setOrganizationPublicMetadata(tx: Transaction, organizationId: string, metadata: Metadata): Promise<SetMetadataOutcome> {
  return setOrganizationMetadata(tx, "setOrganizationPublicMetadata", "publicMetadata", organizationId, metadata);
}

/** Replaces the organisation's privateMetadata, under the same rules as setOrganizationPublicMetadata. */
export function setOrganizationPrivateMetadata(tx: Transaction, organizationId: string, metadata: Metadata): Promise<SetMetadataOutcome> {
  return setOrganizationMetadata(tx, "setOrganizationPrivateMetadata", "privateMetadata", organizationId, metadata);
}

// ---- invitations (ARC-0084) ----

/** The expiry of an invitation when none is given: 7 days, in seconds. */
export const DEFAULT_INVITATION_EXPIRY_SECONDS = 604_800;
/** The longest expiry an invitation may have: 30 days, in seconds. */
export const MAX_INVITATION_EXPIRY_SECONDS = 2_592_000;
/** The most open invitations listInvitations answers. */
export const INVITATIONS_LIST_LIMIT = 100;
/** The key of the singleton cleanupJobs record that holds the id of the pending invitation sweep job. */
export const INVITATION_SWEEP_GUARD_KEY = "invitations_sweep";
/** The most expired invitation rows one sweep run deletes. */
export const INVITATION_SWEEP_BATCH_SIZE = 1000;
/** The wait before the next sweep run while invitation rows remain and the last batch was not full. */
export const INVITATION_SWEEP_IDLE_DELAY_MS = 600_000;

const MANAGE_INVITATIONS = "org:invitations:manage";
/** A SHA-256 in base64url: 32 bytes as 43 characters, no padding. */
const TOKEN_HASH = /^[A-Za-z0-9_-]{43}$/;

/** createInvitation's input, each member read once and checked; any other member, a link among them, is refused. */
function readInvitationInput(input: unknown, caller: string): CreateInvitationInput {
  const rule = "{ organizationId, role, expiresInSeconds, invitedBy, tokenHash }";
  if (!isPlainObject(input)) throw fault(caller, "input", rule);
  const keys = Object.keys(input).sort().join(",");
  if (keys !== "expiresInSeconds,invitedBy,organizationId,role,tokenHash") throw fault(caller, "input", rule);
  const organizationId = requireNonEmptyString(member(input, "organizationId", caller, "input.organizationId"), caller, "input.organizationId");
  const role = requireRole(member(input, "role", caller, "input.role"), caller);
  const expiresInSeconds = member(input, "expiresInSeconds", caller, "input.expiresInSeconds");
  if (typeof expiresInSeconds !== "number" || !Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > MAX_INVITATION_EXPIRY_SECONDS) {
    throw fault(caller, "input.expiresInSeconds", `a whole number from 1 to ${MAX_INVITATION_EXPIRY_SECONDS}`);
  }
  const invitedBy = requireNonEmptyString(member(input, "invitedBy", caller, "input.invitedBy"), caller, "input.invitedBy");
  const tokenHash = member(input, "tokenHash", caller, "input.tokenHash");
  if (typeof tokenHash !== "string" || !TOKEN_HASH.test(tokenHash)) throw fault(caller, "input.tokenHash", "a SHA-256 in base64url");
  return { organizationId, role, expiresInSeconds, invitedBy, tokenHash };
}

/** The issuer an invitation row records for each kind of actor that creates it. */
const ISSUER_OF: Readonly<Record<Actor["kind"], InvitationIssuer>> = { member: "member", admin: "admin", app: "api" };

/**
 * True when whoever issued the invitation may still grant its role (review 14 section 16.1), checked each time the link
 * is previewed or accepted, so a link stops working when its creator loses the right: a member must still be a live
 * member of the organisation whose current role holds org:invitations:manage (the addendum to 16.1) and covers the
 * invited role (section 11 ruling 1): the check createInvitation makes through authorize and mayHandle; an app admin must still be live and in policy.adminUserIds; the server API
 * always may. A row with any other issuer may not.
 */
async function issuerMayGrant(tx: Transaction, invitation: InvitationDoc, organization: OrganizationDoc, policy: Policy): Promise<boolean> {
  switch (invitation.issuer) {
    case "api":
      return true;
    case "admin":
      return policy.adminUserIds.has(invitation.invitedBy) && (await liveUser(tx, invitation.invitedBy)) !== null;
    case "member": {
      const allowed = await authorize(tx, { kind: "member", userId: invitation.invitedBy }, organization, MANAGE_INVITATIONS, policy);
      return typeof allowed !== "string" && mayHandle(allowed, policy, invitation.role);
    }
    default:
      return false;
  }
}

function invitationEntry(row: InvitationDoc): InvitationEntry {
  return { id: row._id, role: row.role, invitedBy: row.invitedBy, createdAt: row.createdAt, expiresAt: row.expiresAt };
}

/** The open invitation with that token hash, or null for a malformed hash, no row, or a row whose expiresAt has come. */
async function openInvitation(tx: Transaction, tokenHash: string): Promise<InvitationDoc | null> {
  if (!TOKEN_HASH.test(tokenHash)) return null;
  const [row] = await tx.query("invitations", "by_tokenHash", { eq: [tokenHash], limit: 1 });
  return row === undefined || !(tx.now() < row.expiresAt) ? null : row;
}

/**
 * Makes sure one invitation sweep job is pending (ARC-0036's pattern). Reads the guard record: when it names a job that
 * has not run nothing is written; otherwise it schedules a sweep to run at once and records the job's id in the same
 * operation, so two triggers, in one operation or in two, leave one chain.
 */
export async function ensureInvitationSweep(tx: Transaction): Promise<void> {
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [INVITATION_SWEEP_GUARD_KEY], limit: 1 });
  if (guard !== undefined && (await tx.jobPending(guard.jobId))) return;
  const jobId = await tx.schedule(0, { operation: "sweepInvitations" });
  if (guard === undefined) await tx.insert("cleanupJobs", { key: INVITATION_SWEEP_GUARD_KEY, jobId });
  else await tx.patch("cleanupJobs", guard._id, { jobId });
}

/**
 * Creates an invitation (ARC-0084, REQ-0143), as one operation:
 * 1. Argument checks. A member's or an admin's call must name the actor as invitedBy.
 * 2. No such organisation, or a member who is not a live member of it: `not_found`. A member whose role lacks
 *    org:invitations:manage: `forbidden`.
 * 3. A role not in the policy: `unknown_role`. A member inviting for a role that holds a permission their own role
 *    lacks: `forbidden` (review 14 section 11 ruling 1). An app admin and the server API are exempt.
 * 4. invitedBy missing, banned or deleted: `user_not_found`.
 * 5. The row with the token's hash and the issuer (the actor's kind: member, admin, or api for the server API),
 *    expiring expiresInSeconds from now; the invitation sweep is made sure of;
 *    invitation_created is recorded with invitedBy (and an admin as actor). The answer carries the organisation's row
 *    for onInvitationCreated, which the caller runs once this operation has committed (review 14 section 13 ruling 1).
 * The operation never receives the token or the link, only the token's hash.
 */
export async function createInvitation(
  tx: Transaction,
  actor: OrganizationActor,
  input: CreateInvitationInput,
  policy: OrganizationPolicy,
): Promise<CreateInvitationOutcome> {
  const caller = "createInvitation";
  const by = readActor(actor, caller);
  const given = readInvitationInput(input, caller);
  const p = policyFor(by, policy, caller);
  if (by.kind !== "app" && by.userId !== given.invitedBy) throw fault(caller, "input.invitedBy", "the acting member's or admin's own id");

  const row = await tx.get("organizations", given.organizationId);
  if (row === null) return NOT_FOUND;
  const allowed = await authorize(tx, by, row, MANAGE_INVITATIONS, p);
  if (typeof allowed === "string") return allowed === "forbidden" ? FORBIDDEN : NOT_FOUND;
  if (!p.roles.has(given.role)) return { outcome: "unknown_role" };
  if (!mayHandle(allowed, p, given.role)) return FORBIDDEN;
  const inviter = await liveUser(tx, given.invitedBy);
  if (inviter === null) return { outcome: "user_not_found" };

  const now = tx.now();
  const fields = {
    organizationId: row._id,
    role: given.role,
    tokenHash: given.tokenHash,
    invitedBy: inviter._id,
    issuer: ISSUER_OF[by.kind],
    createdAt: now,
    expiresAt: now + given.expiresInSeconds * 1000,
  };
  const id = await tx.insert("invitations", fields);
  await ensureInvitationSweep(tx);
  await organizationEvent(tx, "invitation_created", row._id, inviter._id, by);
  return {
    outcome: "created",
    invitation: { id, role: fields.role, invitedBy: fields.invitedBy, createdAt: fields.createdAt, expiresAt: fields.expiresAt },
    organization: row,
  };
}

/**
 * Revokes an invitation by deleting its row (ARC-0084). A member needs org:invitations:manage. No such organisation, a
 * non-member, or an invitation that is not this organisation's: `not_found`. Records invitation_revoked with the acting
 * member (none for the server API or an admin, who is the actor).
 */
export async function revokeInvitation(
  tx: Transaction,
  actor: OrganizationActor,
  organizationId: string,
  invitationId: string,
  policy: OrganizationPolicy,
): Promise<RevokeInvitationOutcome> {
  const caller = "revokeInvitation";
  const by = readActor(actor, caller);
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  const target = requireNonEmptyString(invitationId, caller, "invitationId");
  const p = policyFor(by, policy, caller);

  const row = await tx.get("organizations", id);
  if (row === null) return NOT_FOUND;
  const allowed = await authorize(tx, by, row, MANAGE_INVITATIONS, p);
  if (typeof allowed === "string") return allowed === "forbidden" ? FORBIDDEN : NOT_FOUND;
  const invitation = await tx.get("invitations", target);
  if (invitation === null || invitation.organizationId !== row._id) return NOT_FOUND;
  await tx.delete("invitations", invitation._id);
  await organizationEvent(tx, "invitation_revoked", row._id, by.kind === "member" ? by.userId : undefined, by);
  return { outcome: "revoked" };
}

/**
 * The organisation's open invitations, oldest first, at most INVITATIONS_LIST_LIMIT; `truncated` when more may exist
 * (ARC-0084). A row whose expiresAt has come is left out. A member needs org:invitations:manage. No token, no hash.
 */
export async function listInvitations(
  tx: Transaction,
  actor: OrganizationActor,
  organizationId: string,
  policy: OrganizationPolicy,
): Promise<ListInvitationsOutcome> {
  const caller = "listInvitations";
  const by = readActor(actor, caller);
  const id = requireNonEmptyString(organizationId, caller, "organizationId");
  const p = policyFor(by, policy, caller);

  const row = await tx.get("organizations", id);
  if (row === null) return NOT_FOUND;
  const allowed = await authorize(tx, by, row, MANAGE_INVITATIONS, p);
  if (typeof allowed === "string") return allowed === "forbidden" ? FORBIDDEN : NOT_FOUND;
  const now = tx.now();
  const open: InvitationEntry[] = [];
  let after: string | undefined;
  for (;;) {
    const range: IndexRange = after === undefined ? { eq: [row._id], limit: MANAGER_SCAN_PAGE } : { eq: [row._id], limit: MANAGER_SCAN_PAGE, after };
    const rows = await tx.query("invitations", "by_organizationId", range);
    for (const invitation of rows) {
      if (!(now < invitation.expiresAt)) continue;
      if (open.length === INVITATIONS_LIST_LIMIT) return { outcome: "found", invitations: open, truncated: true };
      open.push(invitationEntry(invitation));
    }
    if (rows.length < MANAGER_SCAN_PAGE) return { outcome: "found", invitations: open, truncated: false };
    after = (rows[rows.length - 1] as InvitationDoc)._id;
  }
}

/**
 * What an invitation link shows before it is accepted (ARC-0084): the organisation's name and the role's key, from one
 * read through invitations.by_tokenHash and one of the organisation. A missing, expired, revoked or used link, one whose
 * organisation is gone, and one whose issuer may no longer grant its role (review 14 section 16.1), are the one
 * `not_found`, as acceptInvitation answers them. Reads only; a tokenHash that is not a string is a fault.
 */
export async function previewInvitation(tx: Transaction, tokenHash: string, policy: OrganizationPolicy): Promise<PreviewInvitationOutcome> {
  const caller = "previewInvitation";
  if (typeof tokenHash !== "string") throw fault(caller, "tokenHash", "a string");
  const p = readPolicy(policy, caller);
  const invitation = await openInvitation(tx, tokenHash);
  if (invitation === null) return NOT_FOUND;
  const organization = await tx.get("organizations", invitation.organizationId);
  if (organization === null) return NOT_FOUND;
  if (!(await issuerMayGrant(tx, invitation, organization, p))) return NOT_FOUND;
  return { outcome: "found", organizationName: organization.name, role: invitation.role };
}

/**
 * Accepts an invitation for a signed-in user (ARC-0084, REQ-0143), as one operation: the row is read through
 * invitations.by_tokenHash; a missing, expired, revoked or used link, one whose organisation is gone, and one whose
 * issuer may no longer grant its role (review 14 section 16.1, checked before anything about the user) are `not_found`;
 * a missing, banned or deleted user is `user_not_found`; a role no longer in the policy is `unknown_role`; a user who is a
 * member already is `already_member`. None of those writes. Otherwise the membership is added with the row's role, the
 * row is deleted, and invitation_accepted is recorded with the user. Two accepts of one link, in one adapter's
 * serializable operations, add one membership: the second finds no row.
 */
export async function acceptInvitation(tx: Transaction, userId: string, tokenHash: string, policy: OrganizationPolicy): Promise<AcceptInvitationOutcome> {
  const caller = "acceptInvitation";
  const id = requireNonEmptyString(userId, caller, "userId");
  if (typeof tokenHash !== "string") throw fault(caller, "tokenHash", "a string");
  const p = readPolicy(policy, caller);

  const invitation = await openInvitation(tx, tokenHash);
  if (invitation === null) return NOT_FOUND;
  const organization = await tx.get("organizations", invitation.organizationId);
  if (organization === null) return NOT_FOUND;
  if (!(await issuerMayGrant(tx, invitation, organization, p))) return NOT_FOUND;
  const user = await liveUser(tx, id);
  if (user === null) return { outcome: "user_not_found" };
  if (!p.roles.has(invitation.role)) return { outcome: "unknown_role" };
  if ((await membershipOf(tx, organization._id, user._id)) !== null) return { outcome: "already_member" };

  const now = tx.now();
  await insertMembership(tx, { organizationId: organization._id, userId: user._id, role: invitation.role, createdAt: now, updatedAt: now });
  await tx.delete("invitations", invitation._id);
  await organizationEvent(tx, "invitation_accepted", organization._id, user._id, { kind: "member", userId: user._id });
  const joined = await tx.get("organizations", organization._id);
  if (joined === null) throw new Error("acceptInvitation: the organisation row cannot be read back");
  return { outcome: "accepted", organization: view(joined, false), role: invitation.role };
}

/**
 * One run of the invitation sweep: deletes at most INVITATION_SWEEP_BATCH_SIZE rows whose expiresAt is at or before now,
 * found through invitations.by_expiresAt, then records its successor in the same operation. After a full batch it
 * schedules the next run at once and reports `more`; otherwise it schedules the next run after 600 s while any
 * invitation row remains, and clears the guard record when none remain.
 */
export async function sweepInvitations(tx: Transaction): Promise<SweepOutcome> {
  const now = tx.now();
  const expired = await tx.query("invitations", "by_expiresAt", { lte: now, limit: INVITATION_SWEEP_BATCH_SIZE });
  for (const row of expired) await tx.delete("invitations", row._id);
  const full = expired.length === INVITATION_SWEEP_BATCH_SIZE;
  const [guard] = await tx.query("cleanupJobs", "by_key", { eq: [INVITATION_SWEEP_GUARD_KEY], limit: 1 });

  let delayMs: number | null = null;
  if (full) delayMs = 0;
  else if ((await tx.query("invitations", "by_expiresAt", { limit: 1 })).length > 0) delayMs = INVITATION_SWEEP_IDLE_DELAY_MS;

  if (delayMs === null) {
    if (guard !== undefined) await tx.delete("cleanupJobs", guard._id);
  } else {
    const jobId = await tx.schedule(delayMs, { operation: "sweepInvitations" });
    if (guard === undefined) await tx.insert("cleanupJobs", { key: INVITATION_SWEEP_GUARD_KEY, jobId });
    else await tx.patch("cleanupJobs", guard._id, { jobId });
  }
  return { outcome: "swept", deleted: expired.length, more: full };
}
