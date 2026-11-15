// SPDX-License-Identifier: MIT
// The organisation routes under {basePath} (ARC-0085, ARC-0090), each as one call that resolves to a result and never
// rejects. Signed-in calls take their token from getToken() for themselves through the hooks' authedRequest and drop it
// when the call ends. Ids travel in the JSON body of a POST and in the query of a GET; an invitation's token travels
// only in a POST body, never in an address.
//
// Refusals: the routes answer 400 invalid_request with a `reason` a screen tells apart, 404 not_found for an
// organisation the caller is not a live member of, 403 reverification_required (deleting only) and 429 rate_limited.
// Anything else, or no answer, is `refused`.

import { type Answer, type GetToken, authedRequest, isRecord } from "../hooks/request.js";

/** The refusals a screen tells apart, sent beside invalid_request as `reason`. */
export type OrganizationRefusalReason =
  | "forbidden"
  | "role_above_own"
  | "unknown_role"
  | "not_member"
  | "last_manager"
  | "slug_taken"
  | "creation_not_allowed"
  | "already_member";

/**
 * Why an organisation action did not happen: one of the plain reasons, not_found (no such organisation, invitation or
 * link, or one the caller is not a member of), reverification_required (deleting needs a recent confirmation of
 * identity), rate_limited, or refused (any other answer, or none).
 */
export type OrganizationFailure = OrganizationRefusalReason | "not_found" | "reverification_required" | "rate_limited" | "refused";

/** What an organisation call came to. */
export type OrganizationResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: OrganizationFailure };

const REASONS: ReadonlySet<string> = new Set(["forbidden", "role_above_own", "unknown_role", "not_member", "last_manager", "slug_taken", "creation_not_allowed", "already_member"]);

/** The failure an answer other than the one expected stands for. */
export function failureOf(answer: Answer | null): OrganizationFailure {
  if (answer === null) return "refused";
  const body = isRecord(answer.body) ? answer.body : {};
  if (answer.status === 400 && body.error === "invalid_request" && typeof body.reason === "string" && REASONS.has(body.reason)) return body.reason as OrganizationRefusalReason;
  if (answer.status === 404) return "not_found";
  if (answer.status === 403 && body.error === "reverification_required") return "reverification_required";
  if (answer.status === 429) return "rate_limited";
  return "refused";
}

const fail = <T>(error: OrganizationFailure): OrganizationResult<T> => ({ ok: false, error });

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isImage = (value: unknown): value is string | null => value === null || typeof value === "string";

// ---- the shapes the routes answer --------------------------------------------------------------------------------

/** An organisation as a member sees it. createdAt is milliseconds since the epoch. */
export interface OrganizationProfileData {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly imageUrl: string | null;
  readonly createdAt: number;
  readonly memberCount: number;
}

/** One of the user's organisations as GET /organizations lists it, with the user's role key in it. */
export interface OrganizationMembershipData {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly imageUrl: string | null;
  readonly memberCount: number;
  readonly role: string;
}

/** One organisation with the caller's role and the permissions that role gives now. */
export interface OrganizationDetailData {
  readonly organization: OrganizationProfileData;
  readonly role: string;
  readonly permissions: readonly string[];
}

/** One member. createdAt is when they joined. */
export interface OrganizationMemberData {
  readonly userId: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly role: string;
  readonly createdAt: number;
}

/** One open invitation: never its token or its link. invitedBy is a user id. */
export interface OrganizationInvitationData {
  readonly id: string;
  readonly role: string;
  readonly invitedBy: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export function parseProfile(value: unknown): OrganizationProfileData | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.name) || !isText(value.slug) || !isImage(value.imageUrl) || !isNumber(value.createdAt) || !isNumber(value.memberCount)) {
    return null;
  }
  return Object.freeze({ id: value.id, name: value.name, slug: value.slug, imageUrl: value.imageUrl, createdAt: value.createdAt, memberCount: value.memberCount });
}

export function parseMember(value: unknown): OrganizationMemberData | null {
  if (!isRecord(value) || !isText(value.userId) || typeof value.displayName !== "string" || !isImage(value.avatarUrl) || !isText(value.role) || !isNumber(value.createdAt)) return null;
  return Object.freeze({ userId: value.userId, displayName: value.displayName, avatarUrl: value.avatarUrl, role: value.role, createdAt: value.createdAt });
}

export function parseInvitation(value: unknown): OrganizationInvitationData | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.role) || !isText(value.invitedBy) || !isNumber(value.createdAt) || !isNumber(value.expiresAt)) return null;
  return Object.freeze({ id: value.id, role: value.role, invitedBy: value.invitedBy, createdAt: value.createdAt, expiresAt: value.expiresAt });
}

/** Every entry parsed by parse, or null when the value is not an array or one entry does not parse. */
export function parseAll<T>(value: unknown, parse: (entry: unknown) => T | null): readonly T[] | null {
  if (!Array.isArray(value)) return null;
  const out: T[] = [];
  for (const entry of value as unknown[]) {
    const parsed = parse(entry);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return Object.freeze(out);
}

/** The body of GET /organizations: { organizations, canCreate }, or null. */
export function parseOrganizationList(body: unknown): { readonly organizations: readonly OrganizationMembershipData[]; readonly canCreate: boolean } | null {
  if (!isRecord(body) || typeof body.canCreate !== "boolean") return null;
  const organizations = parseAll(body.organizations, (entry): OrganizationMembershipData | null => {
    if (!isRecord(entry) || !isText(entry.id) || !isText(entry.name) || !isText(entry.slug) || !isImage(entry.imageUrl) || !isNumber(entry.memberCount) || !isText(entry.role)) return null;
    return Object.freeze({ id: entry.id, name: entry.name, slug: entry.slug, imageUrl: entry.imageUrl, memberCount: entry.memberCount, role: entry.role });
  });
  return organizations === null ? null : Object.freeze({ organizations, canCreate: body.canCreate });
}

/** The body of GET /organizations/detail, or null. */
export function parseDetail(body: unknown): OrganizationDetailData | null {
  if (!isRecord(body) || !isText(body.role) || !Array.isArray(body.permissions) || !(body.permissions as unknown[]).every((entry) => typeof entry === "string")) return null;
  const organization = parseProfile(body.organization);
  if (organization === null) return null;
  return Object.freeze({ organization, role: body.role, permissions: Object.freeze([...(body.permissions as string[])]) });
}

// ---- the calls ---------------------------------------------------------------------------------------------------

async function call(getToken: GetToken, url: string, method: "GET" | "POST", body?: Record<string, unknown>): Promise<Answer | null> {
  try {
    return await authedRequest(getToken, url, method, body === undefined ? undefined : JSON.stringify(body));
  } catch {
    return null;
  }
}

/** A POST whose 200 answer carries nothing the caller needs. */
async function done(getToken: GetToken, url: string, body: Record<string, unknown>): Promise<OrganizationResult<null>> {
  const answer = await call(getToken, url, "POST", body);
  return answer !== null && answer.status === 200 ? { ok: true, value: null } : fail(failureOf(answer));
}

const query = (organizationId: string, cursor?: string | null): string =>
  `?organizationId=${encodeURIComponent(organizationId)}${cursor === undefined || cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`;

/** The new organisation's profile and the creator's role in it. */
export interface CreatedOrganization {
  readonly organization: OrganizationProfileData;
  readonly role: string;
}

/** POST /organizations with { name, slug, imageUrl? }. */
export async function createOrganization(
  getToken: GetToken,
  basePath: string,
  input: { readonly name: string; readonly slug: string; readonly imageUrl?: string | null },
): Promise<OrganizationResult<CreatedOrganization>> {
  const body: Record<string, unknown> = { name: input.name, slug: input.slug };
  if (input.imageUrl !== undefined && input.imageUrl !== null) body.imageUrl = input.imageUrl;
  const answer = await call(getToken, `${basePath}/organizations`, "POST", body);
  if (answer === null || answer.status !== 200) return fail(failureOf(answer));
  const organization = isRecord(answer.body) ? parseProfile(answer.body.organization) : null;
  const role = isRecord(answer.body) ? answer.body.role : undefined;
  return organization !== null && isText(role) ? { ok: true, value: Object.freeze({ organization, role }) } : fail("refused");
}

/** GET /organizations/detail?organizationId. */
export async function getOrganizationDetail(getToken: GetToken, basePath: string, organizationId: string): Promise<OrganizationResult<OrganizationDetailData>> {
  const answer = await call(getToken, `${basePath}/organizations/detail${query(organizationId)}`, "GET");
  if (answer === null || answer.status !== 200) return fail(failureOf(answer));
  const detail = parseDetail(answer.body);
  return detail !== null && detail.organization.id === organizationId ? { ok: true, value: detail } : fail("refused");
}

/** POST /organizations/update with { organizationId, name?, slug?, imageUrl? }; imageUrl null removes the image. */
export async function updateOrganization(
  getToken: GetToken,
  basePath: string,
  organizationId: string,
  changes: { readonly name?: string; readonly slug?: string; readonly imageUrl?: string | null },
): Promise<OrganizationResult<OrganizationProfileData>> {
  const answer = await call(getToken, `${basePath}/organizations/update`, "POST", { organizationId, ...changes });
  if (answer === null || answer.status !== 200) return fail(failureOf(answer));
  const organization = isRecord(answer.body) ? parseProfile(answer.body.organization) : null;
  return organization === null ? fail("refused") : { ok: true, value: organization };
}

/** POST /organizations/delete with { organizationId }: needs a recent confirmation of identity. */
export function deleteOrganization(getToken: GetToken, basePath: string, organizationId: string): Promise<OrganizationResult<null>> {
  return done(getToken, `${basePath}/organizations/delete`, { organizationId });
}

/** One page of members. */
export interface MemberPage {
  readonly members: readonly OrganizationMemberData[];
  readonly nextCursor: string | null;
}

/** GET /organizations/members?organizationId&cursor. */
export async function listMembers(getToken: GetToken, basePath: string, organizationId: string, cursor: string | null = null): Promise<OrganizationResult<MemberPage>> {
  const answer = await call(getToken, `${basePath}/organizations/members${query(organizationId, cursor)}`, "GET");
  if (answer === null || answer.status !== 200) return fail(failureOf(answer));
  const body = isRecord(answer.body) ? answer.body : {};
  const members = parseAll(body.members, parseMember);
  const nextCursor = body.nextCursor;
  if (members === null || (nextCursor !== null && typeof nextCursor !== "string")) return fail("refused");
  return { ok: true, value: Object.freeze({ members, nextCursor }) };
}

/** Every member, page by page, oldest first. */
export async function listAllMembers(getToken: GetToken, basePath: string, organizationId: string): Promise<OrganizationResult<readonly OrganizationMemberData[]>> {
  const all: OrganizationMemberData[] = [];
  let cursor: string | null = null;
  do {
    const page: OrganizationResult<MemberPage> = await listMembers(getToken, basePath, organizationId, cursor);
    if (!page.ok) return page;
    all.push(...page.value.members);
    cursor = page.value.nextCursor;
  } while (cursor !== null);
  return { ok: true, value: Object.freeze(all) };
}

/** POST /organizations/members/role with { organizationId, userId, role }. */
export function setMemberRole(getToken: GetToken, basePath: string, organizationId: string, userId: string, role: string): Promise<OrganizationResult<null>> {
  return done(getToken, `${basePath}/organizations/members/role`, { organizationId, userId, role });
}

/** POST /organizations/members/remove with { organizationId, userId }. */
export function removeMember(getToken: GetToken, basePath: string, organizationId: string, userId: string): Promise<OrganizationResult<null>> {
  return done(getToken, `${basePath}/organizations/members/remove`, { organizationId, userId });
}

/** POST /organizations/leave with { organizationId }. */
export function leaveOrganization(getToken: GetToken, basePath: string, organizationId: string): Promise<OrganizationResult<null>> {
  return done(getToken, `${basePath}/organizations/leave`, { organizationId });
}

/** The open invitations, at most 100, and whether more may exist. */
export interface InvitationList {
  readonly invitations: readonly OrganizationInvitationData[];
  readonly truncated: boolean;
}

/** GET /organizations/invitations?organizationId. */
export async function listInvitations(getToken: GetToken, basePath: string, organizationId: string): Promise<OrganizationResult<InvitationList>> {
  const answer = await call(getToken, `${basePath}/organizations/invitations${query(organizationId)}`, "GET");
  if (answer === null || answer.status !== 200) return fail(failureOf(answer));
  const body = isRecord(answer.body) ? answer.body : {};
  const invitations = parseAll(body.invitations, parseInvitation);
  if (invitations === null || typeof body.truncated !== "boolean") return fail("refused");
  return { ok: true, value: Object.freeze({ invitations, truncated: body.truncated }) };
}

/** A new invitation and its link, which the server gives this once. */
export interface CreatedInvitation {
  readonly invitation: OrganizationInvitationData;
  readonly url: string;
}

/** Parses a creation answer: { invitation, url }, the url an absolute http or https address. */
export function parseCreatedInvitation(body: unknown): CreatedInvitation | null {
  if (!isRecord(body) || typeof body.url !== "string") return null;
  const invitation = parseInvitation(body.invitation);
  if (invitation === null) return null;
  try {
    const { protocol } = new URL(body.url);
    if (protocol !== "https:" && protocol !== "http:") return null;
  } catch {
    return null;
  }
  return Object.freeze({ invitation, url: body.url });
}

/** POST /organizations/invitations/create with { organizationId, role, expiresInSeconds }. */
export async function createInvitation(
  getToken: GetToken,
  basePath: string,
  organizationId: string,
  role: string,
  expiresInSeconds: number,
  email?: string,
): Promise<OrganizationResult<CreatedInvitation>> {
  // The address is for delivery only and is sent only when one was given (REQ-0162).
  const body = email === undefined ? { organizationId, role, expiresInSeconds } : { organizationId, role, expiresInSeconds, email };
  const answer = await call(getToken, `${basePath}/organizations/invitations/create`, "POST", body);
  if (answer === null || answer.status !== 200) return fail(failureOf(answer));
  const created = parseCreatedInvitation(answer.body);
  return created === null ? fail("refused") : { ok: true, value: created };
}

/** POST /organizations/invitations/revoke with { organizationId, invitationId }. */
export function revokeInvitation(getToken: GetToken, basePath: string, organizationId: string, invitationId: string): Promise<OrganizationResult<null>> {
  return done(getToken, `${basePath}/organizations/invitations/revoke`, { organizationId, invitationId });
}

/** What an invitation link says before it is accepted: the organisation's name and the role key. */
export interface InvitationPreview {
  readonly organizationName: string;
  readonly role: string;
}

/** POST /invitations/preview with { token }, no session needed. The token goes in the body only. */
export async function previewInvitation(basePath: string, token: string): Promise<OrganizationResult<InvitationPreview>> {
  let answer: Answer | null;
  try {
    const response = await fetch(`${basePath}/invitations/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      credentials: "same-origin",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    answer = { status: response.status, body };
  } catch {
    answer = null;
  }
  if (answer === null || answer.status !== 200) return fail(failureOf(answer));
  const body = isRecord(answer.body) ? answer.body : {};
  return isText(body.organizationName) && isText(body.role) ? { ok: true, value: Object.freeze({ organizationName: body.organizationName, role: body.role }) } : fail("refused");
}

/** POST /invitations/accept with { token }: joins with the invitation's role. The token goes in the body only. */
export async function acceptInvitation(getToken: GetToken, basePath: string, token: string): Promise<OrganizationResult<CreatedOrganization>> {
  const answer = await call(getToken, `${basePath}/invitations/accept`, "POST", { token });
  if (answer === null || answer.status !== 200) return fail(failureOf(answer));
  const organization = isRecord(answer.body) ? parseProfile(answer.body.organization) : null;
  const role = isRecord(answer.body) ? answer.body.role : undefined;
  return organization !== null && isText(role) ? { ok: true, value: Object.freeze({ organization, role }) } : fail("refused");
}
