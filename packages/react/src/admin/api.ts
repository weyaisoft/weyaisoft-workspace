// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0091 REQ-0098 REQ-0102 ARC-0046 ARC-0047 IMP-0062
// How AdminPanel calls the admin routes (ARC-0046, ARC-0047). Each request takes its access token from getToken() for
// itself, through the hooks' authedRequest, and drops it when the call ends: the token goes only in the Authorization
// header, never in an address, state, storage, a log or an error. The panel decides nothing: the server refuses, and the
// panel reads the answer. Each body is read field by field into the shapes below, so only the fields the panel shows are
// kept, and only in component state (REQ-0102); a body that does not have the documented shape is a failed load.

import { type GetToken, authedRequest, isRecord } from "../hooks/request.js";

/** What one admin request came to. */
export type Outcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  /** 404: on a read of the list or the site's events, the routes are not available to this caller. */
  | { readonly kind: "not-found" }
  | { readonly kind: "reverify" }
  | { readonly kind: "rate-limited" }
  | { readonly kind: "unavailable" }
  /** Any other answer, a body without the documented shape, or no answer at all. */
  | { readonly kind: "failed" }
  /** getToken gave no token: nobody is signed in. */
  | { readonly kind: "signed-out" };

export type SearchBy = "id" | "login" | "email" | "username";

export interface ListUser {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly createdAt: number;
  readonly bannedAt: number | null;
  readonly login: string | null;
  readonly providers: readonly string[];
  readonly isAdmin: boolean;
  /** undefined when the response carries no email field; null when it says the user has none. */
  readonly email: string | null | undefined;
  /** The user's username (ARC-0139); null when they hold none, undefined from an older server that sends none. */
  readonly username: string | null | undefined;
}

export interface UsersPage {
  readonly users: readonly ListUser[];
  readonly nextCursor: string | null;
}

export interface DetailAccount {
  readonly provider: string;
  readonly login: string;
  readonly linkedAt: number;
  /** undefined when the response carries no email field; null when the account has none. */
  readonly email: string | null | undefined;
  readonly emailVerified: boolean | undefined;
  /** The email account only: whether it has a password, and whether that password is turned off. Never a hash. */
  readonly passwordSet?: boolean;
  readonly passwordDisabled?: boolean;
}

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/** One of the user's passkeys, as GET /admin/user lists them while passkeys are on. */
export interface AdminPasskey {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly lastUsedAt: number | null;
  readonly synced: boolean;
}

export interface UserDetail {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly createdAt: number;
  readonly bannedAt: number | null;
  readonly publicMetadata: { readonly [key: string]: Json };
  readonly accounts: readonly DetailAccount[];
  readonly isAdmin: boolean;
  /** The user's passkeys; undefined when the answer carries none, because the server has passkeys off. */
  readonly passkeys: readonly AdminPasskey[] | undefined;
  /** The user's organisations and role in each; undefined when the answer carries none, because organisations are off. */
  readonly memberships: readonly AdminMembership[] | undefined;
  /** The user's two-step sign-in (ARC-0122); undefined from an older server that sends none. */
  readonly secondFactor: AdminSecondFactor | undefined;
  /** The user's username (ARC-0139); null when they hold none, undefined from an older server that sends none. */
  readonly username: string | null | undefined;
}

/** Whether the user has an authenticator, how many backup codes are left and, with one, since when. */
export interface AdminSecondFactor {
  readonly authenticator: boolean;
  readonly backupCodesRemaining: number;
  readonly enabledAt: number | undefined;
}

/** One of a user's organisations, as GET /admin/user lists them while organisations are on. */
export interface AdminMembership {
  readonly organizationId: string;
  readonly name: string;
  readonly slug: string;
  readonly imageUrl: string | null;
  readonly role: string;
}

/** One organisation as GET /admin/organizations lists it. */
export interface AdminOrganization {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly imageUrl: string | null;
  readonly createdAt: number;
  readonly memberCount: number;
}

export interface OrganizationsPage {
  readonly organizations: readonly AdminOrganization[];
  readonly nextCursor: string | null;
}

export interface AdminMember {
  readonly userId: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly role: string;
  readonly createdAt: number;
}

/** An open invitation: never its token or its hash. */
export interface AdminInvitation {
  readonly id: string;
  readonly role: string;
  readonly invitedBy: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

/** GET /admin/organization: the organisation with its public metadata, every member, and its open invitations. */
export interface AdminOrganizationDetail {
  readonly organization: AdminOrganization & { readonly createdBy: string; readonly updatedAt: number; readonly publicMetadata: { readonly [key: string]: Json } };
  readonly members: readonly AdminMember[];
  readonly invitations: readonly AdminInvitation[];
  readonly invitationsTruncated: boolean;
}

/** An invitation just created, with its link, which is shown once. */
export interface AdminCreatedInvitation {
  readonly invitation: AdminInvitation;
  readonly url: string;
}

/** A refusal the screens tell apart: 400 invalid_request with a reason such as last_manager or already_member. */
export interface Refusal {
  readonly kind: "refused";
  readonly reason: string;
}

export type MemberWrite = "add" | "role" | "remove";

export interface AdminSession {
  readonly sessionId: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly userAgent: string;
}

export interface SessionList {
  readonly sessions: readonly AdminSession[];
  readonly truncated: boolean;
}

export interface AdminEvent {
  readonly type: string;
  readonly at: number;
  readonly userId: string | undefined;
  readonly sessionId: string | undefined;
  readonly reason: string | undefined;
  readonly actorUserId: string | undefined;
}

export interface EventName {
  readonly displayName: string;
  readonly login: string | undefined;
}

export interface EventsPage {
  readonly events: readonly AdminEvent[];
  readonly names: ReadonlyMap<string, EventName>;
  readonly nextCursor: string | null;
}

/** A write on one user behind a confirmation; second-factor/remove posts to /admin/user/second-factor/remove. */
/** Each user write by its path under /admin/user/; "username" is the username's clear (ARC-0139). */
export type WriteAction = "ban" | "unban" | "delete" | "second-factor/remove" | "username";

// ---- field readers: each returns undefined for a value of the wrong type ---------------------------------------------

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const time = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const nullable = <T>(value: unknown, read: (value: unknown) => T | undefined): T | null | undefined => (value === null ? null : read(value));

function json(value: unknown, depth = 0): Json | undefined {
  if (depth > 32) return undefined;
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (Array.isArray(value)) {
    const items = value.map((item) => json(item, depth + 1));
    return items.includes(undefined) ? undefined : (items as Json[]);
  }
  if (isRecord(value)) {
    const out: Record<string, Json> = {};
    for (const [key, item] of Object.entries(value)) {
      const read = json(item, depth + 1);
      if (read === undefined) return undefined;
      out[key] = read;
    }
    return out;
  }
  return undefined;
}

/** A list of entries, each read by `read`; undefined when the value is not an array or any entry fails. */
function list<T>(value: unknown, read: (entry: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: T[] = [];
  for (const entry of value) {
    const item = read(entry);
    if (item === undefined) return undefined;
    out.push(item);
  }
  return out;
}

function listUser(entry: unknown): ListUser | undefined {
  if (!isRecord(entry)) return undefined;
  const id = str(entry.id);
  const displayName = str(entry.displayName);
  const avatarUrl = nullable(entry.avatarUrl, str);
  const createdAt = time(entry.createdAt);
  const bannedAt = nullable(entry.bannedAt, time);
  const login = entry.login === undefined ? null : str(entry.login);
  const providers = list(entry.providers, str);
  const isAdmin = typeof entry.isAdmin === "boolean" ? entry.isAdmin : undefined;
  const email = entry.email === undefined ? undefined : nullable(entry.email, str);
  const username = entry.username === undefined ? undefined : nullable(entry.username, str);
  if (id === undefined || displayName === undefined || avatarUrl === undefined || createdAt === undefined || bannedAt === undefined) return undefined;
  if (login === undefined || providers === undefined || isAdmin === undefined) return undefined;
  if (entry.email !== undefined && email === undefined) return undefined;
  if (entry.username !== undefined && username === undefined) return undefined;
  return { id, displayName, avatarUrl, createdAt, bannedAt, login, providers: [...new Set(providers)], isAdmin, email, username };
}

function readUsers(body: unknown): UsersPage | undefined {
  if (!isRecord(body)) return undefined;
  const users = list(body.users, listUser);
  if (users === undefined) return undefined;
  const nextCursor = body.nextCursor === undefined ? null : nullable(body.nextCursor, str);
  if (nextCursor === undefined) return undefined;
  return { users, nextCursor };
}

function account(entry: unknown): DetailAccount | undefined {
  if (!isRecord(entry)) return undefined;
  const provider = str(entry.provider);
  const login = str(entry.login);
  const linkedAt = time(entry.linkedAt);
  const email = entry.email === undefined ? undefined : nullable(entry.email, str);
  const emailVerified = entry.emailVerified === undefined ? undefined : typeof entry.emailVerified === "boolean" ? entry.emailVerified : null;
  if (provider === undefined || login === undefined || linkedAt === undefined) return undefined;
  if ((entry.email !== undefined && email === undefined) || emailVerified === null) return undefined;
  const { passwordSet, passwordDisabled } = entry;
  if ((passwordSet !== undefined && typeof passwordSet !== "boolean") || (passwordDisabled !== undefined && typeof passwordDisabled !== "boolean")) return undefined;
  return {
    provider,
    login,
    linkedAt,
    email,
    emailVerified,
    ...(passwordSet === undefined ? {} : { passwordSet }),
    ...(passwordDisabled === undefined ? {} : { passwordDisabled }),
  };
}

function passkey(entry: unknown): AdminPasskey | undefined {
  if (!isRecord(entry)) return undefined;
  const id = str(entry.id);
  const name = str(entry.name);
  const createdAt = time(entry.createdAt);
  const lastUsedAt = nullable(entry.lastUsedAt, time);
  const synced = typeof entry.synced === "boolean" ? entry.synced : undefined;
  if (id === undefined || name === undefined || createdAt === undefined || lastUsedAt === undefined || synced === undefined) return undefined;
  return { id, name, createdAt, lastUsedAt, synced };
}

function membership(entry: unknown): AdminMembership | undefined {
  if (!isRecord(entry)) return undefined;
  const organizationId = str(entry.organizationId);
  const name = str(entry.name);
  const slug = str(entry.slug);
  const imageUrl = nullable(entry.imageUrl, str);
  const role = str(entry.role);
  if (organizationId === undefined || name === undefined || slug === undefined || imageUrl === undefined || role === undefined) return undefined;
  return { organizationId, name, slug, imageUrl, role };
}

function secondFactorOf(value: unknown): AdminSecondFactor | undefined {
  if (!isRecord(value) || typeof value.authenticator !== "boolean") return undefined;
  const left = value.backupCodesRemaining;
  if (typeof left !== "number" || !Number.isSafeInteger(left) || left < 0) return undefined;
  return { authenticator: value.authenticator, backupCodesRemaining: left, enabledAt: time(value.enabledAt) };
}

function readDetail(body: unknown): UserDetail | undefined {
  if (!isRecord(body) || !isRecord(body.user) || typeof body.isAdmin !== "boolean") return undefined;
  const user = body.user;
  const id = str(user.id);
  const displayName = str(user.displayName);
  const avatarUrl = nullable(user.avatarUrl, str);
  const createdAt = time(user.createdAt);
  const bannedAt = nullable(user.bannedAt, time);
  const metadata = json(user.publicMetadata);
  const accounts = list(body.accounts, account);
  const passkeys = body.passkeys === undefined ? undefined : list(body.passkeys, passkey);
  if (body.passkeys !== undefined && passkeys === undefined) return undefined;
  const memberships = body.memberships === undefined ? undefined : list(body.memberships, membership);
  if (body.memberships !== undefined && memberships === undefined) return undefined;
  if (id === undefined || displayName === undefined || avatarUrl === undefined || createdAt === undefined || bannedAt === undefined) return undefined;
  if (metadata === undefined || metadata === null || typeof metadata !== "object" || Array.isArray(metadata) || accounts === undefined) return undefined;
  const secondFactor = body.secondFactor === undefined ? undefined : secondFactorOf(body.secondFactor);
  if (body.secondFactor !== undefined && secondFactor === undefined) return undefined;
  const username = user.username === undefined ? undefined : nullable(user.username, str);
  if (user.username !== undefined && username === undefined) return undefined;
  return { id, displayName, avatarUrl, createdAt, bannedAt, publicMetadata: metadata as { readonly [key: string]: Json }, accounts, isAdmin: body.isAdmin, passkeys, memberships, secondFactor, username };
}

function session(entry: unknown): AdminSession | undefined {
  if (!isRecord(entry)) return undefined;
  const sessionId = str(entry.sessionId);
  const createdAt = time(entry.createdAt);
  const expiresAt = time(entry.expiresAt);
  const userAgent = str(entry.userAgent);
  if (sessionId === undefined || createdAt === undefined || expiresAt === undefined || userAgent === undefined) return undefined;
  return { sessionId, createdAt, expiresAt, userAgent };
}

function readSessions(body: unknown): SessionList | undefined {
  if (!isRecord(body)) return undefined;
  const sessions = list(body.sessions, session);
  return sessions === undefined ? undefined : { sessions, truncated: body.truncated === true };
}

const optionalText = (value: unknown): string | undefined | null => (value === undefined ? undefined : (str(value) ?? null));

function event(entry: unknown): AdminEvent | undefined {
  if (!isRecord(entry)) return undefined;
  const type = str(entry.type);
  const at = time(entry.at);
  const userId = optionalText(entry.userId);
  const sessionId = optionalText(entry.sessionId);
  const reason = optionalText(entry.reason);
  const actorUserId = optionalText(entry.actorUserId);
  if (type === undefined || at === undefined || userId === null || sessionId === null || reason === null || actorUserId === null) return undefined;
  return { type, at, userId, sessionId, reason, actorUserId };
}

function readEvents(body: unknown): EventsPage | undefined {
  if (!isRecord(body) || !isRecord(body.users)) return undefined;
  const events = list(body.events, event);
  const nextCursor = body.nextCursor === undefined ? null : nullable(body.nextCursor, str);
  if (events === undefined || nextCursor === undefined) return undefined;
  const names = new Map<string, EventName>();
  for (const [id, entry] of Object.entries(body.users)) {
    if (!isRecord(entry)) return undefined;
    const displayName = str(entry.displayName);
    const login = optionalText(entry.login);
    if (displayName === undefined || login === null) return undefined;
    names.set(id, { displayName, login });
  }
  return { events, names, nextCursor };
}

const readDone = (body: unknown): true | undefined => (isRecord(body) && body.done === true ? true : undefined);

function organizationEntry(entry: unknown): AdminOrganization | undefined {
  if (!isRecord(entry)) return undefined;
  const id = str(entry.id);
  const name = str(entry.name);
  const slug = str(entry.slug);
  const imageUrl = nullable(entry.imageUrl, str);
  const createdAt = time(entry.createdAt);
  const memberCount = time(entry.memberCount);
  if (id === undefined || name === undefined || slug === undefined || imageUrl === undefined || createdAt === undefined || memberCount === undefined) return undefined;
  return { id, name, slug, imageUrl, createdAt, memberCount };
}

function readOrganizations(body: unknown): OrganizationsPage | undefined {
  if (!isRecord(body)) return undefined;
  const organizations = list(body.organizations, organizationEntry);
  const nextCursor = nullable(body.nextCursor, str);
  if (organizations === undefined || nextCursor === undefined) return undefined;
  return { organizations, nextCursor };
}

function member(entry: unknown): AdminMember | undefined {
  if (!isRecord(entry)) return undefined;
  const userId = str(entry.userId);
  const displayName = str(entry.displayName);
  const avatarUrl = nullable(entry.avatarUrl, str);
  const role = str(entry.role);
  const createdAt = time(entry.createdAt);
  if (userId === undefined || displayName === undefined || avatarUrl === undefined || role === undefined || createdAt === undefined) return undefined;
  return { userId, displayName, avatarUrl, role, createdAt };
}

function invitation(entry: unknown): AdminInvitation | undefined {
  if (!isRecord(entry)) return undefined;
  const id = str(entry.id);
  const role = str(entry.role);
  const invitedBy = str(entry.invitedBy);
  const createdAt = time(entry.createdAt);
  const expiresAt = time(entry.expiresAt);
  if (id === undefined || role === undefined || invitedBy === undefined || createdAt === undefined || expiresAt === undefined) return undefined;
  return { id, role, invitedBy, createdAt, expiresAt };
}

/** One page of GET /admin/organization: the organisation, a page of members and the open invitations. */
interface OrganizationPage {
  readonly detail: AdminOrganizationDetail;
  readonly nextCursor: string | null;
}

function readOrganization(body: unknown): OrganizationPage | undefined {
  if (!isRecord(body) || !isRecord(body.organization)) return undefined;
  const entry = organizationEntry(body.organization);
  const createdBy = str(body.organization.createdBy);
  const updatedAt = time(body.organization.updatedAt);
  const metadata = json(body.organization.publicMetadata);
  const members = list(body.members, member);
  const nextCursor = nullable(body.nextCursor, str);
  const invitations = list(body.invitations, invitation);
  if (entry === undefined || createdBy === undefined || updatedAt === undefined || members === undefined || nextCursor === undefined || invitations === undefined) return undefined;
  if (metadata === undefined || metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) return undefined;
  const organization = { ...entry, createdBy, updatedAt, publicMetadata: metadata as { readonly [key: string]: Json } };
  return { detail: { organization, members, invitations, invitationsTruncated: body.invitationsTruncated === true }, nextCursor };
}

function readCreated(body: unknown): AdminCreatedInvitation | undefined {
  if (!isRecord(body)) return undefined;
  const made = invitation(body.invitation);
  const url = str(body.url);
  if (made === undefined || url === undefined) return undefined;
  try {
    const { protocol } = new URL(url);
    if (protocol !== "https:" && protocol !== "http:") return undefined;
  } catch {
    return undefined;
  }
  return { invitation: made, url };
}

// ---- requests ----------------------------------------------------------------------------------------------------------

type Answer = Awaited<ReturnType<typeof authedRequest>>;

async function send(getToken: GetToken, url: string, method: "GET" | "POST", json?: string, signal?: AbortSignal): Promise<Answer | undefined> {
  try {
    return await authedRequest(getToken, url, method, json, signal);
  } catch {
    return undefined;
  }
}

async function call<T>(getToken: GetToken, url: string, method: "GET" | "POST", read: (body: unknown) => T | undefined, json?: string): Promise<Outcome<T>> {
  return outcomeOf(await send(getToken, url, method, json), read);
}

/** What an answer comes to: undefined is no answer at all, null is no token. */
function outcomeOf<T>(answer: Answer | undefined, read: (body: unknown) => T | undefined): Outcome<T> {
  if (answer === undefined) return { kind: "failed" };
  if (answer === null) return { kind: "signed-out" };
  const code = isRecord(answer.body) ? answer.body.error : undefined;
  if (answer.status === 200) {
    const value = read(answer.body);
    return value === undefined ? { kind: "failed" } : { kind: "ok", value };
  }
  if (answer.status === 404) return { kind: "not-found" };
  if (answer.status === 403 && code === "reverification_required") return { kind: "reverify" };
  if (answer.status === 429) return { kind: "rate-limited" };
  if (answer.status === 503) return { kind: "unavailable" };
  return { kind: "failed" };
}

/** A 400 invalid_request with a reason is a refusal the screens tell apart; anything else is an ordinary outcome. */
function refusalOr<T>(answer: Answer | undefined, read: (body: unknown) => T | undefined): Outcome<T> | Refusal {
  if (answer !== undefined && answer !== null && answer.status === 400 && isRecord(answer.body) && answer.body.error === "invalid_request" && typeof answer.body.reason === "string") {
    return { kind: "refused", reason: answer.body.reason };
  }
  return outcomeOf(answer, read);
}

function query(path: string, params: Readonly<Record<string, string | null | undefined>>): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value !== null && value !== undefined) search.append(name, value);
  const text = search.toString();
  return text === "" ? path : `${path}?${text}`;
}

/** The admin routes under basePath, each answering an Outcome. */
export interface AdminApi {
  /** A search by login or email pages with its own nextCursor, as the list does; `signal` cancels the request. */
  users(input: { readonly search: string | null; readonly searchBy: SearchBy; readonly banned: boolean; readonly cursor: string | null }, signal?: AbortSignal): Promise<Outcome<UsersPage>>;
  user(userId: string): Promise<Outcome<UserDetail>>;
  sessions(userId: string): Promise<Outcome<SessionList>>;
  events(userId: string | null, cursor: string | null): Promise<Outcome<EventsPage>>;
  write(action: WriteAction, userId: string): Promise<Outcome<true>>;
  revoke(userId: string, sessionId: string): Promise<Outcome<true>>;
  revokeAll(userId: string): Promise<Outcome<true>>;
  /**
   * POST /admin/user/passkeys/remove. "last-method" is the server's refusal (400) of the user's last way to sign in,
   * which the admin cannot remove either (review 14 section 8).
   */
  removePasskey(userId: string, passkeyId: string): Promise<Outcome<true> | { readonly kind: "last-method" }>;
  organizations(cursor: string | null): Promise<Outcome<OrganizationsPage>>;
  /** GET /admin/organization, page after page until every member is read. */
  organization(organizationId: string): Promise<Outcome<AdminOrganizationDetail>>;
  /** POST /admin/organization/members/add, /role or /remove. */
  member(write: MemberWrite, organizationId: string, userId: string, role?: string): Promise<Outcome<true> | Refusal>;
  deleteOrganization(organizationId: string): Promise<Outcome<true>>;
  createInvitation(organizationId: string, role: string, expiresInSeconds: number, email?: string): Promise<Outcome<AdminCreatedInvitation> | Refusal>;
  revokeInvitation(organizationId: string, invitationId: string): Promise<Outcome<true>>;
}

export function adminApi(getToken: GetToken, basePath: string): AdminApi {
  const base = `${basePath}/admin`;
  return {
    users: async ({ search, searchBy, banned, cursor }, signal) =>
      outcomeOf(await send(getToken, query(`${base}/users`, search === null ? { banned: banned ? "1" : null, cursor } : { search, searchBy, banned: banned ? "1" : null, cursor }), "GET", undefined, signal), readUsers),
    user: (userId) => call(getToken, query(`${base}/user`, { userId }), "GET", readDetail),
    sessions: (userId) => call(getToken, query(`${base}/user/sessions`, { userId }), "GET", readSessions),
    events: (userId, cursor) => call(getToken, query(`${base}/events`, { userId, cursor }), "GET", readEvents),
    write: (action, userId) => call(getToken, `${base}/user/${action}`, "POST", readDone, JSON.stringify({ userId })),
    revoke: (userId, sessionId) => call(getToken, `${base}/sessions/revoke`, "POST", readDone, JSON.stringify({ userId, sessionId })),
    revokeAll: (userId) => call(getToken, `${base}/sessions/revoke-all`, "POST", readDone, JSON.stringify({ userId })),
    removePasskey: async (userId, passkeyId) => {
      const answer = await send(getToken, `${base}/user/passkeys/remove`, "POST", JSON.stringify({ userId, passkeyId }));
      if (answer !== undefined && answer !== null && answer.status === 400) return { kind: "last-method" };
      return outcomeOf(answer, readDone);
    },
    organizations: (cursor) => call(getToken, query(`${base}/organizations`, { cursor }), "GET", readOrganizations),
    organization: async (organizationId) => {
      let members: AdminMember[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page: Outcome<OrganizationPage> = await call(getToken, query(`${base}/organization`, { organizationId, cursor }), "GET", readOrganization);
        if (page.kind !== "ok") return page;
        members = [...members, ...page.value.detail.members];
        if (page.value.nextCursor === null) return { kind: "ok", value: { ...page.value.detail, members } };
        cursor = page.value.nextCursor;
      }
    },
    member: async (write, organizationId, userId, role) =>
      refusalOr(await send(getToken, `${base}/organization/members/${write}`, "POST", JSON.stringify(write === "remove" ? { organizationId, userId } : { organizationId, userId, role })), readDone),
    deleteOrganization: (organizationId) => call(getToken, `${base}/organization/delete`, "POST", readDone, JSON.stringify({ organizationId })),
    createInvitation: async (organizationId, role, expiresInSeconds, email) =>
      refusalOr(
        await send(
          getToken,
          `${base}/organization/invitations/create`,
          "POST",
          JSON.stringify(email === undefined ? { organizationId, role, expiresInSeconds } : { organizationId, role, expiresInSeconds, email }),
        ),
        readCreated,
      ),
    revokeInvitation: (organizationId, invitationId) => call(getToken, `${base}/organization/invitations/revoke`, "POST", readDone, JSON.stringify({ organizationId, invitationId })),
  };
}
