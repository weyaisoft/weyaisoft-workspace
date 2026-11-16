// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 REQ-0068 ARC-0005 IMP-0008
// The named operations of ARC-0005 with their arguments and outcomes. Each one is atomic and serializable, reads the
// time from the transaction and takes no time argument, and returns an outcome instead of throwing for a refusal that
// must commit (a reuse revocation, for one). `Operations` is the type of a flow function, which takes the
// transaction first; `Storage` is what an adapter exposes, the same operations without it.

import type { AccountFields, AuthEventType, EmailChallengePurpose, FirstFactor, Metadata, OrganizationDoc, RevokeReason, SessionDoc, UserDoc } from "./records.js";
import type { RateLimitSetting, Transaction } from "./transaction.js";
import type { VerifiedCandidate } from "./verified-candidate.js";

/** A provider account: the pair a sign-in and a reverification identify an account by, never an email. */
export interface ProviderAccount {
  readonly provider: string;
  readonly providerUserId: string;
}

/** What the provider told the callback about the person signing in. */
export interface SignInProfile extends ProviderAccount {
  readonly login: string;
  /**
   * The provider's name, bounded; the empty string when the profile carries no name of its own. Then a new user's
   * name is the login and an existing user's stored name is kept: data a provider leaves out never overwrites data it
   * sent before (Apple sends the name only on the first sign-in).
   */
  readonly displayName: string;
  readonly avatarUrl: string | null;
  /** Display data only, already bounded by the callback; absent when the provider gave none it kept. */
  readonly email?: string;
  /** True only when the provider gave the boolean true for this email; absent reads as false. */
  readonly emailVerified?: boolean;
}

/** The session named in uat with the candidates the route handler verified (ARC-0032), for sign-in to replace. */
export interface ReplacedSession {
  readonly sessionId: string;
  readonly candidates: readonly VerifiedCandidate[];
}

/**
 * An auth event as a flow gives it to recordEvent; `at` and `expiresAt` are set by the writer from the time and the
 * retention setting. It has no sessionId: an event that names a session is written with its session row. `provider`
 * and `providerUserId` name the provider account of an account_linked or account_unlinked event, and only those.
 */
export interface AuthEventInput {
  readonly type: AuthEventType;
  readonly userId?: string;
  readonly reason?: RevokeReason;
  readonly provider?: string;
  readonly providerUserId?: string;
  /** The organisation of an organisation event (ORGANIZATION_EVENT_TYPES), and only those. */
  readonly organizationId?: string;
}

/** A session as a signed-in user may see it: no nonce hash, no revocation detail. */
export interface SessionSummary {
  readonly sessionId: string;
  readonly createdAt: number;
  readonly lastActiveAt: number;
  readonly lastVerifiedAt?: number | undefined;
  readonly expiresAt: number;
  readonly userAgent: string;
}

/** A user as /me shows them: publicMetadata only, never privateMetadata (REQ-0068). */
export interface SelfUser {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly createdAt: number;
  readonly publicMetadata: Metadata;
  /**
   * The user handle a person made by passkey sign-up has (ARC-0127), present only then: the add-passkey options send it
   * as WebAuthn's user.id. /me does not show it.
   */
  readonly passkeyUserHandle?: string;
  /** The user's username (ARC-0135), present only while they hold one; /me shows it, or null. */
  readonly username?: string;
}

/**
 * One linked account as /me lists it: four members of the accounts record. providerUserId names the account to unlink
 * (ARC-0048); no email and no lowercase search form. An email account alone also says whether it has a password, when a
 * person last set it (null without one) and whether it is turned off (review 15 section 5, the five points found while
 * the screens of gap 1 were drawn, point 2); never the hash or the failure count.
 */
export type SelfAccount = Readonly<Pick<AccountFields, "provider" | "providerUserId" | "login" | "linkedAt">> & {
  readonly passwordSet?: boolean;
  readonly passwordChangedAt?: number | null;
  readonly passwordDisabled?: boolean;
};

/**
 * What the signing pipeline needs after a commit (ARC-0034 step 2): the session id and generation the new token
 * carries, and the claim inputs (user id, name, picture) with the session's expiry for each cookie's Max-Age.
 * Field names and types are those of the session and user records; `expiresAt` is milliseconds since the epoch.
 * `createdAt` is the session row's createdAt in milliseconds since the epoch: the sign-in time, which uat carries
 * in whole seconds, unchanged for the life of the session. `organization` is the session's active organisation as the
 * same operation read it from storage (ARC-0083): its id and slug and the member's role key, or null when the session
 * has none or the user is no longer a member of it. `verifiedAt` is the session row's lastVerifiedAt as the same
 * operation read it (ARC-0121), which the token carries as vat; null or absent for a session never verified, which every
 * sign-in's new session is.
 */
export interface IssuedSession<Generation extends number = number> {
  readonly sessionId: string;
  readonly generation: Generation;
  readonly userId: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly expiresAt: number;
  readonly createdAt: number;
  readonly organization: { readonly id: string; readonly slug: string; readonly role: string } | null;
  readonly verifiedAt?: number | null;
}

/**
 * What a first factor's sign-in gives for the pending challenge it may make instead of a session (ARC-0116): the
 * challenge id, 16 random bytes as 22 base64url characters, and the base64url SHA-256 of the cookie's 32-byte binding,
 * both made by the caller before the operation because a flow never makes a random value or hashes; and the redirect the
 * first factor was heading to, checked by checkRedirectTarget, or null for a JSON first factor. The operation uses it
 * only when a second step applies, and refuses to run without it when one does.
 */
export interface PendingSlot {
  readonly challengeId: string;
  readonly bindingHash: string;
  readonly redirect: string | null;
}

/** The second step a pending challenge asks for: a way to pass it, or setting up an authenticator (ARC-0117). */
export type SecondStep = "verify" | "set_up";

/** The ways to pass a second step (ARC-0117). */
export type SecondFactorMethod = "authenticator" | "backup_code" | "passkey";

/**
 * A pending challenge as the first factor's answer and GET /signin/second-factor show it, built by one function for both
 * (review 16 section 15 point 3). `methods` lists the ways open to the user now: authenticator and backup_code with a
 * confirmed authenticator, passkey while passkeys are on and the user has one; for set_up it is ["authenticator"].
 * `email` is the address of the user's email account, or null; `login` the login of the user's first provider account
 * that has one, or null; with `displayName` they make the account label and the otpauth label. Nothing here is a secret,
 * a binding or a hash.
 */
export interface PendingSignIn {
  readonly challengeId: string;
  readonly userId: string;
  readonly firstFactor: FirstFactor;
  readonly step: SecondStep;
  readonly methods: readonly SecondFactorMethod[];
  readonly expiresAt: number;
  readonly email: string | null;
  readonly displayName: string;
  readonly login: string | null;
}

export type CompleteSignInOutcome =
  | ({ readonly outcome: "signed_in" } & IssuedSession<0>)
  | { readonly outcome: "second_factor"; readonly pending: PendingSignIn }
  | { readonly outcome: "user_refused" }
  | { readonly outcome: "session_exists" }
  | { readonly outcome: "rate_limited"; readonly retryAfterSeconds: number };

export type ExchangeRefreshOutcome =
  | ({ readonly outcome: "rotated" } & IssuedSession)
  | ({ readonly outcome: "grace" } & IssuedSession)
  | { readonly outcome: "reuse" }
  | { readonly outcome: "invalid_refresh" }
  | { readonly outcome: "session_ended" }
  | { readonly outcome: "rate_limited"; readonly retryAfterSeconds: number };

export type SignOutOutcome = { readonly outcome: "signed_out" } | { readonly outcome: "reuse" } | { readonly outcome: "no_match" };

export type ReverifyStartOutcome = { readonly outcome: "accepted" } | { readonly outcome: "reuse" } | { readonly outcome: "refused" };

export type ReverifyOutcome = { readonly outcome: "reverified" } | { readonly outcome: "refused" };

/**
 * linkAccount's answer (ARC-0048). `linked`: the account row was inserted for the session's user. `unchanged`: the user
 * already holds this account, so nothing was written. `refused`: anything else, with nothing written.
 */
export type LinkAccountOutcome = { readonly outcome: "linked" } | { readonly outcome: "unchanged" } | { readonly outcome: "refused" };

/**
 * unlinkAccount's answer (ARC-0048). `unlinked`: the row is deleted. `not_found`: no such account, or another user's.
 * `last_account`: it is the user's only account, so nothing was written.
 */
export type UnlinkAccountOutcome =
  | { readonly outcome: "unlinked" }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "last_account" };

/**
 * `revoked`: the session was live and is now revoked. `already_ended`: the session was not live (revoked, expired, or
 * its user banned, deleted or revoked-all), so nothing was written; `userId` is the session's owner. `not_found`: no
 * session row has that id.
 */
export type RevokeSessionOutcome =
  | { readonly outcome: "revoked" }
  | { readonly outcome: "already_ended"; readonly userId: string }
  | { readonly outcome: "not_found" };

export type RevokeAllSessionsOutcome = { readonly outcome: "revoked" } | { readonly outcome: "not_found" };

export type BanUserOutcome = { readonly outcome: "banned" } | { readonly outcome: "not_found" };

export type UnbanUserOutcome = { readonly outcome: "unbanned" } | { readonly outcome: "not_found" };

export type SetMetadataOutcome = { readonly outcome: "updated" } | { readonly outcome: "not_found" };

export type DeleteUserStartOutcome =
  | { readonly outcome: "started" }
  | { readonly outcome: "already_deleted" }
  | { readonly outcome: "not_found" };

/** `more` means rows remain for this user, so another batch is due. */
export type CleanupBatchOutcome = { readonly outcome: "done"; readonly deleted: number } | { readonly outcome: "more"; readonly deleted: number };

/** `more` means expired rows remain, so the sweep has scheduled its successor. */
export type SweepOutcome = { readonly outcome: "swept"; readonly deleted: number; readonly more: boolean };

export type HitRateLimitOutcome =
  | { readonly outcome: "allowed"; readonly count: number }
  | { readonly outcome: "rate_limited"; readonly retryAfterSeconds: number };

export type RecordEventOutcome = { readonly outcome: "recorded" };

export type UserPage = { readonly users: readonly UserDoc[]; readonly nextCursor: string | null };

export type GetSelfOutcome =
  | {
      readonly outcome: "found";
      readonly user: SelfUser;
      readonly accounts: readonly SelfAccount[];
      readonly session: SessionSummary;
      readonly secondFactor: SecondFactorView;
    }
  | { readonly outcome: "not_live" };

/**
 * What a read shows of a user's second factor (ARC-0122, review 16 section 13 points 13 and 22, section 15 point 7):
 * whether a confirmed authenticator exists, how many backup codes are left (0 with none) and, only while there is one,
 * enabledAt, when it was first confirmed. Never the secret, its sealed form, a code or a hash.
 */
export interface SecondFactorView {
  readonly authenticator: boolean;
  readonly backupCodesRemaining: number;
  readonly enabledAt?: number;
}

/**
 * listSessions' answer. `found` lists at most the 100 most recently created live sessions of the caller's user, newest
 * first, from at most the 1,000 most recently created rows. `truncated` means the list may be incomplete: true when the
 * read returned 1,000 rows (more may exist) or when more than 100 live sessions were found among the rows read; false
 * otherwise, including for exactly 100 live sessions among fewer than 1,000 rows. `currentSessionId` is the caller's own
 * session whether or not it is among the sessions listed.
 */
export type ListSessionsOutcome =
  | {
      readonly outcome: "found";
      readonly currentSessionId: string;
      readonly sessions: readonly SessionSummary[];
      readonly truncated: boolean;
    }
  | { readonly outcome: "not_live" };

/**
 * `live` with the owner and the row; `not_live` for a missing session and a non-live one, with `userId` the owner when
 * a row exists, so a caller can tell its own ended session from anyone else's in the same read. The owner is for that
 * comparison only: no route returns or logs it.
 */
export type CheckSessionOutcome =
  | { readonly outcome: "live"; readonly userId: string; readonly session: SessionDoc }
  | { readonly outcome: "not_live"; readonly userId?: string };

/** One entry of the admin's user list (ARC-0045): allow-listed fields only. */
export interface AdminUserEntry {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  /** The user's email, display data only (ARC-0044); absent when the user has none. */
  readonly email?: string;
  readonly createdAt: number;
  readonly bannedAt: number | null;
  /** The primary account's login: the earliest-linked account's; absent with no account or an empty login. */
  readonly login?: string;
  /** The distinct provider ids of the user's accounts, in linking order. */
  readonly providers: readonly string[];
  /** The user's username (ARC-0139), or null when they hold none; carried whether or not usernames are on. */
  readonly username: string | null;
}

/**
 * adminListUsers' input: a search or null, the banned filter, and a page cursor or null. A search names the one field
 * it matches, `by`, and its text: the stored user id exactly, the start of an account's login or email in any letter
 * case (review 14 section 15.2), or the start of the user's username in any letter case (ARC-0139). A search by login,
 * email or username pages with the nextCursor of its own last page.
 */
export interface AdminListUsersInput {
  readonly search: { readonly by: "id" | "login" | "email" | "username"; readonly text: string } | null;
  readonly banned: boolean;
  readonly cursor: string | null;
}

/** `page` for the plain or banned list, `search` for a search, `invalid_cursor` for a cursor this code did not write. */
export type AdminListUsersOutcome =
  | { readonly outcome: "page"; readonly users: readonly AdminUserEntry[]; readonly nextCursor: string | null }
  | { readonly outcome: "search"; readonly users: readonly AdminUserEntry[]; readonly nextCursor: string | null }
  | { readonly outcome: "invalid_cursor" };

/**
 * The admin's view of one user: the server API's view without privateMetadata, and the linked accounts, each with its
 * display email (absent when it has none) and emailVerified (true only for a stored true).
 */
export interface AdminUserView {
  readonly user: {
    readonly id: string;
    readonly displayName: string;
    readonly avatarUrl: string | null;
    readonly email?: string;
    readonly createdAt: number;
    readonly bannedAt: number | null;
    readonly publicMetadata: Metadata;
    /** The user's username (ARC-0139), or null when they hold none; carried whether or not usernames are on. */
    readonly username: string | null;
  };
  readonly accounts: readonly (Readonly<Pick<AccountFields, "provider" | "login" | "linkedAt">> & {
    readonly email?: string;
    readonly emailVerified: boolean;
    /**
     * Whether the account has a password (ARC-0102), on an email account only: a provider account has no password, so
     * it carries neither member (review 15 section 5, the twelve readings, point 11). Never the hash.
     */
    readonly passwordSet?: boolean;
    /** Whether that password is turned off after 100 failed sign-ins in a row, until a reset by email; email accounts only. */
    readonly passwordDisabled?: boolean;
  })[];
  /** The user's second factor as GET /me shows it (ARC-0122), enabledAt included, and nothing else of it. */
  readonly secondFactor: SecondFactorView;
}

/** One live session as the admin sees it. */
export interface AdminSessionEntry {
  readonly sessionId: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly userAgent: string;
}

export interface AdminSessionList {
  readonly sessions: readonly AdminSessionEntry[];
  readonly truncated: boolean;
}

/** adminListEvents' input: one user's events, or the site's with userId null, and a page cursor or null. */
export interface AdminListEventsInput {
  readonly userId: string | null;
  readonly cursor: string | null;
}

/** One event as the admin sees it; each optional member is present only when the row has it. */
export interface AdminEventEntry {
  readonly type: AuthEventType;
  readonly at: number;
  readonly userId?: string;
  readonly sessionId?: string;
  readonly reason?: RevokeReason;
  readonly actorUserId?: string;
  readonly provider?: string;
  readonly providerUserId?: string;
}

/** A name on an events page: the user's id, displayName and the primary account's login when there is one. */
export interface AdminEventUser {
  readonly userId: string;
  readonly displayName: string;
  readonly login?: string;
}

export type AdminListEventsOutcome =
  | {
      readonly outcome: "page";
      readonly events: readonly AdminEventEntry[];
      readonly users: readonly AdminEventUser[];
      readonly nextCursor: string | null;
    }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "invalid_cursor" };

/**
 * What an authorize request binds a hub code to (ARC-0052): the SHA-256 of the code in base64url, made by the caller,
 * because a flow never hashes, and the client id, the exact redirect_uri, the PKCE challenge and the nonce, each
 * already checked by the hub's route.
 */
export interface AuthCodeGrant {
  readonly codeHash: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly nonce: string;
}

/**
 * issueAuthCode's answer. `issued`: the row was written for the session's user; `authTime` is the later of the
 * session's createdAt and lastVerifiedAt and `expiresAt` the issue time plus 60 seconds, both in milliseconds since the
 * epoch. `reuse`: a superseded refresh token was presented, so the session was revoked and no code was written.
 * `refused`: no live session matched, and nothing was written.
 */
export type IssueAuthCodeOutcome =
  | { readonly outcome: "issued"; readonly userId: string; readonly authTime: number; readonly expiresAt: number }
  | { readonly outcome: "reuse" }
  | { readonly outcome: "refused" };

/**
 * The hub user's claims a redeemed code carries (ARC-0053): the user's displayName and avatarUrl, the primary account's
 * login (the earliest linked; absent with no account or an empty login), the user's username (absent when they hold
 * none), and the user's email with the primary account's emailVerified, both absent when the user has no email. A flow
 * reads no config: the hub's token route puts the username in place of the login only while usernames.enabled is on.
 */
export interface AuthCodeUser {
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly login?: string;
  readonly username?: string;
  readonly email?: string;
  readonly emailVerified?: boolean;
}

/**
 * redeemAuthCode's answer. `redeemed` carries the fields the code was bound to, the user it was issued for and the
 * user's claims, for the caller to compare and mint from. `refused` is the one answer for an unknown, already redeemed
 * or expired code and for a code whose user is gone, banned or deleted, so none can be told apart.
 */
export type RedeemAuthCodeOutcome =
  | {
      readonly outcome: "redeemed";
      readonly clientId: string;
      readonly redirectUri: string;
      readonly codeChallenge: string;
      readonly nonce: string;
      readonly userId: string;
      readonly authTime: number;
      readonly user: AuthCodeUser;
    }
  | { readonly outcome: "refused" };

/**
 * What a registration the route verified gives addPasskey (ARC-0076, ARC-0077): the credential id in base64url and its
 * SHA-256 in base64url, made by the caller because a flow never hashes; the COSE public key in base64url and its
 * algorithm (-7 or -257); the signature counter; the transports the browser gave; the two backup flags; and the name
 * the user confirmed (isPasskeyName).
 */
export interface PasskeyRegistration {
  readonly credentialId: string;
  readonly credentialIdHash: string;
  readonly publicKey: string;
  readonly algorithm: number;
  readonly signCount: number;
  readonly transports: readonly string[];
  readonly backupEligible: boolean;
  readonly backedUp: boolean;
  readonly name: string;
}

/**
 * What an assertion the route verified gives passkeySignIn and reverifyWithPasskey (ARC-0077): the SHA-256 of the
 * credential id in base64url, the counter and the two backup flags the authenticator returned, and the user handle it
 * returned, as text, or null when it returned none. Verification checked the signature against the key that
 * getPasskeyByCredentialHash read for the same hash.
 */
export interface PasskeyAssertion {
  readonly credentialIdHash: string;
  readonly signCount: number;
  readonly backupEligible: boolean;
  readonly backedUp: boolean;
  readonly userHandle: string | null;
}

/**
 * One of a user's passkeys as listPasskeys gives it: the row's id, by which it is renamed or removed; the credential id
 * and transports, which the ceremony options list (excludeCredentials, allowCredentials); the name, the times and the
 * two backup flags. No public key, hash or counter.
 */
export interface PasskeyEntry {
  readonly id: string;
  readonly credentialId: string;
  readonly transports: readonly string[];
  readonly name: string;
  readonly createdAt: number;
  readonly lastUsedAt?: number;
  readonly backupEligible: boolean;
  readonly backedUp: boolean;
}

/** The stored key an assertion is verified against (ARC-0077): the COSE public key in base64url and its algorithm. */
export interface PasskeyKey {
  readonly publicKey: string;
  readonly algorithm: number;
}

/**
 * addPasskey's answer. `added`: the row is stored for the session's user, with its id. `too_many`: the user already
 * holds 20 passkeys. `refused`: anything else: no live session, a banned or deleted user, no recent reverification, or
 * a credential already stored for any user. Neither refusal writes anything.
 */
export type AddPasskeyOutcome =
  | { readonly outcome: "added"; readonly id: string }
  | { readonly outcome: "too_many" }
  | { readonly outcome: "refused" };

/**
 * passkeySignIn's answer. `signed_in` as completeSignIn gives it. `refused`: no passkey has that hash, the user handle is
 * missing or names another user, or the user is missing, banned or deleted. `counter_regressed`: the stored counter is
 * non-zero and the returned one, 0 included, is not greater. `session_exists`: the new session id is taken. Nothing is written for any but `signed_in`.
 * A route answers `refused` and `counter_regressed` with the same generic refusal.
 */
export type PasskeySignInOutcome =
  | ({ readonly outcome: "signed_in" } & IssuedSession<0>)
  | { readonly outcome: "refused" }
  | { readonly outcome: "counter_regressed" }
  | { readonly outcome: "session_exists" };

/** reverifyWithPasskey's answer; `refused` and `counter_regressed` write nothing. */
export type ReverifyWithPasskeyOutcome =
  | { readonly outcome: "reverified" }
  | { readonly outcome: "refused" }
  | { readonly outcome: "counter_regressed" };

/** renamePasskey's answer. `not_found`: no such passkey, another user's, or a missing or deleted user. */
export type RenamePasskeyOutcome = { readonly outcome: "renamed" } | { readonly outcome: "not_found" };

/**
 * Who removes a passkey. The user's own route passes the caller's session and reverification.maxAgeSeconds: the
 * session must be live and its lastVerifiedAt within that window. An admin route passes the user's id and the admin's
 * id, written on the event as the actor (ARC-0045); it needs no reverification.
 */
export type PasskeyRemover =
  | { readonly sessionId: string; readonly maxAgeSeconds: number }
  | { readonly userId: string; readonly actorUserId: string };

/**
 * removePasskey's answer. `removed`: the row is deleted. `not_found`: no such passkey, another user's, or a missing or
 * deleted user. `last_method`: it is the user's last way to sign in, no account and no other passkey remaining.
 * `refused`: the user's own removal without a live session or a recent reverification. Only `removed` writes.
 */
export type RemovePasskeyOutcome =
  | { readonly outcome: "removed" }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "last_method" }
  | { readonly outcome: "refused" };

/**
 * The organisation settings an organisation operation decides by (ARC-0082), built from the validated config by the
 * caller, because the flows read no config: `roles` maps each role key of organizations.roles to the permissions it
 * holds; `creatorRole`, `creation` and `adminUserIds` are organizations.creatorRole, organizations.creation and
 * admins.userIds; `createLimit` is rateLimits.organization_create.
 */
export interface OrganizationPolicy {
  readonly roles: { readonly [role: string]: readonly string[] };
  readonly creatorRole: string;
  readonly creation: "anyone" | "admins";
  readonly adminUserIds: readonly string[];
  readonly createLimit: RateLimitSetting;
}

/**
 * Who calls an organisation operation (ARC-0082, ARC-0086). `member`: a signed-in user, by the id a route got from the
 * caller's verified session; the operation checks from storage that the user is a live member whose role holds the
 * permission the action needs. `admin`: an app admin, whom the admin route already checked against admins.userIds and
 * who must also be in the policy's adminUserIds; no organisation role is checked and the admin is written on the event
 * as actorUserId. `app`: the server API, which acts
 * as the app and checks no role. The last-manager rule holds for all three.
 */
export type OrganizationActor =
  | { readonly kind: "member"; readonly userId: string }
  | { readonly kind: "admin"; readonly userId: string }
  | { readonly kind: "app" };

/** An organisation's profile as createOrganization takes it: isOrganizationName, isOrganizationSlug, isOrganizationImageUrl. */
export interface OrganizationInput {
  readonly name: string;
  readonly slug: string;
  readonly imageUrl: string | null;
}

/** updateOrganization's changes: one or more of the three profile fields, under createOrganization's rules. */
export interface OrganizationChanges {
  readonly name?: string;
  readonly slug?: string;
  readonly imageUrl?: string | null;
}

/**
 * An organisation as an operation answers it. `privateMetadata` is present only for the server API (actor `app`, and
 * listOrganizations); a member and an admin never see it, as with users (REQ-0068).
 */
export interface OrganizationView {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly imageUrl: string | null;
  readonly createdBy: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** The number of its memberships (review 14 section 12 ruling 3). */
  readonly memberCount: number;
  readonly publicMetadata: Metadata;
  readonly privateMetadata?: Metadata;
}

/**
 * One membership as getMembership answers it: the role as stored and the permissions the policy gives it now, empty for
 * a role no longer in organizations.roles.
 */
export interface MembershipView {
  readonly organizationId: string;
  readonly userId: string;
  readonly role: string;
  readonly permissions: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** One member as listMembers answers it: the membership and the user's name and picture. */
export interface MemberEntry {
  readonly userId: string;
  readonly role: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

/** One of the caller's organisations as listMyOrganizations answers it, with the caller's role and its permissions. */
export interface MyOrganizationEntry {
  readonly organization: OrganizationView;
  readonly role: string;
  readonly permissions: readonly string[];
}

/** One organisation as the admin's list shows it: the profile fields and the member count, no metadata. */
export interface AdminOrganizationEntry {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly imageUrl: string | null;
  readonly createdAt: number;
  readonly memberCount: number;
}

/**
 * createOrganization's answer. `created`: the row and the creator's membership with creatorRole are written. `slug_taken`:
 * another organisation has the slug. `user_not_found`: the creator is missing, banned or deleted. `not_allowed`: a
 * member's creation while organizations.creation is "admins" and the member is not in admins.userIds. `rate_limited`: the
 * member's organization_create bucket is full. Only `created` writes.
 */
export type CreateOrganizationOutcome =
  | { readonly outcome: "created"; readonly organization: OrganizationView }
  | { readonly outcome: "slug_taken" }
  | { readonly outcome: "user_not_found" }
  | { readonly outcome: "not_allowed" }
  | { readonly outcome: "rate_limited"; readonly retryAfterSeconds: number };

/** `not_found`: no such organisation, or a member's call from someone who is not a live member of it. */
export type GetOrganizationOutcome = { readonly outcome: "found"; readonly organization: OrganizationView } | { readonly outcome: "not_found" };

/** `forbidden`: a member whose role lacks the permission the action needs. */
export type UpdateOrganizationOutcome =
  | { readonly outcome: "updated"; readonly organization: OrganizationView }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "forbidden" }
  | { readonly outcome: "slug_taken" };

export type DeleteOrganizationOutcome = { readonly outcome: "deleted" } | { readonly outcome: "not_found" } | { readonly outcome: "forbidden" };

/** `user_not_found`: the user to add is missing, banned or deleted. `unknown_role`: the role is not in organizations.roles. */
export type AddMemberOutcome =
  | { readonly outcome: "added" }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "forbidden" }
  | { readonly outcome: "user_not_found" }
  | { readonly outcome: "already_member" }
  | { readonly outcome: "unknown_role" };

/** `last_manager`: the change would leave the organisation with no member whose role holds org:memberships:manage. */
export type SetMemberRoleOutcome =
  | { readonly outcome: "updated" }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "forbidden" }
  | { readonly outcome: "not_member" }
  | { readonly outcome: "unknown_role" }
  | { readonly outcome: "last_manager" };

export type RemoveMemberOutcome =
  | { readonly outcome: "removed" }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "forbidden" }
  | { readonly outcome: "not_member" }
  | { readonly outcome: "last_manager" };

/** `not_found`: no such organisation, or the user is not a live member of it. */
export type LeaveOrganizationOutcome = { readonly outcome: "left" } | { readonly outcome: "not_found" } | { readonly outcome: "last_manager" };

export type ListMembersOutcome =
  | { readonly outcome: "page"; readonly members: readonly MemberEntry[]; readonly nextCursor: string | null }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "forbidden" }
  | { readonly outcome: "invalid_cursor" };

/**
 * listMyOrganizations' answer: at most 100 of the user's organisations, oldest membership first; `truncated` when more may
 * exist. `not_found`: a missing or deleted user.
 */
export type ListMyOrganizationsOutcome =
  | { readonly outcome: "found"; readonly organizations: readonly MyOrganizationEntry[]; readonly truncated: boolean }
  | { readonly outcome: "not_found" };

/**
 * setActiveOrganization's answer. `set`: the session's activeOrganizationId and the user's lastActiveOrganizationId now
 * name the organisation, or are cleared for null; `organization` is what the next token carries. `not_found`: no such
 * organisation, or the user is not a live member of it; nothing is written. `not_live`: the session is missing or not
 * live; nothing is written.
 */
export type SetActiveOrganizationOutcome =
  | { readonly outcome: "set"; readonly organization: { readonly id: string; readonly slug: string; readonly role: string } | null }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "not_live" };

export type OrganizationPage = { readonly organizations: readonly OrganizationView[]; readonly nextCursor: string | null };

export type AdminListOrganizationsOutcome =
  | { readonly outcome: "page"; readonly organizations: readonly AdminOrganizationEntry[]; readonly nextCursor: string | null }
  | { readonly outcome: "invalid_cursor" };

/**
 * createInvitation's input (ARC-0084). `expiresInSeconds` is a whole number from 1 to 2,592,000. `invitedBy` is the user
 * the invitation is from: the acting member's or admin's own id, or, for the server API, an existing user. `tokenHash`
 * is the SHA-256 of the token in base64url, made by the caller, because a flow never hashes; the row keeps it. Neither
 * the token nor the link that carries it is ever an argument of the operation (review 14 section 13 ruling 1).
 */
export interface CreateInvitationInput {
  readonly organizationId: string;
  readonly role: string;
  readonly expiresInSeconds: number;
  readonly invitedBy: string;
  readonly tokenHash: string;
}

/** One open invitation as a list or a creation answers it: never its token or its hash. */
export interface InvitationEntry {
  readonly id: string;
  readonly role: string;
  readonly invitedBy: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

/**
 * createInvitation's answer. `created`: the row is written. `not_found`: no such organisation, or a member's call from
 * someone who is not a live member. `forbidden`: a member without org:invitations:manage, or inviting for a role that
 * holds a permission their own role lacks. `unknown_role`: the role is not in organizations.roles. `user_not_found`:
 * invitedBy is missing, banned or deleted. Only `created` writes; it carries the organisation's stored row, read in the
 * same operation, which onInvitationCreated receives once the operation has committed.
 */
export type CreateInvitationOutcome =
  | { readonly outcome: "created"; readonly invitation: InvitationEntry; readonly organization: OrganizationDoc }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "forbidden" }
  | { readonly outcome: "unknown_role" }
  | { readonly outcome: "user_not_found" };

/** `not_found`: no such organisation, no such invitation of it, or a member's call from a non-member. */
export type RevokeInvitationOutcome = { readonly outcome: "revoked" } | { readonly outcome: "not_found" } | { readonly outcome: "forbidden" };

/** listInvitations' answer: at most 100 open invitations, oldest first; `truncated` when more may exist. */
export type ListInvitationsOutcome =
  | { readonly outcome: "found"; readonly invitations: readonly InvitationEntry[]; readonly truncated: boolean }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "forbidden" };

/**
 * previewInvitation's answer: the organisation's name and the role's key, and nothing else. `not_found` is the one
 * answer for a link that is missing, expired, revoked or used, for one whose organisation is gone, and for one whose
 * issuer may no longer grant its role (review 14 section 16.1).
 */
export type PreviewInvitationOutcome =
  | { readonly outcome: "found"; readonly organizationName: string; readonly role: string }
  | { readonly outcome: "not_found" };

/**
 * acceptInvitation's answer. `accepted`: the membership is added with the invitation's role and the row deleted.
 * `not_found`: a link that is missing, expired, revoked or used, whose organisation is gone, or whose issuer may no longer
 * grant its role (review 14 section 16.1). `already_member`: the user
 * is a member already. `user_not_found`: the user is missing, banned or deleted. `unknown_role`: the invitation's role
 * is no longer in organizations.roles. Only `accepted` writes.
 */
export type AcceptInvitationOutcome =
  | { readonly outcome: "accepted"; readonly organization: OrganizationView; readonly role: string }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "already_member" }
  | { readonly outcome: "user_not_found" }
  | { readonly outcome: "unknown_role" };

/**
 * What a route gives startEmailChallenge (ARC-0095, ARC-0096, ARC-0099): the purpose, the address as normalizeEmail gives
 * it, and the binding, 16 random bytes in base64url, which the sealed email cookie also holds. A sign_up challenge also
 * holds the hash of the chosen password, made before the call (pendingPasswordHash), and, when the person chose one, the
 * username in its stored form (pendingUsername), already checked by the route against the rule and the reserved list
 * and never looked up (review 18 section 5, ARC-0137). A verify_address challenge is
 * started by startAddEmail. No code or link hash: the route makes neither, and the email job sets them later when it
 * sends (review 15 section 5, the code route's timing).
 */
export type EmailChallengeInput =
  | { readonly purpose: "sign_in" | "reset_password" | "sign_up_passkey"; readonly emailLower: string; readonly binding: string }
  | {
      readonly purpose: "sign_up";
      readonly emailLower: string;
      readonly binding: string;
      readonly pendingPasswordHash: string;
      readonly pendingUsername?: string | undefined;
    };

/**
 * startEmailChallenge's answer: the row is written, with its id and expiry, and the email job that decides and sends is
 * scheduled with that id as its only argument. It is the same for every address: nothing in it depends on an account.
 */
export type StartEmailChallengeOutcome = {
  readonly outcome: "started";
  readonly challengeId: string;
  readonly expiresAt: number;
};

/**
 * startAddEmail's answer: the challenge started as startEmailChallenge starts one, for a user with no email account (an
 * added address) and for one with an email account (a change of address, review 15 section 5, the twelve readings, point
 * 1) alike; `user_not_found` for a session that is not live or a banned or deleted user, which reads no address and
 * writes nothing; `reverification_required` for a session with no recent reverification, which writes nothing.
 */
export type StartAddEmailOutcome = StartEmailChallengeOutcome | { readonly outcome: "user_not_found" } | { readonly outcome: "reverification_required" };

/**
 * startReverifyCode's answer: the reverify challenge started as startEmailChallenge starts one; `not_live` for a session
 * that is not live or a banned or deleted user; `no_email_account` when the user's email account is not the address
 * given (none, or changed since the route read it), or the user has a second factor, whom an emailed code does not
 * confirm (ARC-0120). Only `started` writes.
 */
export type StartReverifyCodeOutcome = StartEmailChallengeOutcome | { readonly outcome: "not_live" } | { readonly outcome: "no_email_account" };

/**
 * What POST /second-factor/reverify proves (ARC-0120, ARC-0144), as the route handler, which alone holds the keys, made
 * it: the authenticator's step that matched a code against `matchedSealed`, the stored secret it opened, or the stored
 * sealed backup code the code matched; with the reseal when some of the row's values are under the previous key. No
 * code, secret or key crosses into storage.
 */
export type SecondFactorProof =
  | { readonly method: "authenticator"; readonly matchedSealed: string; readonly step: number; readonly reseal: SecondFactorReseal | null }
  | { readonly method: "backup_code"; readonly matchedSealedCode: string; readonly reseal: SecondFactorReseal | null };

/**
 * reverifyWithSecondFactor's answer: `reverified` when lastVerifiedAt was stamped; `changed` when the stored text the
 * route matched is no longer stored (another write in between: the route reads again and retries once), with nothing
 * written or counted; `refused` otherwise.
 */
export type ReverifyWithSecondFactorOutcome = { readonly outcome: "reverified" } | { readonly outcome: "changed" } | { readonly outcome: "refused" };

/** reverifyWithPassword's and reverifyWithCode's answer: `reverified` when lastVerifiedAt was stamped, `refused` otherwise. */
export type ReverifyByEmailOutcome = { readonly outcome: "reverified" } | { readonly outcome: "refused" };

/**
 * claimEmailChallenge's answer. `send`: the hashes were written onto the live challenge, which had none, and the message
 * of `purpose` goes to `emailLower`, expiring at `expiresAt`. `notice`: a message of `type` that carries no code and no
 * link, the challenge deleted in the same operation: the existing_account_notice for a sign_up challenge of an address
 * that already has an account, instead of a code, and the password_disabled notice for a password_disabled challenge.
 * `none`: nothing was written and nothing is sent, for a missing, voided or expired challenge, one that already has its
 * hashes, a banned or deleted user, an address with no account while sign-up is off, or a reset for an address with no
 * account.
 */
export type ClaimEmailChallengeOutcome =
  | {
      readonly outcome: "send";
      readonly purpose: EmailChallengePurpose;
      readonly emailLower: string;
      readonly expiresAt: number;
    }
  | { readonly outcome: "notice"; readonly type: "existing_account_notice" | "password_disabled"; readonly emailLower: string }
  | { readonly outcome: "notice"; readonly type: "second_factor_enabled"; readonly emailLower: string }
  | { readonly outcome: "notice"; readonly type: "second_factor_removed"; readonly emailLower: string; readonly wording: "self" | "admin" }
  | {
      readonly outcome: "notice";
      readonly type: "second_factor_changed";
      readonly emailLower: string;
      readonly wording: "authenticator" | "backup_codes";
    }
  | { readonly outcome: "notice"; readonly type: "backup_code_used"; readonly emailLower: string; readonly codesLeft: number }
  | { readonly outcome: "none" };

/**
 * What completes an email challenge (ARC-0095). `code`: the challenge the email cookie names, by its row id and binding,
 * and the keyed hash of the code the person typed, made with the row id. `link`: the keyed hash of the link token, and
 * the binding of the email cookie in the browser that opened the link, or null when it has none. `purposes`: the
 * challenge purposes whose message carries what this route takes, a code or a link, under the settings (core's
 * emailProofPurposes); a challenge of any other purpose is refused (review 15 section 5, records pass 29).
 */
export type EmailProof =
  | {
      readonly kind: "code";
      readonly challengeId: string;
      readonly binding: string;
      readonly codeHash: string;
      readonly purposes: readonly EmailChallengePurpose[];
    }
  | { readonly kind: "link"; readonly linkHash: string; readonly binding: string | null; readonly purposes: readonly EmailChallengePurpose[] };

/**
 * completeEmailSignIn's answer. The sign-in outcomes are completeSignIn's. `refused` is the one answer for an unknown,
 * used, voided or expired challenge, a wrong code, and an address with no account while sign-up is off; a wrong code
 * still counts against the challenge, so that refusal may write. `other_browser`: the link's challenge exists but the
 * browser holds no email cookie of it; nothing is written. `usernameTaken: true` on `signed_in` or `second_factor`: a
 * password sign-up whose chosen name another user held at completion, so the account was made without it (review 18
 * section 5, section 12 point 7; ARC-0137); absent otherwise.
 */
export type CompleteEmailSignInOutcome =
  | (Extract<CompleteSignInOutcome, { readonly outcome: "signed_in" | "second_factor" }> & { readonly usernameTaken?: true })
  | Exclude<CompleteSignInOutcome, { readonly outcome: "signed_in" | "second_factor" }>
  | { readonly outcome: "refused" }
  | { readonly outcome: "other_browser" };

/**
 * What verifyPasskeySignUp checks (ARC-0126; review 17 section 12 points 1, 7, 8 and 12). `challengeId` and `binding`
 * are the email cookie's, null when the browser has none (a link only). `code`: the keyed hash of the code typed, made
 * with the row id. `link`: the keyed hash of the link token; the row is found by it, and the cookie's row is used as for
 * `none` when no row has it any more, so a link opened twice in the browser that asked gets fresh options. `none`: the
 * body was {}, a retry for fresh options on a verified row. `ceremony_failed`: the registration failed its checks at
 * verify, which counts toward the row's attempts as a wrong code does.
 */
export type PasskeySignUpProof =
  | { readonly kind: "code"; readonly challengeId: string; readonly binding: string; readonly codeHash: string }
  | { readonly kind: "link"; readonly linkHash: string; readonly challengeId: string | null; readonly binding: string | null }
  | { readonly kind: "none"; readonly challengeId: string; readonly binding: string }
  | { readonly kind: "ceremony_failed"; readonly challengeId: string; readonly binding: string };

/**
 * verifyPasskeySignUp's answer. `verified`: the row is proved (now or before), with the address, the handle and the
 * row's expiry, for the registration options. `not_found`: no sign_up_passkey row matches the cookie, or the link's
 * row is gone; nothing written. `other_browser`: the link's row exists but this browser holds no email cookie of it;
 * nothing written. `expired`: the row is past expiresAt; nothing written. `wrong_code`: a wrong code, counted, or {} on
 * a row not yet proved, not counted. `too_many_attempts`: the fifth wrong code or failed registration deleted the row.
 * `counted`: a failed registration added one to the row's attempts.
 */
export type VerifyPasskeySignUpOutcome =
  | { readonly outcome: "verified"; readonly challengeId: string; readonly emailLower: string; readonly userHandle: string; readonly expiresAt: number }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "other_browser" }
  | { readonly outcome: "expired" }
  | { readonly outcome: "wrong_code" }
  | { readonly outcome: "too_many_attempts" }
  | { readonly outcome: "counted" };

/**
 * readPasskeySignUp's answer: `found` for a live, proved sign_up_passkey row of that binding, with its address, handle
 * and expiry; `expired` for one past its expiry; `not_found` for anything else.
 */
export type ReadPasskeySignUpOutcome =
  | { readonly outcome: "found"; readonly emailLower: string; readonly userHandle: string; readonly expiresAt: number }
  | { readonly outcome: "expired" }
  | { readonly outcome: "not_found" };

/**
 * completePasskeySignUp's answer. `signed_in`: the user, the verified email account, the passkey and the session were
 * made and the row deleted. `address_taken`: the address has an email account by now; `passkey_exists`: the credential is
 * stored already; `expired`: the row is gone, past its expiry or not proved; `refused`: the row is another address's,
 * another browser's or of another purpose; `session_exists`: the new session id is taken. Nothing is written for any
 * of them, and none counts toward the row's attempts.
 */
export type CompletePasskeySignUpOutcome =
  | ({ readonly outcome: "signed_in" } & IssuedSession<0>)
  | { readonly outcome: "session_exists" }
  | { readonly outcome: "address_taken" }
  | { readonly outcome: "passkey_exists" }
  | { readonly outcome: "expired" }
  | { readonly outcome: "refused" };

/** The proof of a code typed in the browser that asked: the challenge the email cookie names, and the code's keyed hash. */
export type EmailCodeProof = Extract<EmailProof, { readonly kind: "code" }>;

/**
 * readPassword's answer (ARC-0100): `found` for an address whose email account has a password and whose user may sign in,
 * with the stored hash the caller verifies outside storage and whether it is disabled; `none` for every other address
 * (no email account, no password, or a banned or deleted user), which the caller verifies against the dummy hash.
 */
export type ReadPasswordOutcome =
  | { readonly outcome: "found"; readonly accountId: string; readonly hash: string; readonly disabled: boolean }
  | { readonly outcome: "none" };

/** One fixed-window bucket a refused password sign-in counts: its key (bucketKey), the hits it admits and its window. */
export interface PasswordFailureBucket {
  readonly key: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

/** The password a refused sign-in also counts against: the account's, while its stored value is still `verifiedHash`. */
export interface PasswordFailureTarget {
  readonly accountId: string;
  readonly verifiedHash: string;
}

/**
 * recordPasswordFailure's answer: always `recorded`. `disabled` is true when this failure was the hundredth in a row and
 * turned the password off; `retryAfterSeconds` is the wait of the first bucket that was already full (and so counted
 * nothing), or null when every bucket counted the failure.
 */
export type RecordPasswordFailureOutcome = { readonly outcome: "recorded"; readonly disabled: boolean; readonly retryAfterSeconds: number | null };

/** checkResetCode's answer: `valid` for the right code of a live challenge the proof names, `refused` otherwise. */
export type CheckResetCodeOutcome = { readonly outcome: "valid" } | { readonly outcome: "refused" };

/**
 * passwordSignIn's answer: the sign-in outcomes of completeSignIn, or `refused` for a password that is gone, was changed
 * since it was read, or is off, with nothing written.
 */
export type PasswordSignInOutcome = CompleteSignInOutcome | { readonly outcome: "refused" };

/**
 * completePasswordReset's answer: completeEmailSignIn's, so the reset signs in the browser that completed it. The event
 * says what happened to the password: password_set when the account had none, password_reset when one was replaced.
 */
export type CompletePasswordResetOutcome = CompleteSignInOutcome | { readonly outcome: "refused" };

/**
 * changePassword's answer: `set` for a user who had no password, `changed` for one who had; `no_email_account` for a
 * user with no email account, which a password belongs to; `not_live` for a session that is not live;
 * `reverification_required` for a session with no recent reverification, or one already used up. Only the first two
 * write.
 */
export type ChangePasswordOutcome =
  | { readonly outcome: "set" }
  | { readonly outcome: "changed" }
  | { readonly outcome: "no_email_account" }
  | { readonly outcome: "not_live" }
  | { readonly outcome: "reverification_required" };

/**
 * completeAddEmail's answer (ARC-0099): `added`, the email account is the user's now; `changed`, the user's email account
 * was replaced by one for the new address (review 15 section 5, the twelve readings, point 1); `taken`, another user
 * holds the address, said only after the code has proved the mailbox; `refused`, a missing, used, expired or foreign
 * challenge, one started in another session, a wrong code (which counts), or a session that is not live.
 */
export type CompleteAddEmailOutcome =
  | { readonly outcome: "added" }
  | { readonly outcome: "changed" }
  | { readonly outcome: "taken" }
  | { readonly outcome: "refused" };

/** setDisplayName's answer: `updated`, or `not_found` for a missing or deleted user. */
export type SetDisplayNameOutcome = { readonly outcome: "updated" } | { readonly outcome: "not_found" };

// ---- Usernames (review 18 sections 4 and 5, ARC-0135 to ARC-0138) ----

/**
 * readUsernameSignIn's answer (ARC-0136): `found` for a name held by a user who may sign in and has an email account with
 * a password, with that account's id and address, the stored hash the caller verifies outside storage and whether it is
 * off; `none` for every other name, which the caller verifies against the dummy hash.
 */
export type ReadUsernameSignInOutcome =
  | { readonly outcome: "found"; readonly accountId: string; readonly emailLower: string; readonly hash: string; readonly disabled: boolean }
  | { readonly outcome: "none" };

/**
 * Who changes a username (ARC-0138 to ARC-0140). The person's own route passes the session and
 * reverification.maxAgeSeconds: the session must be live, and a change or removal of a held name needs a recent
 * verification, which it uses up. The admin's clear passes the user and the admin as actorUserId; the server API's
 * setUsername passes the user and null. Neither checks a verification here: the admin route checks the admin's own.
 */
export type UsernameChanger =
  | { readonly sessionId: string; readonly maxAgeSeconds: number }
  | { readonly userId: string; readonly actorUserId: string | null };

/**
 * changeUsername's answer (ARC-0138): `set` (a first name), `changed`, `removed` or `unchanged` (nothing to do), each
 * with the name now held or null; `taken` when another user holds the name; `no_email_account` for a set by a user with
 * none; `reverification_required` for the person's own change or removal without a recent reverification; `not_live`
 * for the person's session that is not live; `not_found` for a user named by id who is missing or deleted.
 */
export type ChangeUsernameOutcome =
  | { readonly outcome: "set" | "changed" | "removed" | "unchanged"; readonly username: string | null }
  | { readonly outcome: "taken" }
  | { readonly outcome: "no_email_account" }
  | { readonly outcome: "reverification_required" }
  | { readonly outcome: "not_live" }
  | { readonly outcome: "not_found" };

// ---- The second factor (ARC-0115, review 16 sections 3, 4, 7 and 13 to 15) ----

/**
 * readSecondFactor's answer: the user's authenticator row as the route handler needs it to open the secret and match a
 * code, or null for none. It carries the sealed secrets, which only the handler, which holds the key, can open; no
 * view, event or log line ever carries them.
 */
export interface SecondFactorRow {
  readonly secretSealed: string;
  readonly confirmed: boolean;
  readonly lastUsedStep: number | null;
  readonly backupCodesRemaining: number;
  /** The sealed backup codes (ARC-0114), for the handler to open and match; no view or event carries them. */
  readonly backupCodeHashes: readonly string[];
  readonly createdAt: number;
  readonly confirmedAt?: number;
  readonly pendingSecretSealed?: string;
  readonly pendingCreatedAt?: number;
}

/**
 * Who starts an authenticator's set-up. A signed-in person's route passes the session and reverification.maxAgeSeconds:
 * the session must be live and recently verified, and the start uses the verification up. Set-up during sign-in
 * (IMP-0112) passes the user the pending challenge names, which it has already proven; it checks no verification.
 */
export type SecondFactorStarter = { readonly sessionId: string; readonly maxAgeSeconds: number } | { readonly userId: string };

/**
 * startSecondFactor's answer. `started`: an unconfirmed authenticator was stored (the first, or in place of an earlier
 * unconfirmed one), or, with `replacing` true, the new secret waits as the pending replacement of the confirmed one, which
 * keeps working. `not_live`: the session is not live or the user is banned, deleted or missing; `reverification_required`:
 * no recent verification. Only `started` writes.
 */
export type StartSecondFactorOutcome =
  | { readonly outcome: "started"; readonly replacing: boolean }
  | { readonly outcome: "not_live" }
  | { readonly outcome: "reverification_required" };

/**
 * confirmSecondFactor's answer. `enabled`: the first authenticator is confirmed with its backup codes; `replaced`: the
 * pending replacement became the working secret; `changed`: the text the route matched is no longer the one waiting (a
 * later start, a confirm or a reseal in between), nothing written; `refused`: no such row, one more than an hour old, a
 * user who is banned or deleted, or backup codes given for a replacement or missing for a first confirmation.
 */
export type ConfirmSecondFactorOutcome =
  | { readonly outcome: "enabled" }
  | { readonly outcome: "replaced" }
  | { readonly outcome: "changed" }
  | { readonly outcome: "refused" };

/**
 * acceptTotpStep's answer: `accepted` with the step written; `changed` when the working secret is no longer the text the
 * route matched, nothing written; `refused` for a replayed or earlier step or no confirmed factor.
 */
export type AcceptTotpStepOutcome = { readonly outcome: "accepted" } | { readonly outcome: "changed" } | { readonly outcome: "refused" };

/**
 * consumeBackupCode's answer: `used` with the codes left; `changed` when the sealed code the route matched is no longer
 * stored (used in another tab, or resealed), nothing written; `refused` for a banned or deleted user or no confirmed factor.
 */
export type ConsumeBackupCodeOutcome =
  | { readonly outcome: "used"; readonly remaining: number }
  | { readonly outcome: "changed" }
  | { readonly outcome: "refused" };

/**
 * A row's three sealed fields as the route or the reseal read them (ARC-0115): the working secret, the pending secret
 * or null, and the sealed backup codes in their stored order.
 */
export interface SecondFactorSealedTexts {
  readonly secretSealed: string;
  readonly pendingSecretSealed: string | null;
  readonly backupCodeHashes: readonly string[];
}

/**
 * A reseal (review 20 Q8, ARC-0144): `expected` is the texts read; `next` every one of them sealed under the current key,
 * code for code in the same order. Storage writes `next` only while all three fields still equal `expected`, and
 * otherwise drops it; it never opens either.
 */
export interface SecondFactorReseal {
  readonly expected: SecondFactorSealedTexts;
  readonly next: SecondFactorSealedTexts;
}

/** resealSecondFactor's answer: `resealed` with `next` written, or `changed` with nothing written. */
export type ResealSecondFactorOutcome = { readonly outcome: "resealed" } | { readonly outcome: "changed" };

/** One row of the reseal's page read (ARC-0145): the user and the row's sealed texts, never a view of a person. */
export interface SecondFactorPageRow extends SecondFactorSealedTexts {
  readonly userId: string;
  readonly kind: string;
}

/** readSecondFactorPage's answer: the rows after the cursor, and the cursor of the next page or null after the last. */
export interface SecondFactorPage {
  readonly rows: readonly SecondFactorPageRow[];
  readonly next: string | null;
}

/**
 * regenerateBackupCodes' answer: `regenerated`; `not_live` for a session that is not live; `not_found` for a user with no
 * confirmed authenticator; `reverification_required` for no recent verification. Only `regenerated` writes.
 */
export type RegenerateBackupCodesOutcome =
  | { readonly outcome: "regenerated" }
  | { readonly outcome: "not_live" }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "reverification_required" };

/**
 * Who removes a second factor. The person's own route passes the session and reverification.maxAgeSeconds: the session
 * must be live and recently verified, and the verification is kept. The admin route passes the user and the admin as
 * actorUserId; the command line passes the user and null. Neither checks a verification here: the admin route checks
 * the admin's own (ARC-0119).
 */
export type SecondFactorRemover =
  | { readonly sessionId: string; readonly maxAgeSeconds: number }
  | { readonly userId: string; readonly actorUserId: string | null };

/**
 * removeSecondFactor's answer: `removed`; `not_found` for a missing or deleted user or one with no confirmed
 * authenticator; `not_live` for the person's own session that is not live; `reverification_required` for no recent
 * verification. Only `removed` writes.
 */
export type RemoveSecondFactorOutcome =
  | { readonly outcome: "removed" }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "not_live" }
  | { readonly outcome: "reverification_required" };

// ---- The second step at sign-in (ARC-0116 to ARC-0118, review 16 sections 2, 5, 6 and 13 to 15) ----

/**
 * readSignInChallenge's answer: `found` with the pending challenge as it is shown; `expired` for no row by that id, one
 * past its expiry or one whose user is banned, deleted or gone; `mismatch` for a row whose binding is not the cookie's
 * (another browser). Nothing is written and no attempt counted.
 */
export type ReadSignInChallengeOutcome =
  | { readonly outcome: "found"; readonly pending: PendingSignIn }
  | { readonly outcome: "expired" }
  | { readonly outcome: "mismatch" };

/**
 * What passes the second step, as the route handler checked it outside storage (ARC-0117): an authenticator code's
 * matched step against the stored secret it opened (`matchedSealed`), or null for a code that matched none; the stored
 * sealed backup code the code matched, or null for a code that matched none; a passkey assertion verified against the
 * stored key, or null for a response the route refused (a wrong ceremony, a failed signature). An authenticator code or
 * a backup code carries the reseal when some of the row's values are under the previous key (ARC-0144). `set_up` is
 * set-up under secondFactor.required: the stored text of the secret waiting to be confirmed, that secret sealed under the
 * current key, the step the code matched and the ten sealed backup codes. `notify` is true while email.sender is set.
 */
export type SecondStepProof =
  | { readonly method: "authenticator"; readonly matchedSealed: string; readonly step: number | null; readonly reseal: SecondFactorReseal | null }
  | { readonly method: "backup_code"; readonly matchedSealedCode: string | null; readonly notify: boolean; readonly reseal: SecondFactorReseal | null }
  | { readonly method: "passkey"; readonly assertion: PasskeyAssertion | null }
  | {
      readonly method: "set_up";
      readonly matchedSealed: string;
      readonly currentSealed: string;
      readonly step: number;
      readonly backupCodeHashes: readonly string[];
      readonly notify: boolean;
    };

/**
 * completeSignInChallenge's answer. `signed_in`: the row is deleted and the session made as completeSignIn makes one,
 * with the redirect the row kept. `wrong_code`: the attempt counted on the row and in the buckets (retryAfterSeconds is
 * the wait of the first bucket that was already full, or null). `too_many_attempts`: the fifth wrong attempt, which
 * deleted the row. `expired`: no live row by that id; `mismatch`: another browser's binding; `wrong_step`: a proof of
 * the other kind of step (a set-up for a row that asks to verify, or the reverse); `setup_refused`: the secret waiting
 * was replaced or is more than an hour old; `user_refused`: a banned or deleted user; `session_exists`: the new session
 * id is taken; `changed`: the stored text the route matched is no longer stored (review 20 Q2), nothing counted, and the
 * route reads again and retries once. Only `signed_in`, `wrong_code` and `too_many_attempts` write.
 */
export type CompleteSignInChallengeOutcome =
  | ({ readonly outcome: "signed_in"; readonly redirect: string | null } & IssuedSession<0>)
  | { readonly outcome: "wrong_code"; readonly retryAfterSeconds: number | null }
  | { readonly outcome: "too_many_attempts" }
  | { readonly outcome: "expired" }
  | { readonly outcome: "mismatch" }
  | { readonly outcome: "wrong_step" }
  | { readonly outcome: "setup_refused" }
  | { readonly outcome: "user_refused" }
  | { readonly outcome: "session_exists" }
  | { readonly outcome: "changed" };

/** cancelSignInChallenge's answer: `cancelled` with the row deleted, or `not_found` for no row or another browser's. */
export type CancelSignInChallengeOutcome = { readonly outcome: "cancelled" } | { readonly outcome: "not_found" };

/**
 * The flow functions, one per operation. The operations that act on a refresh value (completeSignIn for the replaced
 * session, exchangeRefresh, signOut and reverifyStart) take the session id with VerifiedCandidate values and never a
 * bare session id; the other revoking operations take ids server code got from a verified Bearer token, an admin call
 * or the operation it just committed, never from a cookie (ARC-0005). The optional `actorUserId` of the five admin
 * writes is passed only by the admin routes: the admin who acted, written on the events beside the user's id
 * (ARC-0045). The server API and the self-service routes never pass it.
 */
export interface Operations {
  /**
   * `accountSubject` is the subject of the provider account's sign_in_account bucket: the SHA-256 of
   * `provider:providerUserId` as base64url, which the caller makes with accountSubject from the rate-limit module
   * before the operation, because a flow never hashes (ARC-0011). The flow builds the key `sign_in_account:<subject>`.
   */
  completeSignIn(
    tx: Transaction,
    profile: SignInProfile,
    accountSubject: string,
    userAgent: string,
    replaced: ReplacedSession | null,
    newSessionId: string,
    newNonceHash: string,
    pending?: PendingSlot | null,
  ): Promise<CompleteSignInOutcome>;
  exchangeRefresh(
    tx: Transaction,
    sessionId: string,
    candidates: readonly VerifiedCandidate[],
    newNonceHash: string,
  ): Promise<ExchangeRefreshOutcome>;
  signOut(tx: Transaction, sessionId: string, candidates: readonly VerifiedCandidate[]): Promise<SignOutOutcome>;
  reverifyStart(tx: Transaction, sessionId: string, candidates: readonly VerifiedCandidate[]): Promise<ReverifyStartOutcome>;
  revokeSession(tx: Transaction, sessionId: string, reason: RevokeReason, actorUserId?: string): Promise<RevokeSessionOutcome>;
  revokeAllSessions(tx: Transaction, userId: string, actorUserId?: string): Promise<RevokeAllSessionsOutcome>;
  reverify(tx: Transaction, sessionId: string, account: ProviderAccount): Promise<ReverifyOutcome>;
  /**
   * The link callback's change (ARC-0048): links the profile's provider account to the user of `sessionId`, the
   * session sealed in the attempt. `maxAgeSeconds` is reverification.maxAgeSeconds, the window the session's
   * lastVerifiedAt must still be within.
   */
  linkAccount(tx: Transaction, sessionId: string, profile: SignInProfile, maxAgeSeconds: number): Promise<LinkAccountOutcome>;
  /**
   * POST /account/unlink's change (ARC-0048): removes one of the user's accounts while another account or a passkey
   * remains (ARC-0077), and in the same operation ends every other session of the user with reason
   * credential_removed, keeping `sessionId`, the caller's session (review 14 section 16.2).
   */
  unlinkAccount(tx: Transaction, userId: string, account: ProviderAccount, sessionId: string): Promise<UnlinkAccountOutcome>;
  banUser(tx: Transaction, userId: string, actorUserId?: string): Promise<BanUserOutcome>;
  unbanUser(tx: Transaction, userId: string, actorUserId?: string): Promise<UnbanUserOutcome>;
  setPublicMetadata(tx: Transaction, userId: string, metadata: Metadata): Promise<SetMetadataOutcome>;
  setPrivateMetadata(tx: Transaction, userId: string, metadata: Metadata): Promise<SetMetadataOutcome>;
  deleteUserStart(tx: Transaction, userId: string, actorUserId?: string): Promise<DeleteUserStartOutcome>;
  cleanupBatch(tx: Transaction, userId: string): Promise<CleanupBatchOutcome>;
  sweepRateLimits(tx: Transaction): Promise<SweepOutcome>;
  sweepAuthEvents(tx: Transaction): Promise<SweepOutcome>;
  sweepSessions(tx: Transaction): Promise<SweepOutcome>;
  /** With `peek` true the bucket is read and nothing is counted or written. */
  hitRateLimit(tx: Transaction, key: string, limit: number, windowSeconds: number, peek?: boolean): Promise<HitRateLimitOutcome>;
  recordEvent(tx: Transaction, event: AuthEventInput): Promise<RecordEventOutcome>;
  getUser(tx: Transaction, userId: string): Promise<UserDoc | null>;
  /** One page of users in insertion order; `cursor` is the `nextCursor` of the previous page or null for the first. */
  listUsers(tx: Transaction, cursor: string | null, limit: number): Promise<UserPage>;
  /** Applies sessionIsLive to the session named by a verified Bearer token, then reads its user. */
  getSelf(tx: Transaction, sessionId: string): Promise<GetSelfOutcome>;
  /** Applies sessionIsLive to the caller's session, then lists the user's live sessions. */
  listSessions(tx: Transaction, sessionId: string): Promise<ListSessionsOutcome>;
  checkSession(tx: Transaction, sessionId: string): Promise<CheckSessionOutcome>;
  /** The admin's user list: a page, the banned page or an exact search (ARC-0045). */
  adminListUsers(tx: Transaction, input: AdminListUsersInput): Promise<AdminListUsersOutcome>;
  /** The admin's view of one user, or null for a missing or deleted user. */
  adminGetUser(tx: Transaction, userId: string): Promise<AdminUserView | null>;
  /** A user's live sessions for the admin, or null for a missing or deleted user. */
  adminListSessions(tx: Transaction, userId: string): Promise<AdminSessionList | null>;
  /** One page of a user's events or the site's, newest first, with the names on the page. */
  adminListEvents(tx: Transaction, input: AdminListEventsInput): Promise<AdminListEventsOutcome>;
  /**
   * The hub's authorize step (ARC-0052): reads the session named in uat with reverify start's rules (ARC-0037) and,
   * for a live session, writes one code row bound to `grant`.
   */
  issueAuthCode(tx: Transaction, sessionId: string, candidates: readonly VerifiedCandidate[], grant: AuthCodeGrant): Promise<IssueAuthCodeOutcome>;
  /** The hub's token step (ARC-0052): reads the code row by its hash and deletes it in the same operation, whatever follows. */
  redeemAuthCode(tx: Transaction, codeHash: string): Promise<RedeemAuthCodeOutcome>;
  sweepAuthCodes(tx: Transaction): Promise<SweepOutcome>;
  /** A user's passkeys, oldest first, or null for a missing or deleted user (ARC-0077). */
  listPasskeys(tx: Transaction, userId: string): Promise<readonly PasskeyEntry[] | null>;
  /** The stored key of the passkey with that credential hash, or null: what a verify route checks a response against. */
  getPasskeyByCredentialHash(tx: Transaction, credentialIdHash: string): Promise<PasskeyKey | null>;
  /**
   * The register route's change (ARC-0077): stores the verified credential for the user of `sessionId` and clears the
   * session's lastVerifiedAt, so one reverification covers one passkey. `maxAgeSeconds` is reverification.maxAgeSeconds.
   */
  addPasskey(tx: Transaction, sessionId: string, registration: PasskeyRegistration, maxAgeSeconds: number): Promise<AddPasskeyOutcome>;
  /** The passkey sign-in route's change (ARC-0077): finds the user by the credential hash only and starts a session. */
  passkeySignIn(
    tx: Transaction,
    assertion: PasskeyAssertion,
    userAgent: string,
    replaced: ReplacedSession | null,
    newSessionId: string,
    newNonceHash: string,
  ): Promise<PasskeySignInOutcome>;
  /** Renames one of the user's passkeys (ARC-0077); `name` must pass isPasskeyName. */
  renamePasskey(tx: Transaction, userId: string, passkeyId: string, name: string): Promise<RenamePasskeyOutcome>;
  /**
   * Removes one passkey, by the user or by an admin, while another way to sign in remains (ARC-0077), and in the same
   * operation ends the user's other sessions with reason credential_removed: all but the caller's for the user's own
   * removal, all of them for an admin's (review 14 section 16.2).
   */
  removePasskey(tx: Transaction, remover: PasskeyRemover, passkeyId: string): Promise<RemovePasskeyOutcome>;
  /** The passkey reverify route's change (ARC-0077): stamps the session as reverify does, with the session user's passkey. */
  reverifyWithPasskey(tx: Transaction, sessionId: string, assertion: PasskeyAssertion): Promise<ReverifyWithPasskeyOutcome>;
  /**
   * Creates an organisation with `createdBy` as its first member, in creatorRole (ARC-0082). A member's creation must
   * name the member as `createdBy`, follows organizations.creation and counts the organization_create bucket.
   */
  createOrganization(
    tx: Transaction,
    actor: OrganizationActor,
    createdBy: string,
    input: OrganizationInput,
    policy: OrganizationPolicy,
  ): Promise<CreateOrganizationOutcome>;
  /** One organisation; any live member may read it. */
  getOrganization(tx: Transaction, actor: OrganizationActor, organizationId: string, policy: OrganizationPolicy): Promise<GetOrganizationOutcome>;
  /** The server API's page of every organisation in creation order, privateMetadata included. */
  listOrganizations(tx: Transaction, cursor: string | null, limit: number): Promise<OrganizationPage>;
  /** Changes the profile; a member needs org:profile:manage. */
  updateOrganization(
    tx: Transaction,
    actor: OrganizationActor,
    organizationId: string,
    changes: OrganizationChanges,
    policy: OrganizationPolicy,
  ): Promise<UpdateOrganizationOutcome>;
  /** Deletes the row and schedules organizationCleanupBatch; a member needs org:profile:delete. */
  deleteOrganization(tx: Transaction, actor: OrganizationActor, organizationId: string, policy: OrganizationPolicy): Promise<DeleteOrganizationOutcome>;
  /** Adds an existing user with a role; a member needs org:memberships:manage. */
  addMember(
    tx: Transaction,
    actor: OrganizationActor,
    organizationId: string,
    userId: string,
    role: string,
    policy: OrganizationPolicy,
  ): Promise<AddMemberOutcome>;
  /** Changes a member's role; a member needs org:memberships:manage. The last-manager rule holds. */
  setMemberRole(
    tx: Transaction,
    actor: OrganizationActor,
    organizationId: string,
    userId: string,
    role: string,
    policy: OrganizationPolicy,
  ): Promise<SetMemberRoleOutcome>;
  /**
   * Removes a member; a member needs org:memberships:manage to remove someone else, and removing yourself is leaving.
   * The last-manager rule holds.
   */
  removeMember(tx: Transaction, actor: OrganizationActor, organizationId: string, userId: string, policy: OrganizationPolicy): Promise<RemoveMemberOutcome>;
  /** The user leaves the organisation; needs no permission. The last-manager rule holds. */
  leaveOrganization(tx: Transaction, userId: string, organizationId: string, policy: OrganizationPolicy): Promise<LeaveOrganizationOutcome>;
  /** One page of an organisation's members, oldest first; a member needs org:memberships:read. */
  listMembers(
    tx: Transaction,
    actor: OrganizationActor,
    organizationId: string,
    cursor: string | null,
    policy: OrganizationPolicy,
  ): Promise<ListMembersOutcome>;
  /** The user's own organisations with their role in each. */
  listMyOrganizations(tx: Transaction, userId: string, policy: OrganizationPolicy): Promise<ListMyOrganizationsOutcome>;
  /** The user's membership of the organisation with its permissions now, or null. */
  getMembership(tx: Transaction, organizationId: string, userId: string, policy: OrganizationPolicy): Promise<MembershipView | null>;
  /**
   * Sets or clears the active organisation of the live session `sessionId` (ARC-0083): the session's user must be a live
   * member of the organisation; null clears it. Writes the session's activeOrganizationId and the user's
   * lastActiveOrganizationId together.
   */
  setActiveOrganization(tx: Transaction, sessionId: string, organizationId: string | null): Promise<SetActiveOrganizationOutcome>;
  /** Replaces the organisation's publicMetadata (server API only). */
  setOrganizationPublicMetadata(tx: Transaction, organizationId: string, metadata: Metadata): Promise<SetMetadataOutcome>;
  /** Replaces the organisation's privateMetadata (server API only). */
  setOrganizationPrivateMetadata(tx: Transaction, organizationId: string, metadata: Metadata): Promise<SetMetadataOutcome>;
  /** The admin's page of organisations in creation order (ARC-0086). */
  adminListOrganizations(tx: Transaction, cursor: string | null): Promise<AdminListOrganizationsOutcome>;
  /** One batch of the cleanup after deleteOrganization: the organisation's memberships, then its invitations. */
  organizationCleanupBatch(tx: Transaction, organizationId: string): Promise<CleanupBatchOutcome>;
  /**
   * Writes an invitation holding the token's hash (ARC-0084), never the token or the link; the caller runs
   * onInvitationCreated after it commits. A member needs org:invitations:manage and may invite only for a role within
   * their own.
   */
  createInvitation(tx: Transaction, actor: OrganizationActor, input: CreateInvitationInput, policy: OrganizationPolicy): Promise<CreateInvitationOutcome>;
  /** Deletes an open invitation of the organisation; a member needs org:invitations:manage. */
  revokeInvitation(
    tx: Transaction,
    actor: OrganizationActor,
    organizationId: string,
    invitationId: string,
    policy: OrganizationPolicy,
  ): Promise<RevokeInvitationOutcome>;
  /** The organisation's open invitations, without tokens or hashes; a member needs org:invitations:manage. */
  listInvitations(tx: Transaction, actor: OrganizationActor, organizationId: string, policy: OrganizationPolicy): Promise<ListInvitationsOutcome>;
  /**
   * The organisation's name and the role of the open invitation with that token hash; reads only. The issuer is
   * re-checked against the policy as acceptInvitation does.
   */
  previewInvitation(tx: Transaction, tokenHash: string, policy: OrganizationPolicy): Promise<PreviewInvitationOutcome>;
  /**
   * Adds the user with the invitation's role and deletes the row, in one operation, so a link works once, while the
   * member or admin who issued it may still grant that role.
   */
  acceptInvitation(tx: Transaction, userId: string, tokenHash: string, policy: OrganizationPolicy): Promise<AcceptInvitationOutcome>;
  /** One run of the guarded sweep of expired invitations (ARC-0036). */
  sweepInvitations(tx: Transaction): Promise<SweepOutcome>;
  /**
   * POST /email/sign-in/code's change (ARC-0095; review 15 section 5, the code route's timing): voids the address's
   * earlier challenges of the purpose, writes one challenge with the binding and no hashes, and schedules the email job
   * with the new row's id as its only argument. It reads no account, so every address takes the same path.
   */
  startEmailChallenge(tx: Transaction, input: EmailChallengeInput): Promise<StartEmailChallengeOutcome>;
  /**
   * The email job's one storage operation, before the message is sent (review 15 section 5): re-checks that the
   * challenge is live and has no hashes, reads its address's account, decides whether a message is sent (`signUp` is
   * emailAuth.signUp) and, only when it is, writes the keyed hash of each thing the message carries. `codeHash` and
   * `linkHash` are the hashes of what a sign-in message carries, null for what it does not (emailAuth.code and
   * emailAuth.link); `linkHash` is also the link of a sign_up message. `requiredCodeHash` is the hash of the code that a
   * sign_up, verify_address or reset_password message always carries, null while emailAuth.password is off. At least one
   * is given. The job made them before the call.
   */
  claimEmailChallenge(
    tx: Transaction,
    challengeId: string,
    signUp: boolean,
    codeHash: string | null,
    linkHash: string | null,
    requiredCodeHash?: string | null,
  ): Promise<ClaimEmailChallengeOutcome>;
  /**
   * POST /email/verify's and /email/verify-link's change (ARC-0095, ARC-0099): checks the proof against its challenge and,
   * for a sign-in challenge, signs in through completeSignIn with the email account (provider email, the normalised
   * address as subject), which a new address gets when `signUp` is true. `accountSubject` is accountSubject("email",
   * address), made by the caller, or null when the caller has none, which only a link opened without the email cookie has.
   * `usernames` is usernames.enabled (absent reads as false): only while it is true does a sign-up's pendingUsername
   * become the new user's name, when free, or answer usernameTaken (review 18 section 12 points 7 and 11, ARC-0137).
   */
  completeEmailSignIn(
    tx: Transaction,
    proof: EmailProof,
    signUp: boolean,
    accountSubject: string | null,
    userAgent: string,
    replaced: ReplacedSession | null,
    newSessionId: string,
    newNonceHash: string,
    pending?: PendingSlot | null,
    usernames?: boolean,
  ): Promise<CompleteEmailSignInOutcome>;
  /** One run of the guarded sweep of expired email challenges (ARC-0036, ARC-0096). */
  sweepEmailChallenges(tx: Transaction): Promise<SweepOutcome>;
  /**
   * POST /passkeys/sign-up/options's proof of the address (ARC-0126): checks the binding, then that the row is live, then
   * the proof; on the first right one it sets verifiedAt and `userHandle` (made by the route), removes both hashes, sets
   * attempts back to 0 and gives the row 5 minutes. A failed registration at verify is counted here too
   * (`ceremony_failed`), through the same write a wrong code makes.
   */
  verifyPasskeySignUp(tx: Transaction, proof: PasskeySignUpProof, userHandle: string): Promise<VerifyPasskeySignUpOutcome>;
  /** POST /passkeys/sign-up/verify's read of the row before it checks the registration (ARC-0126). */
  readPasskeySignUp(tx: Transaction, challengeId: string, binding: string): Promise<ReadPasskeySignUpOutcome>;
  /**
   * POST /passkeys/sign-up/verify's change (ARC-0126, ARC-0128): reads the email account of `emailLower` and the
   * credential before it inserts anything, re-checks the row, then creates the user (with the row's handle as
   * passkeyUserHandle), the verified email account, the passkey and the session, records sign_up, passkey_added and
   * sign_in, runs onUserCreated and onSignIn, and deletes the row. It makes no second-step decision.
   */
  completePasskeySignUp(
    tx: Transaction,
    challengeId: string,
    binding: string,
    emailLower: string,
    registration: PasskeyRegistration,
    userAgent: string,
    replaced: ReplacedSession | null,
    newSessionId: string,
    newNonceHash: string,
  ): Promise<CompletePasskeySignUpOutcome>;
  /**
   * POST /email/add's change (ARC-0099): checks that the live session `sessionId` was reverified within
   * `maxAgeSeconds` (reverification.maxAgeSeconds) and uses that reverification up, deletes every earlier verify_address
   * challenge of its user, and starts a verify_address challenge for the user, bound to that session, whoever holds the
   * address, as startEmailChallenge starts one (review 15 section 5, "a reverification is used up when a change starts").
   */
  startAddEmail(tx: Transaction, sessionId: string, emailLower: string, binding: string, maxAgeSeconds: number): Promise<StartAddEmailOutcome>;
  /**
   * POST /email/sign-in/password's read (ARC-0100): the password of the address's email account, which the caller
   * verifies outside storage, or `none`. Reads only.
   */
  readPassword(tx: Transaction, emailLower: string): Promise<ReadPasswordOutcome>;
  /**
   * The one storage operation of every refused password sign-in (ARC-0101; review 15 section 5, the first security
   * review, point 1), the same for an unknown address, an address with no password and a wrong password: one hit on each
   * bucket and, when `password` is given, one consecutive failure on that password while its stored value is still
   * `verifiedHash`; at the hundredth it is turned off, password_disabled is recorded and the password_disabled notice is
   * started through the email job.
   */
  recordPasswordFailure(tx: Transaction, buckets: readonly PasswordFailureBucket[], password: PasswordFailureTarget | null): Promise<RecordPasswordFailureOutcome>;
  /**
   * POST /email/reset/complete's first check (review 15 section 5, the first security review, point 2): the code against
   * the challenge the email cookie names, before any password rule or hash runs. A wrong code counts and the fifth deletes
   * the challenge. With `spend` true a right code also uses up one attempt: a new password the rules refused.
   */
  checkResetCode(tx: Transaction, proof: EmailCodeProof, spend: boolean): Promise<CheckResetCodeOutcome>;
  /**
   * A right password (ARC-0100, ARC-0101): signs in through completeSignIn with the email account, while the password's
   * stored value is still `verifiedHash` and it is not off, sets its failure count back to 0 and, when `rehash` is given,
   * stores it in place of the old value (rehash on sign-in). `accountSubject` is accountSubject("email", address).
   */
  passwordSignIn(
    tx: Transaction,
    accountId: string,
    verifiedHash: string,
    rehash: string | null,
    accountSubject: string,
    userAgent: string,
    replaced: ReplacedSession | null,
    newSessionId: string,
    newNonceHash: string,
    pending?: PendingSlot | null,
  ): Promise<PasswordSignInOutcome>;
  /**
   * POST /email/reset/complete's change (ARC-0101, ARC-0103): checks the code against the reset challenge, signs in, sets
   * the password to `hash` (clearing the failure count and any disable), ends every other session of the user with
   * reason credential_changed, records password_reset and deletes the challenge.
   */
  completePasswordReset(
    tx: Transaction,
    proof: EmailCodeProof,
    hash: string,
    accountSubject: string,
    userAgent: string,
    replaced: ReplacedSession | null,
    newSessionId: string,
    newNonceHash: string,
    pending?: PendingSlot | null,
  ): Promise<CompletePasswordResetOutcome>;
  /**
   * POST /email/password/change's change (ARC-0103): checks that the live session `sessionId` was reverified within
   * `maxAgeSeconds` (reverification.maxAgeSeconds) and uses that reverification up in the same operation as it sets or
   * replaces the password of the user's email account, ends every other session with reason credential_changed while
   * `sessionId` stays, and records password_set or password_changed. No webhook.
   */
  changePassword(tx: Transaction, sessionId: string, hash: string, maxAgeSeconds: number): Promise<ChangePasswordOutcome>;
  /**
   * POST /email/add/verify's change (ARC-0099): checks the code against the verify_address challenge the session started
   * and adds the email account, or replaces the user's email account by it (a change of address: the password moves to
   * the new account and the user's other sessions end with credential_changed), or answers that another user holds the
   * address.
   */
  completeAddEmail(tx: Transaction, proof: EmailCodeProof, sessionId: string): Promise<CompleteAddEmailOutcome>;
  /**
   * POST /email/reverify/code's change (review 15 section 5, the five points, point 1), after the route read the user's
   * address: starts a reverify challenge for the user of the live session `sessionId`, bound to that session, to the
   * address of their email account, as startEmailChallenge starts one.
   */
  startReverifyCode(tx: Transaction, sessionId: string, emailLower: string, binding: string): Promise<StartReverifyCodeOutcome>;
  /**
   * POST /email/reverify/password's change (the five points, point 1), after the route verified the password outside
   * storage: while the password of `accountId` is the session user's, still `verifiedHash` and not off, its failure count
   * goes back to 0 and the session is stamped through the reverify family's one write.
   */
  reverifyWithPassword(tx: Transaction, sessionId: string, accountId: string, verifiedHash: string): Promise<ReverifyByEmailOutcome>;
  /**
   * POST /email/reverify/verify's change (the five points, point 1; the third security review, point 2): checks the code against the reverify
   * challenge this session started and, when it is right, deletes the challenge and stamps the session through the
   * reverify family's one write.
   */
  reverifyWithCode(tx: Transaction, proof: EmailCodeProof, sessionId: string): Promise<ReverifyByEmailOutcome>;
  /**
   * POST /second-factor/reverify's change (ARC-0120): for the live session's user, accepts the authenticator's step
   * (acceptTotpStep) or uses up the backup code (consumeBackupCode, with its event and, when `notify`, its notice), then
   * stamps the session through the reverify family's one write, all in one operation.
   */
  reverifyWithSecondFactor(tx: Transaction, sessionId: string, proof: SecondFactorProof, notify: boolean): Promise<ReverifyWithSecondFactorOutcome>;
  /** POST /account/name's change (REQ-0177): sets the user's display name, already checked by isDisplayName. */
  setDisplayName(tx: Transaction, userId: string, displayName: string): Promise<SetDisplayNameOutcome>;
  /** POST /username/sign-in's read (ARC-0136): the password of the email account of the user holding `username`. */
  readUsernameSignIn(tx: Transaction, username: string): Promise<ReadUsernameSignInOutcome>;
  /**
   * Sets, changes or removes (null) a user's username, checking the name is free and writing it in one operation: POST
   * /account/username's change for the live session's user, whose change or removal of a held name needs a recent
   * reverification, which it uses up (ARC-0138); the admin's clear and the server API's setUsername by user id, with
   * the admin or null as actor (ARC-0139, ARC-0140).
   */
  changeUsername(tx: Transaction, changer: UsernameChanger, username: string | null): Promise<ChangeUsernameOutcome>;
  /** The user's authenticator row for the route handler, sealed secrets included, or null (ARC-0115). */
  readSecondFactor(tx: Transaction, userId: string): Promise<SecondFactorRow | null>;
  /**
   * Stores a new sealed authenticator secret, unconfirmed, or as the pending replacement of a confirmed one; a session's
   * start uses its recent verification up (ARC-0115).
   */
  startSecondFactor(tx: Transaction, starter: SecondFactorStarter, secretSealed: string): Promise<StartSecondFactorOutcome>;
  /**
   * Confirms the waiting secret the route matched (`matchedSealed`, its stored text) at the step its code matched, and
   * stores `currentSealed`, that secret sealed under the current key (review 20 Q9): the first authenticator with its
   * sealed backup codes, or a replacement with null. `notify` is true while email.sender is set: the notice is started.
   */
  confirmSecondFactor(
    tx: Transaction,
    userId: string,
    matchedSealed: string,
    currentSealed: string,
    step: number,
    backupCodes: readonly string[] | null,
    notify: boolean,
  ): Promise<ConfirmSecondFactorOutcome>;
  /**
   * Accepts a code's step for the confirmed secret whose stored text is `matchedSealed` once, refusing it or an earlier
   * one ever after; writes the reseal in the same operation while the row still equals its `expected`, dropping it otherwise.
   */
  acceptTotpStep(tx: Transaction, userId: string, matchedSealed: string, step: number, reseal: SecondFactorReseal | null): Promise<AcceptTotpStepOutcome>;
  /**
   * Uses up the backup code whose stored sealed text is `matchedSealedCode`, records backup_code_used and starts its
   * notice; writes the reseal, less that code, under the same condition as acceptTotpStep.
   */
  consumeBackupCode(tx: Transaction, userId: string, matchedSealedCode: string, notify: boolean, reseal: SecondFactorReseal | null): Promise<ConsumeBackupCodeOutcome>;
  /**
   * The reseal's compare-and-set (ARC-0115, ARC-0145): writes `next` only while the row's secretSealed,
   * pendingSecretSealed and backupCodeHashes all still equal `expected`.
   */
  resealSecondFactor(
    tx: Transaction,
    userId: string,
    kind: string,
    expected: SecondFactorSealedTexts,
    next: SecondFactorSealedTexts,
  ): Promise<ResealSecondFactorOutcome>;
  /** The reseal's page read over secondFactors rows (ARC-0145): at most `limit` rows after the cursor `after`. */
  readSecondFactorPage(tx: Transaction, after: string | null, limit: number): Promise<SecondFactorPage>;
  /** Replaces the backup codes' hashes, using the session's recent verification up. */
  regenerateBackupCodes(
    tx: Transaction,
    sessionId: string,
    hashes: readonly string[],
    maxAgeSeconds: number,
    notify: boolean,
  ): Promise<RegenerateBackupCodesOutcome>;
  /** Deletes the user's second factor and ends their other sessions (all of them for an admin or the command line). */
  removeSecondFactor(tx: Transaction, remover: SecondFactorRemover, notify: boolean): Promise<RemoveSecondFactorOutcome>;
  /** One run of the sweep of unconfirmed authenticators an hour old (ARC-0115). */
  sweepSecondFactors(tx: Transaction): Promise<SweepOutcome>;
  /**
   * The pending challenge the __Host-evo_signin cookie names, read only (ARC-0116, ARC-0117): the row by `challengeId`,
   * whose bindingHash must equal `bindingHash`, compared in constant time. No attempt is counted.
   */
  readSignInChallenge(tx: Transaction, challengeId: string, bindingHash: string): Promise<ReadSignInChallengeOutcome>;
  /**
   * The second step (ARC-0117, ARC-0118), as one operation: checks the proof against the challenge's user and either
   * deletes the row and makes the session as completeSignIn makes one, or counts a wrong attempt on the row and one hit on
   * each of `failureBuckets` (second_factor_user and second_factor_address), the fifth wrong attempt deleting the row.
   */
  completeSignInChallenge(
    tx: Transaction,
    challengeId: string,
    bindingHash: string,
    proof: SecondStepProof,
    failureBuckets: readonly PasswordFailureBucket[],
    userAgent: string,
    replaced: ReplacedSession | null,
    newSessionId: string,
    newNonceHash: string,
  ): Promise<CompleteSignInChallengeOutcome>;
  /** Deletes the pending challenge the cookie names, for that browser's binding only (ARC-0117). */
  cancelSignInChallenge(tx: Transaction, challengeId: string, bindingHash: string): Promise<CancelSignInChallengeOutcome>;
  /** One run of the sweep of expired pending challenges (ARC-0116). */
  sweepSignInChallenges(tx: Transaction): Promise<SweepOutcome>;
}

export type OperationName = keyof Operations;

/** Every operation name, in the order of ARC-0005. */
export const OPERATION_NAMES = Object.freeze([
  "completeSignIn",
  "exchangeRefresh",
  "signOut",
  "reverifyStart",
  "revokeSession",
  "revokeAllSessions",
  "reverify",
  "banUser",
  "unbanUser",
  "setPublicMetadata",
  "setPrivateMetadata",
  "deleteUserStart",
  "cleanupBatch",
  "sweepRateLimits",
  "sweepAuthEvents",
  "sweepSessions",
  "hitRateLimit",
  "recordEvent",
  "getUser",
  "listUsers",
  "getSelf",
  "listSessions",
  "checkSession",
  "adminListUsers",
  "adminGetUser",
  "adminListSessions",
  "adminListEvents",
  "linkAccount",
  "unlinkAccount",
  "issueAuthCode",
  "redeemAuthCode",
  "sweepAuthCodes",
  "listPasskeys",
  "getPasskeyByCredentialHash",
  "addPasskey",
  "passkeySignIn",
  "renamePasskey",
  "removePasskey",
  "reverifyWithPasskey",
  "createOrganization",
  "getOrganization",
  "listOrganizations",
  "updateOrganization",
  "deleteOrganization",
  "addMember",
  "setMemberRole",
  "removeMember",
  "leaveOrganization",
  "listMembers",
  "listMyOrganizations",
  "getMembership",
  "setActiveOrganization",
  "setOrganizationPublicMetadata",
  "setOrganizationPrivateMetadata",
  "adminListOrganizations",
  "organizationCleanupBatch",
  "createInvitation",
  "revokeInvitation",
  "listInvitations",
  "previewInvitation",
  "acceptInvitation",
  "sweepInvitations",
  "startEmailChallenge",
  "claimEmailChallenge",
  "completeEmailSignIn",
  "sweepEmailChallenges",
  "verifyPasskeySignUp",
  "readPasskeySignUp",
  "completePasskeySignUp",
  "startAddEmail",
  "readPassword",
  "recordPasswordFailure",
  "checkResetCode",
  "passwordSignIn",
  "completePasswordReset",
  "changePassword",
  "completeAddEmail",
  "startReverifyCode",
  "reverifyWithPassword",
  "reverifyWithCode",
  "reverifyWithSecondFactor",
  "setDisplayName",
  "readUsernameSignIn",
  "changeUsername",
  "readSecondFactor",
  "startSecondFactor",
  "confirmSecondFactor",
  "acceptTotpStep",
  "consumeBackupCode",
  "regenerateBackupCodes",
  "removeSecondFactor",
  "sweepSecondFactors",
  "resealSecondFactor",
  "readSecondFactorPage",
  "readSignInChallenge",
  "completeSignInChallenge",
  "cancelSignInChallenge",
  "sweepSignInChallenges",
] as const satisfies readonly OperationName[]);

// Compile-time check that OPERATION_NAMES lists every operation: this fails to compile if one is missing.
type AssertNever<T extends never> = T;
export type OperationNamesAreComplete = AssertNever<Exclude<OperationName, (typeof OPERATION_NAMES)[number]>>;

type WithoutTransaction<F> = F extends (tx: Transaction, ...args: infer A) => infer R ? (...args: A) => R : never;

/** The one event a caller outside a flow may record through the storage interface: a refused redirect (ARC-0014). */
type RedirectFallbackEvent = { readonly type: "redirect_fallback" };

/**
 * What an adapter exposes: every operation of `Operations` without the transaction, each run atomically and
 * serializably. recordEvent is narrowed to the redirect_fallback event. An audit trail is only worth something if an
 * event such as sign_in or user_banned can come only from the flow that performs the change, in the same operation;
 * the route helper recordRedirectFallback is the one caller that records an event outside a flow, and it records only
 * this one. The flow function recordEvent that the other flows call stays general.
 */
export type Storage = { readonly [K in Exclude<OperationName, "recordEvent">]: WithoutTransaction<Operations[K]> } & {
  readonly recordEvent: (event: RedirectFallbackEvent) => Promise<RecordEventOutcome>;
};
