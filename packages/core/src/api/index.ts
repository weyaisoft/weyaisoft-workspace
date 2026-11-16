// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0022 REQ-0023 REQ-0024 REQ-0025 REQ-0068 ARC-0005 ARC-0013 ARC-0036 IMP-0014
// The server API (ARC-0013): the object server code calls as auth.api to read, list, ban, unban, revoke, edit metadata
// and delete users. Each method is one storage operation through the adapter, so its effect is atomic and the hooks
// run inside it; an error a hook throws is not caught and reaches the caller with nothing written. Refusals the
// operation commits or answers (not_found, already_ended and the like) are returned as outcomes, never thrown;
// a wrong argument is a TypeError from the operation. revokeSession revokes a live session as `admin` and answers
// already_ended, writing nothing, for one that had already ended (revoked, expired, or its user banned, deleted or
// revoked-all); revokeSession,
// revokeAllSessions, banUser and deleteUser are flag-first (ARC-0036), and deleteUser asks for no reverification,
// because server code is trusted. No HTTP route calls these methods (REQ-0022).
//
// The organisation methods (ARC-0086) act as the app: they check no organisation role, but the last-manager rule
// holds in the operation as for anyone (ARC-0082). They need the validated config, passed as createAuthApi's second
// argument, for the roles, and organizations.enabled set; without either they refuse with a TypeError naming the setting.
// createInvitation makes the token and its link here (newInvitationLink), passes storage only the token's hash, and
// returns the link once to its caller, who delivers it; it runs no onInvitationCreated (review 14 section 13 ruling 1).
// revokeInvitation deletes an invitation (ARC-0084).
//
// removeSecondFactor (ARC-0119) removes a user's second factor as an administrator would, with no actor: every session
// of the user ends with credential_removed, second_factor_removed is recorded, and, when the validated config is given
// and email.sender is set, the administrator's wording of the second_factor_removed notice is queued for the user's
// email account. It checks no reverification, because server code is trusted, and works whether or not
// secondFactor.enabled is on, so a factor left behind after turning it off can still be removed.
//
// setUsername (ARC-0140, review 18 section 12 point 9) sets, changes or removes (null) a user's username for the app's
// own screens: what it is given is lower-cased and must pass the username rule's characters, but not the reserved list,
// since it is the app's own code. It uses the self-service route's check-and-write operation, so a name another user
// holds is `taken` and the old name is free at once; it takes no bucket, asks for no reverification, and records
// username_changed with no actor. A user with no email account cannot be given a name (`no_email_account`), since a
// username is a second name for that account's password. It works whether or not usernames.enabled is on.
//
// The metadata types: AuthApiUser, which the server API returns, carries publicMetadata and privateMetadata; PublicUser,
// the user type for the React package, carries publicMetadata only, so privateMetadata is not reachable from it
// (REQ-0068). An app passes its two metadata shapes once, as the type arguments of createAuthApi.

import { isValidatedConfig, type AuthConfig } from "../config/validate.js";
import { organizationPolicy } from "../config/organizations.js";
import { LIST_USERS_PAGE_LIMIT } from "../storage/flows/admin.js";
import { isUsername, normalizeUsername } from "../storage/username-rule.js";
import { DEFAULT_INVITATION_EXPIRY_SECONDS, ORGANIZATIONS_PAGE_LIMIT } from "../storage/flows/organizations.js";
import type {
  AddMemberOutcome,
  BanUserOutcome,
  DeleteOrganizationOutcome,
  DeleteUserStartOutcome,
  Metadata,
  RemoveMemberOutcome,
  RemoveSecondFactorOutcome,
  RevokeAllSessionsOutcome,
  RevokeSessionOutcome,
  SetMemberRoleOutcome,
  SetMetadataOutcome,
  Storage,
  UnbanUserOutcome,
} from "../storage/index.js";
import type { OrganizationPolicy, OrganizationView, RevokeInvitationOutcome } from "../storage/operations.js";
import { newInvitationLink } from "./invitation.js";
import { toAuthApiUser, type AuthApiUser } from "./user.js";

export { LIST_USERS_PAGE_LIMIT };
export { toAuthApiUser, type AuthApiUser } from "./user.js";

/**
 * A user as the React package sees them: the fields GET /me returns (ARC-0022), with publicMetadata typed by the app
 * and no privateMetadata.
 */
export interface PublicUser<PublicMeta extends Metadata = Metadata> {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly createdAt: number;
  readonly publicMetadata: PublicMeta;
}

/** One page of listUsers. `nextCursor` is null when no user follows. */
export interface AuthUserPage<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata> {
  readonly users: readonly AuthApiUser<PublicMeta, PrivateMeta>[];
  readonly nextCursor: string | null;
}

/** listUsers' options: `cursor` is the `nextCursor` of the page before (none or null for the first page). */
export interface ListUsersOptions {
  readonly cursor?: string | null;
  /** 1 to LIST_USERS_PAGE_LIMIT; LIST_USERS_PAGE_LIMIT when left out. */
  readonly limit?: number;
}

/** An organisation as the server API returns it: both metadata objects. Times are milliseconds since the epoch. */
export interface AuthApiOrganization {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly imageUrl: string | null;
  /** The user who created it; kept after that user leaves or is deleted. */
  readonly createdBy: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** The number of its memberships. */
  readonly memberCount: number;
  readonly publicMetadata: Metadata;
  readonly privateMetadata: Metadata;
}

/** One member of an organisation as listMembers returns it, with the user's name and picture. */
export interface AuthApiMembership {
  readonly organizationId: string;
  readonly userId: string;
  /** A key of organizations.roles when it was written; a role no longer there holds no permissions. */
  readonly role: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

/** createOrganization's input: the profile and the user who becomes its first member, with organizations.creatorRole. */
export interface CreateOrganizationInput {
  /** 1 to 64 characters with no control character. */
  readonly name: string;
  /** 1 to 40 characters, each a-z, 0-9 or -; unique. */
  readonly slug: string;
  /** An https URL of at most 2,048 characters, or null; null when left out. */
  readonly imageUrl?: string | null;
  /** An existing user who is neither banned nor deleted. */
  readonly createdBy: string;
}

/** updateOrganization's changes: one or more of the profile fields, under createOrganization's rules. */
export interface UpdateOrganizationInput {
  readonly name?: string;
  readonly slug?: string;
  readonly imageUrl?: string | null;
}

export type CreateOrganizationResult =
  | { readonly outcome: "created"; readonly organization: AuthApiOrganization }
  | { readonly outcome: "slug_taken" }
  | { readonly outcome: "user_not_found" };

export type UpdateOrganizationResult =
  | { readonly outcome: "updated"; readonly organization: AuthApiOrganization }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "slug_taken" };

/** One page of organisations. `nextCursor` is null when none follows. */
export interface AuthOrganizationPage {
  readonly organizations: readonly AuthApiOrganization[];
  readonly nextCursor: string | null;
}

/** One page of an organisation's members, oldest first; `nextCursor` is null when none follows. */
export type ListMembersResult =
  | { readonly outcome: "page"; readonly members: readonly AuthApiMembership[]; readonly nextCursor: string | null }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "invalid_cursor" };

/**
 * An invitation as the server API returns it: never its token or its hash. `invitedBy` is the user it is from; times are
 * milliseconds since the epoch.
 */
export interface AuthApiInvitation {
  readonly id: string;
  readonly organizationId: string;
  readonly role: string;
  readonly invitedBy: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

/** createInvitation's input. */
export interface CreateInvitationInput {
  readonly organizationId: string;
  /** A key of organizations.roles. */
  readonly role: string;
  /** The existing user, neither banned nor deleted, the invitation is from; it is checked for no role. */
  readonly invitedBy: string;
  /** A whole number from 1 to 2,592,000 (30 days); 604,800 (7 days) when left out. */
  readonly expiresInSeconds?: number;
}

/**
 * createInvitation's answer. `created` carries the link, {organizations.invitationUrl}?evo_invitation={token}, returned
 * here once and kept nowhere: storage holds only the token's hash. Treat it as a secret until it is accepted.
 */
export type CreateInvitationResult =
  | { readonly outcome: "created"; readonly invitation: AuthApiInvitation; readonly url: string }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "unknown_role" }
  | { readonly outcome: "user_not_found" };

/**
 * setUsername's answer. `set` (a first name), `changed`, `removed` or `unchanged` (nothing to do) carry the name the
 * user now holds, or null. `invalid` is a name that fails the username rule's characters, `taken` one another user
 * holds, `no_email_account` a set for a user with no email account, and `not_found` a missing or deleted user; none of
 * these writes anything.
 */
export type SetUsernameResult =
  | { readonly outcome: "set" | "changed" | "removed" | "unchanged"; readonly username: string | null }
  | { readonly outcome: "invalid" }
  | { readonly outcome: "taken" }
  | { readonly outcome: "no_email_account" }
  | { readonly outcome: "not_found" };

/** listOrganizations' options, as listUsers': `limit` from 1 to 100. */
export interface ListOrganizationsOptions {
  readonly cursor?: string | null;
  readonly limit?: number;
}

export interface AuthApi<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata> {
  /** The user, or null when no user has that id. */
  getUser(userId: string): Promise<AuthApiUser<PublicMeta, PrivateMeta> | null>;
  /** One page of users in creation order. */
  listUsers(options?: ListUsersOptions): Promise<AuthUserPage<PublicMeta, PrivateMeta>>;
  /** Ends every session of the user at once and refuses their sessions until unbanUser. */
  banUser(userId: string): Promise<BanUserOutcome>;
  /** Lifts a ban; sessions from before the ban stay ended. */
  unbanUser(userId: string): Promise<UnbanUserOutcome>;
  /**
   * Revokes one live session, reason admin: `revoked`. A session that had already ended is `already_ended`, with
   * nothing written; no such session is `not_found`.
   */
  revokeSession(sessionId: string): Promise<RevokeSessionOutcome>;
  /** Ends every session of the user that exists now. */
  revokeAllSessions(userId: string): Promise<RevokeAllSessionsOutcome>;
  /** Replaces publicMetadata with `metadata`. */
  setPublicMetadata(userId: string, metadata: PublicMeta): Promise<SetMetadataOutcome>;
  /** Replaces privateMetadata with `metadata`. */
  setPrivateMetadata(userId: string, metadata: PrivateMeta): Promise<SetMetadataOutcome>;
  /** Starts deleting the user: access ends at once and the rows are removed in batches. No reverification. */
  deleteUser(userId: string): Promise<DeleteUserStartOutcome>;
  /**
   * Removes the user's second factor, as an administrator does, and ends every session of the user: `removed`; a
   * missing or deleted user, or one with no second factor, is `not_found` with nothing written.
   */
  removeSecondFactor(userId: string): Promise<Extract<RemoveSecondFactorOutcome, { readonly outcome: "removed" | "not_found" }>>;
  /**
   * Sets, changes or removes (null) the user's username, lower-casing it first: the username rule applies, the reserved
   * list does not, and no reverification or bucket is involved. Records username_changed with no actor.
   */
  setUsername(userId: string, username: string | null): Promise<SetUsernameResult>;
  /**
   * Creates an organisation for any user, whatever organizations.creation says, with createdBy as its first member in
   * organizations.creatorRole. A slug already taken is `slug_taken`.
   */
  createOrganization(input: CreateOrganizationInput): Promise<CreateOrganizationResult>;
  /** The organisation, or null when none has that id. */
  getOrganization(organizationId: string): Promise<AuthApiOrganization | null>;
  /** One page of organisations in creation order. */
  listOrganizations(options?: ListOrganizationsOptions): Promise<AuthOrganizationPage>;
  /** Changes the name, slug or image. */
  updateOrganization(organizationId: string, changes: UpdateOrganizationInput): Promise<UpdateOrganizationResult>;
  /** Deletes the organisation at once; its memberships and invitations are removed in batches. */
  deleteOrganization(organizationId: string): Promise<DeleteOrganizationOutcome>;
  /** Adds an existing user with a role from organizations.roles. */
  addMember(organizationId: string, userId: string, role: string): Promise<AddMemberOutcome>;
  /** Changes a member's role; refused as `last_manager` when it would leave no member who can manage members. */
  setMemberRole(organizationId: string, userId: string, role: string): Promise<SetMemberRoleOutcome>;
  /** Removes a member; refused as `last_manager` when it would leave no member who can manage members. */
  removeMember(organizationId: string, userId: string): Promise<RemoveMemberOutcome>;
  /** One page of the organisation's members, oldest first; `cursor` is the nextCursor of the page before. */
  listMembers(organizationId: string, options?: { readonly cursor?: string | null }): Promise<ListMembersResult>;
  /** Replaces the organisation's publicMetadata. */
  setOrganizationPublicMetadata(organizationId: string, metadata: Metadata): Promise<SetMetadataOutcome>;
  /** Replaces the organisation's privateMetadata. */
  setOrganizationPrivateMetadata(organizationId: string, metadata: Metadata): Promise<SetMetadataOutcome>;
  /**
   * Creates an invitation to the organisation with a role, from `invitedBy`, and returns its link once, to deliver as
   * the caller likes; no role is checked. Storage receives only the token's hash, and onInvitationCreated does not run.
   */
  createInvitation(input: CreateInvitationInput): Promise<CreateInvitationResult>;
  /** Revokes an open invitation of the organisation; `not_found` for no such organisation or invitation of it. */
  revokeInvitation(organizationId: string, invitationId: string): Promise<{ readonly outcome: "revoked" } | { readonly outcome: "not_found" }>;
}

/** The storage operations the server API calls; any adapter's Storage has them. */
export type AuthApiStorage = Pick<
  Storage,
  | "getUser"
  | "listUsers"
  | "banUser"
  | "unbanUser"
  | "revokeSession"
  | "revokeAllSessions"
  | "setPublicMetadata"
  | "setPrivateMetadata"
  | "deleteUserStart"
  | "removeSecondFactor"
  | "changeUsername"
  | "createOrganization"
  | "getOrganization"
  | "listOrganizations"
  | "updateOrganization"
  | "deleteOrganization"
  | "addMember"
  | "setMemberRole"
  | "removeMember"
  | "listMembers"
  | "setOrganizationPublicMetadata"
  | "setOrganizationPrivateMetadata"
  | "createInvitation"
  | "revokeInvitation"
>;

const STORAGE_OPERATIONS = Object.freeze([
  "getUser",
  "listUsers",
  "banUser",
  "unbanUser",
  "revokeSession",
  "revokeAllSessions",
  "setPublicMetadata",
  "setPrivateMetadata",
  "deleteUserStart",
  "removeSecondFactor",
  "changeUsername",
  "createOrganization",
  "getOrganization",
  "listOrganizations",
  "updateOrganization",
  "deleteOrganization",
  "addMember",
  "setMemberRole",
  "removeMember",
  "listMembers",
  "setOrganizationPublicMetadata",
  "setOrganizationPrivateMetadata",
  "createInvitation",
  "revokeInvitation",
] as const satisfies readonly (keyof AuthApiStorage)[]);

const APP = Object.freeze({ kind: "app" } as const);

const LIST_OPTION_KEYS: ReadonlySet<string | symbol> = new Set(["cursor", "limit"]);

/** Reads a list method's options once into locals: an object holding only cursor and limit, or nothing. */
function listOptions(options: unknown, caller = "listUsers", defaultLimit = LIST_USERS_PAGE_LIMIT): { cursor: string | null; limit: number } {
  if (options === undefined) return { cursor: null, limit: defaultLimit };
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError(`${caller}: options must be an object holding cursor and limit, or left out`);
  }
  for (const key of Reflect.ownKeys(options)) {
    if (!LIST_OPTION_KEYS.has(key)) throw new TypeError(`${caller}: options may hold only cursor and limit`);
  }
  const { cursor, limit } = options as ListUsersOptions;
  return { cursor: cursor ?? null, limit: limit ?? defaultLimit };
}

/** listMembers' options: an object holding only cursor, or nothing. */
function memberListCursor(options: unknown): string | null {
  if (options === undefined) return null;
  if (options === null || typeof options !== "object" || Array.isArray(options) || Reflect.ownKeys(options).some((key) => key !== "cursor")) {
    throw new TypeError("listMembers: options must be an object holding only cursor, or left out");
  }
  return (options as { readonly cursor?: string | null }).cursor ?? null;
}

/** createOrganization's input read once: exactly name, slug, createdBy and an optional imageUrl. */
function createInput(input: unknown): { name: string; slug: string; imageUrl: string | null; createdBy: string } {
  const rule = "createOrganization: input must be an object holding name, slug, createdBy and optionally imageUrl";
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError(rule);
  for (const key of Reflect.ownKeys(input)) if (key !== "name" && key !== "slug" && key !== "imageUrl" && key !== "createdBy") throw new TypeError(rule);
  const { name, slug, imageUrl, createdBy } = input as CreateOrganizationInput;
  return { name, slug, imageUrl: imageUrl ?? null, createdBy };
}

/** createInvitation's input read once: exactly organizationId, role, invitedBy and an optional expiresInSeconds. */
function invitationInput(input: unknown): { organizationId: string; role: string; invitedBy: string; expiresInSeconds: number } {
  const rule = "createInvitation: input must be an object holding organizationId, role, invitedBy and optionally expiresInSeconds";
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError(rule);
  for (const key of Reflect.ownKeys(input)) {
    if (key !== "organizationId" && key !== "role" && key !== "invitedBy" && key !== "expiresInSeconds") throw new TypeError(rule);
  }
  const { organizationId, role, invitedBy, expiresInSeconds } = input as CreateInvitationInput;
  return { organizationId, role, invitedBy, expiresInSeconds: expiresInSeconds ?? DEFAULT_INVITATION_EXPIRY_SECONDS };
}

/** The organisation view as the server API returns it; the operations give the server API privateMetadata. */
function toAuthApiOrganization(view: OrganizationView): AuthApiOrganization {
  return {
    id: view.id,
    name: view.name,
    slug: view.slug,
    imageUrl: view.imageUrl,
    createdBy: view.createdBy,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    memberCount: view.memberCount,
    publicMetadata: view.publicMetadata,
    privateMetadata: view.privateMetadata ?? {},
  };
}

/**
 * Makes the server API over a storage adapter. `storage` must have every operation of AuthApiStorage as a function;
 * anything else is a TypeError naming the missing operation, thrown here at start-up. `config`, the object
 * validateConfig returned, is needed only by the organisation methods.
 */
export function createAuthApi<PublicMeta extends Metadata = Metadata, PrivateMeta extends Metadata = Metadata>(
  storage: AuthApiStorage,
  config?: AuthConfig,
): AuthApi<PublicMeta, PrivateMeta> {
  if (storage === null || typeof storage !== "object") throw new TypeError("createAuthApi: storage must be a storage adapter");
  for (const name of STORAGE_OPERATIONS) {
    if (typeof storage[name] !== "function") throw new TypeError(`createAuthApi: storage has no ${name} operation`);
  }
  if (config !== undefined && !isValidatedConfig(config)) throw new TypeError("createAuthApi: config must be the object validateConfig returns, or left out");

  let policy: OrganizationPolicy | undefined;
  /** The organisation policy, made on first use; refused without the config or while organisations are off. */
  function organizations(caller: string): OrganizationPolicy {
    if (config === undefined) throw new TypeError(`${caller}: pass the validated config as createAuthApi's second argument to use organisations`);
    if (!config.organizations.enabled) throw new TypeError(`${caller}: organisations are off; set organizations.enabled to true`);
    policy ??= organizationPolicy(config);
    return policy;
  }

  return Object.freeze({
    async getUser(userId: string) {
      const row = await storage.getUser(userId);
      return row === null ? null : toAuthApiUser<PublicMeta, PrivateMeta>(row);
    },
    async listUsers(options?: ListUsersOptions) {
      const { cursor, limit } = listOptions(options);
      const page = await storage.listUsers(cursor, limit);
      return { users: page.users.map((row) => toAuthApiUser<PublicMeta, PrivateMeta>(row)), nextCursor: page.nextCursor };
    },
    banUser: (userId: string) => storage.banUser(userId),
    unbanUser: (userId: string) => storage.unbanUser(userId),
    revokeSession: (sessionId: string) => storage.revokeSession(sessionId, "admin"),
    revokeAllSessions: (userId: string) => storage.revokeAllSessions(userId),
    setPublicMetadata: (userId: string, metadata: PublicMeta) => storage.setPublicMetadata(userId, metadata),
    setPrivateMetadata: (userId: string, metadata: PrivateMeta) => storage.setPrivateMetadata(userId, metadata),
    deleteUser: (userId: string) => storage.deleteUserStart(userId),
    async removeSecondFactor(userId: string) {
      // A notice only with the config to say a sender is set; with no actor, the command line's and server code's removal.
      const removed = await storage.removeSecondFactor({ userId, actorUserId: null }, config !== undefined && config.email.sender !== null);
      if (removed.outcome === "removed" || removed.outcome === "not_found") return removed;
      throw new Error("removeSecondFactor: the operation answered an outcome the server API never gets");
    },
    async setUsername(userId: string, username: string | null): Promise<SetUsernameResult> {
      if (username !== null && typeof username !== "string") throw new TypeError("setUsername: username must be a string or null");
      const wanted = username === null ? null : normalizeUsername(username);
      // The rule's characters only: the reserved list is for people's own choices, and this is the app's code.
      if (wanted !== null && !isUsername(wanted)) return { outcome: "invalid" };
      const changed = await storage.changeUsername({ userId, actorUserId: null }, wanted);
      switch (changed.outcome) {
        case "set":
        case "changed":
        case "removed":
        case "unchanged":
          return { outcome: changed.outcome, username: changed.username };
        case "taken":
        case "no_email_account":
        case "not_found":
          return { outcome: changed.outcome };
        default:
          throw new Error("setUsername: the operation answered an outcome the server API never gets");
      }
    },
    async createOrganization(input: CreateOrganizationInput): Promise<CreateOrganizationResult> {
      const rules = organizations("createOrganization");
      const { createdBy, ...profile } = createInput(input);
      const result = await storage.createOrganization(APP, createdBy, profile, rules);
      if (result.outcome === "created") return { outcome: "created", organization: toAuthApiOrganization(result.organization) };
      // An app's creation is never not_allowed or rate_limited: those are the member's rules.
      if (result.outcome === "slug_taken" || result.outcome === "user_not_found") return result;
      throw new Error("createOrganization: the operation answered an outcome the server API never gets");
    },
    async getOrganization(organizationId: string) {
      const result = await storage.getOrganization(APP, organizationId, organizations("getOrganization"));
      return result.outcome === "found" ? toAuthApiOrganization(result.organization) : null;
    },
    async listOrganizations(options?: ListOrganizationsOptions) {
      organizations("listOrganizations");
      const { cursor, limit } = listOptions(options, "listOrganizations", ORGANIZATIONS_PAGE_LIMIT);
      const page = await storage.listOrganizations(cursor, limit);
      return { organizations: page.organizations.map(toAuthApiOrganization), nextCursor: page.nextCursor };
    },
    async updateOrganization(organizationId: string, changes: UpdateOrganizationInput): Promise<UpdateOrganizationResult> {
      const result = await storage.updateOrganization(APP, organizationId, changes, organizations("updateOrganization"));
      if (result.outcome === "updated") return { outcome: "updated", organization: toAuthApiOrganization(result.organization) };
      if (result.outcome === "forbidden") throw new Error("updateOrganization: the operation answered an outcome the server API never gets");
      return result;
    },
    deleteOrganization: async (organizationId: string) => storage.deleteOrganization(APP, organizationId, organizations("deleteOrganization")),
    addMember: async (organizationId: string, userId: string, role: string) => storage.addMember(APP, organizationId, userId, role, organizations("addMember")),
    setMemberRole: async (organizationId: string, userId: string, role: string) =>
      storage.setMemberRole(APP, organizationId, userId, role, organizations("setMemberRole")),
    removeMember: async (organizationId: string, userId: string) => storage.removeMember(APP, organizationId, userId, organizations("removeMember")),
    async listMembers(organizationId: string, options?: { readonly cursor?: string | null }): Promise<ListMembersResult> {
      const rules = organizations("listMembers");
      const result = await storage.listMembers(APP, organizationId, memberListCursor(options), rules);
      if (result.outcome === "forbidden") throw new Error("listMembers: the operation answered an outcome the server API never gets");
      if (result.outcome !== "page") return result;
      return {
        outcome: "page",
        members: result.members.map((entry) => ({ organizationId, ...entry })),
        nextCursor: result.nextCursor,
      };
    },
    setOrganizationPublicMetadata: async (organizationId: string, metadata: Metadata) => {
      organizations("setOrganizationPublicMetadata");
      return storage.setOrganizationPublicMetadata(organizationId, metadata);
    },
    setOrganizationPrivateMetadata: async (organizationId: string, metadata: Metadata) => {
      organizations("setOrganizationPrivateMetadata");
      return storage.setOrganizationPrivateMetadata(organizationId, metadata);
    },
    async createInvitation(input: CreateInvitationInput): Promise<CreateInvitationResult> {
      const rules = organizations("createInvitation");
      const given = invitationInput(input);
      const link = await newInvitationLink((config as AuthConfig).organizations.invitationUrl as string);
      const result = await storage.createInvitation(APP, { ...given, tokenHash: link.tokenHash }, rules);
      if (result.outcome === "created") {
        const { id, role, invitedBy, createdAt, expiresAt } = result.invitation;
        return { outcome: "created", invitation: { id, organizationId: given.organizationId, role, invitedBy, createdAt, expiresAt }, url: link.url };
      }
      if (result.outcome === "forbidden") throw new Error("createInvitation: the operation answered an outcome the server API never gets");
      return result;
    },
    async revokeInvitation(organizationId: string, invitationId: string) {
      const result: RevokeInvitationOutcome = await storage.revokeInvitation(APP, organizationId, invitationId, organizations("revokeInvitation"));
      if (result.outcome === "forbidden") throw new Error("revokeInvitation: the operation answered an outcome the server API never gets");
      return result;
    },
  });
}
