// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 REQ-0068 ARC-0005 IMP-0008
// The record types and index names of ARC-0005 and REQ-0020. Times are milliseconds since the epoch. There is
// no OAuth state record and no refresh token table: a sign-in attempt lives only in the sealed cookie, and a
// session row holds the nonce hashes its grace window needs.

/** A JSON value: what a metadata object may hold. */
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** publicMetadata and privateMetadata: a JSON object. The generics of REQ-0068 are layered on by the API task. */
export type Metadata = { readonly [key: string]: JsonValue };

/** The reasons a session is revoked (ARC-0014). */
export const REVOKE_REASONS = Object.freeze([
  "sign_out",
  "self",
  "admin",
  "revoke_all",
  "ban",
  "refresh_reuse",
  "replaced",
  "delete",
  "sign_failed",
  "credential_removed",
  "credential_changed",
] as const);
export type RevokeReason = (typeof REVOKE_REASONS)[number];

/** The auth event types (ARC-0014). */
export const AUTH_EVENT_TYPES = Object.freeze([
  "sign_in",
  "sign_out",
  "refresh_reuse",
  "refresh_grace_reuse",
  "session_revoked",
  "user_banned",
  "user_unbanned",
  "user_deleted",
  "reverified",
  "redirect_fallback",
  "account_linked",
  "account_unlinked",
  "passkey_added",
  "passkey_removed",
  "organization_created",
  "organization_deleted",
  "member_added",
  "member_removed",
  "member_role_changed",
  "invitation_created",
  "invitation_revoked",
  "invitation_accepted",
  "sign_up",
  "password_set",
  "password_changed",
  "password_reset",
  "password_disabled",
  "second_factor_enabled",
  "second_factor_replaced",
  "second_factor_removed",
  "backup_codes_regenerated",
  "backup_code_used",
  "username_changed",
] as const);
export type AuthEventType = (typeof AUTH_EVENT_TYPES)[number];

/** The auth events about an organisation (ARC-0087): each carries the organisation's id, and no other event does. */
export const ORGANIZATION_EVENT_TYPES = Object.freeze([
  "organization_created",
  "organization_deleted",
  "member_added",
  "member_removed",
  "member_role_changed",
  "invitation_created",
  "invitation_revoked",
  "invitation_accepted",
] as const satisfies readonly AuthEventType[]);

/** users. The document id (`_id`) is the user's id. */
export interface UserFields {
  displayName: string;
  avatarUrl: string | null;
  createdAt: number;
  updatedAt: number;
  bannedAt?: number | undefined;
  deletedAt?: number | undefined;
  revokedAllAt?: number | undefined;
  publicMetadata: Metadata;
  privateMetadata: Metadata;
  /** The email of the user's primary account, the earliest linked; display data only (ARC-0044). */
  email?: string | undefined;
  /** The organisation the user's last session had active, where a new session starts (ARC-0081, ARC-0083). */
  lastActiveOrganizationId?: string | undefined;
  /**
   * The user handle of a person made by passkey sign-up (ARC-0126, REQ-0196): 22-character base64url text, written only
   * by completePasskeySignUp when it creates the user, never added or changed afterwards, and cleared when the user is
   * deleted. Every passkey of theirs carries it as WebAuthn's user.id; a user without one uses their _id.
   */
  passkeyUserHandle?: string | undefined;
  /**
   * The user's username (review 18 sections 3 and 4, ARC-0135): a second name for their email account's password, in its
   * stored form (lower-case, by the username rule), unique across users through by_username. Set, changed and removed
   * only by changeUsername, which checks the name is free and writes it in one operation; kept while the user is banned
   * or has no email account; cleared when deletion starts, freeing it.
   */
  username?: string | undefined;
}

/**
 * accounts: one provider account linked to a user, found by (provider, providerUserId) only. `email` and
 * `emailVerified` are display data the provider gave (ARC-0044); an absent emailVerified reads as false
 * (emailVerifiedOf). `loginLower` and `emailLower` are searchForm of login and email, written by completeSignIn beside
 * them and never taken from outside; a row written before they existed gets them at its next sign-in.
 */
export interface AccountFields {
  userId: string;
  provider: string;
  providerUserId: string;
  login: string;
  linkedAt: number;
  email?: string | undefined;
  emailVerified?: boolean | undefined;
  loginLower?: string | undefined;
  emailLower?: string | undefined;
}

/**
 * The form a login or email is stored in for an exact search, and the form a search term is put in before it is
 * compared: String.prototype.toLowerCase, which uses no locale, so the same text gives the same form on every
 * server (review 11 section D). The displayed values keep their case.
 */
export function searchForm(text: string): string {
  return text.toLowerCase();
}

/** An index range over search forms: from `gte` up to, and not including, `lt`; no `lt` means no upper bound. */
export interface PrefixRange {
  readonly gte: string;
  readonly lt?: string;
}

/**
 * The index range of the search forms that start with searchForm(term) (review 14 section 15.2), computed here once
 * so no adapter computes it: from that form up to, and not including, the form with its last character replaced by
 * the next one. A character is a code point, the order the SQLite and Convex adapters compare text in (UTF-8 bytes),
 * so the bound never splits a surrogate pair; after U+D7FF the next is U+E000. A last character with no next one
 * (U+10FFFF) is dropped and the one before it moved on instead; with none left there is no upper bound.
 */
export function prefixRange(term: string): PrefixRange {
  const gte = searchForm(term);
  const characters = Array.from(gte);
  while (characters.length > 0) {
    const last = (characters.pop() as string).codePointAt(0) as number;
    if (last < 0x10ffff) return { gte, lt: characters.join("") + String.fromCodePoint(last === 0xd7ff ? 0xe000 : last + 1) };
  }
  return { gte };
}

/** An account's emailVerified as a reader sees it: true only when the stored value is true, so an old row reads false. */
export function emailVerifiedOf(account: Pick<AccountFields, "emailVerified">): boolean {
  return account.emailVerified === true;
}

/**
 * sessions. `sessionId` is 16 random bytes as 22 base64url characters, made by the caller before the row exists;
 * `currentNonceHashes` holds the usable tokens of `currentGeneration`, `previousNonceHash` the token that started
 * the last normal rotation and `previousUsedAt` when it was first used (ARC-0008). `purgeAt` is when the row may be
 * deleted: expiresAt plus authEvents.retentionSeconds at creation, brought forward to revokedAt plus that retention on
 * revocation (ARC-0036), and never earlier than `eventsUntil`, the latest expiresAt of any auth event that names the
 * session, raised in the same write as each such event, so no event outlives the row it names.
 */
export interface SessionFields {
  sessionId: string;
  userId: string;
  createdAt: number;
  lastActiveAt: number;
  lastVerifiedAt?: number | undefined;
  expiresAt: number;
  purgeAt: number;
  eventsUntil: number;
  revokedAt?: number | undefined;
  revokeReason?: RevokeReason | undefined;
  userAgent: string;
  currentGeneration: number;
  currentNonceHashes: readonly string[];
  previousNonceHash?: string | undefined;
  previousUsedAt?: number | undefined;
  /** The session's active organisation, if any (ARC-0081, ARC-0083). */
  activeOrganizationId?: string | undefined;
  /**
   * Set when the user removed a way of signing in from this session (an unlink or a passkey removal, review 14
   * section 16.2): the users.revokedAllAt that removal wrote, which ends every other session of the user but leaves
   * this one live. A later revoke-all writes a later revokedAllAt, which this no longer equals, so it ends this session.
   */
  sparedAt?: number | undefined;
}

/** rateLimits: one fixed window per key. */
export interface RateLimitFields {
  key: string;
  windowStart: number;
  count: number;
  expiresAt: number;
}

/** cleanupJobs: the singleton guard of a batched sweep, holding the id of its scheduled job (ARC-0036). */
export interface CleanupJobFields {
  key: string;
  jobId: string;
}

/**
 * authEvents: an audit row; `expiresAt` is `at` plus the retention setting when the row is written. `actorUserId` is
 * set only on an event an admin route wrote: the admin who acted, beside `userId`, the user the event is about. Such a
 * row belongs to the actor, so deleting the user it names keeps it until it expires (ARC-0045). `provider` and
 * `providerUserId` are set only on account_linked and account_unlinked: the provider account that was linked or
 * unlinked, with the bounds of the account fields (ARC-0048). `organizationId` is set on the organisation events, and
 * only those (ORGANIZATION_EVENT_TYPES, ARC-0087).
 */
export interface AuthEventFields {
  type: AuthEventType;
  userId?: string | undefined;
  sessionId?: string | undefined;
  reason?: RevokeReason | undefined;
  actorUserId?: string | undefined;
  provider?: string | undefined;
  providerUserId?: string | undefined;
  organizationId?: string | undefined;
  at: number;
  expiresAt: number;
}

/**
 * authCodes: one authorization code of the hub (ARC-0052). The code itself is 32 random bytes in base64url, given only
 * to the browser in the redirect; the row holds its SHA-256 in base64url as `codeHash`, never the code. The code is
 * bound to the client id, the exact redirect_uri, the PKCE challenge and the nonce of the authorize request that made
 * it; `authTime` is when the user last signed in at the hub, the later of the session's createdAt and lastVerifiedAt.
 * `expiresAt` is the issue time plus 60 seconds. A row is used once: redemption deletes it.
 */
export interface AuthCodeFields {
  codeHash: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  nonce: string;
  userId: string;
  authTime: number;
  expiresAt: number;
}

/**
 * passkeys: one WebAuthn credential a signed-in user added (ARC-0076). `credentialId` is the credential id in
 * base64url, as the browser gave it; `credentialIdHash` is the SHA-256 of that text in base64url, made by the caller
 * because a flow never hashes, and is how a sign-in finds the row (by_credentialIdHash, unique). `publicKey` is the
 * credential's COSE key in base64url and `algorithm` its COSE algorithm, -7 (ES256) or -257 (RS256). `signCount` is the
 * highest signature counter seen; `transports` the strings the browser gave, stored and handed back unread;
 * `backupEligible` and `backedUp` the authenticator's two backup flags from the latest ceremony. `name` is 1 to 64
 * characters with no control character (isPasskeyName). `lastUsedAt` is set by each sign-in or reverification with it.
 */
export interface PasskeyFields {
  userId: string;
  credentialId: string;
  credentialIdHash: string;
  publicKey: string;
  algorithm: number;
  signCount: number;
  transports: readonly string[];
  backupEligible: boolean;
  backedUp: boolean;
  name: string;
  createdAt: number;
  lastUsedAt?: number | undefined;
}

/** The longest passkey name, in characters (code points). */
export const MAX_PASSKEY_NAME_LENGTH = 64;

/**
 * True for a passkey name a flow stores (ARC-0076): 1 to 64 characters, counted as code points, none of them a control
 * character (U+0000 to U+001F, U+007F to U+009F) and no unpaired surrogate.
 */
export function isPasskeyName(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  let count = 0;
  for (const character of value) {
    count += 1;
    if (count > MAX_PASSKEY_NAME_LENGTH) return false;
    const point = character.codePointAt(0) as number;
    if (point < 0x20 || (point >= 0x7f && point <= 0x9f) || (point >= 0xd800 && point <= 0xdfff)) return false;
  }
  return true;
}

/**
 * organizations: a group of an app's users (ARC-0081). `slug` is unique (isOrganizationSlug), `name` is display text
 * (isOrganizationName), `imageUrl` an https URL or null (isOrganizationImageUrl). `createdBy` is the user who created
 * it, kept after that user leaves or is deleted. publicMetadata and privateMetadata are set by the server API only.
 * `memberCount` is the number of the organisation's memberships rows, written in the same operation as every insert and
 * delete of one (review 14 section 12 ruling 3). It is required on every adapter, and no count is worked out from the
 * memberships when a row is read (review 14 section 13 ruling 4).
 */
export interface OrganizationFields {
  name: string;
  slug: string;
  imageUrl: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  publicMetadata: Metadata;
  privateMetadata: Metadata;
  memberCount: number;
}

/**
 * memberships: one user in one organisation with one role (ARC-0081). `role` is a key of organizations.roles when it
 * was written; a role that has since left the config holds no permissions (ARC-0082). One row per organisation and user.
 */
export interface MembershipFields {
  organizationId: string;
  userId: string;
  role: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * invitations: a single-use link to join an organisation with a role (ARC-0081, ARC-0084). `tokenHash` is the SHA-256 of
 * the token in base64url, never the token. `invitedBy` is the user it is from and `issuer` how it was made: `member` on the
 * member's route, `admin` on the app admin's route, `api` by the server API. Accept and preview re-check that the issuer
 * may still grant the role (review 14 section 16.1). A row is deleted when it is accepted or revoked, and a sweep
 * removes expired ones.
 */
export interface InvitationFields {
  organizationId: string;
  role: string;
  tokenHash: string;
  invitedBy: string;
  issuer: InvitationIssuer;
  createdAt: number;
  expiresAt: number;
}

/** Who made an invitation: a member on the member's route, an app admin on the admin route, or the server API. */
export type InvitationIssuer = "member" | "admin" | "api";

/** The longest organisation slug, in characters. */
export const MAX_ORGANIZATION_SLUG_LENGTH = 40;
/** The longest organisation name, in characters (code points). */
export const MAX_ORGANIZATION_NAME_LENGTH = 64;
/** The longest organisation image URL, in characters. */
export const MAX_ORGANIZATION_IMAGE_URL_LENGTH = 2048;

const ORGANIZATION_SLUG = /^[a-z0-9-]{1,40}$/;
const VISIBLE_ASCII = /^[\x21-\x7e]+$/;

/** True for an organisation slug (ARC-0081): 1 to 40 characters, each a lower-case letter a to z, a digit or -. */
export function isOrganizationSlug(value: unknown): value is string {
  return typeof value === "string" && ORGANIZATION_SLUG.test(value);
}

/** True for display text of 1 to `max` code points with no control character and no unpaired surrogate. */
function isDisplayText(value: unknown, max: number): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  let count = 0;
  for (const character of value) {
    count += 1;
    if (count > max) return false;
    const point = character.codePointAt(0) as number;
    if (point < 0x20 || (point >= 0x7f && point <= 0x9f) || (point >= 0xd800 && point <= 0xdfff)) return false;
  }
  return true;
}

/** True for an organisation name: 1 to 64 characters, counted as code points, with no control character. */
export function isOrganizationName(value: unknown): value is string {
  return isDisplayText(value, MAX_ORGANIZATION_NAME_LENGTH);
}

/**
 * True for an organisation image URL: null, or an absolute https URL of at most 2,048 visible ASCII characters (U+0021
 * to U+007E), so it can be shown as an image source and never runs as a script.
 */
export function isOrganizationImageUrl(value: unknown): value is string | null {
  if (value === null) return true;
  if (typeof value !== "string" || value.length > MAX_ORGANIZATION_IMAGE_URL_LENGTH || !VISIBLE_ASCII.test(value)) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * The five system permissions core fixes (ARC-0082). A role in organizations.roles holds some of these and app
 * permissions of the form feature:action; the operations check only these five.
 */
export const SYSTEM_PERMISSIONS = Object.freeze([
  "org:profile:manage",
  "org:profile:delete",
  "org:memberships:read",
  "org:memberships:manage",
  "org:invitations:manage",
] as const);
export type SystemPermission = (typeof SYSTEM_PERMISSIONS)[number];

/** A role key (ARC-0082): a lower-case letter, then lower-case letters, digits, - and _, at most 32 characters. */
export const ROLE_KEY_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

/**
 * What an email challenge is for (review 15 sections 1 and 2): signing in, signing up, verifying an address, a reset, the
 * notice that a password was turned off after 100 failures in a row (review 15 section 5, the twelve readings, point 9),
 * a row that carries no code and no link and only takes that notice through the email job, and confirming the identity of
 * a signed-in user by a code sent to their own address (reverify; the five points of the screens, point 1). The six
 * second-factor purposes are notices too (review 16 sections 13 to 15, ARC-0094): each row carries no code and no link,
 * goes to the address of the user's email account and names its message and wording: second_factor_enabled; the
 * person's own removal (second_factor_removed) and an administrator's or the command line's
 * (second_factor_removed_by_admin); backup_code_used, with the count of codes left fixed when the code was used; and
 * second_factor_changed's two lines, a replaced authenticator (authenticator_replaced) and new backup codes
 * (backup_codes_regenerated). sign_up_passkey is passkey sign-up's proof of the address (ARC-0126): its code or link is
 * proved at the sign-up options route, which sets verifiedAt and the new person's handle, and the row is deleted when the
 * passkey is stored and the account made.
 */
export const EMAIL_CHALLENGE_PURPOSES = Object.freeze([
  "sign_in",
  "sign_up",
  "verify_address",
  "reset_password",
  "password_disabled",
  "reverify",
  "second_factor_enabled",
  "second_factor_removed",
  "second_factor_removed_by_admin",
  "backup_code_used",
  "authenticator_replaced",
  "backup_codes_regenerated",
  "sign_up_passkey",
] as const);
export type EmailChallengePurpose = (typeof EMAIL_CHALLENGE_PURPOSES)[number];

/**
 * emailChallenges: one code and link sent to an address (ARC-0096). `emailLower` is the address as normalizeEmail gives
 * it. `codeHash` and `linkHash` are HMAC-SHA-256 values in base64url made by the email job with the key of the
 * email-challenge HKDF label, never the code, the link token or the link (review 15 section 1). The route writes the row
 * without them; the job sets both at once, and only when a message is sent, so a row without them is one nothing was
 * sent for, and every code and link meets the generic refusal (review 15 section 5, the code route's timing).
 * `binding` is the random id the sealed email cookie of the browser that asked holds beside the row's id. `attempts`
 * counts wrong codes; the fifth deletes the row. `userId` is the signed-in user a verify_address or reverify challenge is for and `sessionId` the session that
 * started it, which alone may complete it (review 15 section 5, the twelve readings, point 8); `pendingPasswordHash` is the hash of the
 * password a sign_up challenge holds until its code is used (ARC-0099). A flow refuses a row at or past `expiresAt`, and a sweep removes it.
 */
export interface EmailChallengeFields {
  purpose: EmailChallengePurpose;
  emailLower: string;
  userId?: string | undefined;
  sessionId?: string | undefined;
  codeHash?: string | undefined;
  linkHash?: string | undefined;
  attempts: number;
  binding: string;
  pendingPasswordHash?: string | undefined;
  /**
   * sign_up only (review 18 sections 4 and 5, ARC-0135, ARC-0137): the username the person chose on the sign-up card, in
   * its stored form (lower-case, by the username rule), held until the code or link is verified. Not indexed: nothing
   * reads a challenge by it, and nothing before completion looks the name up, so no answer before the mailbox is proved
   * says whether it is taken. Completion sets it on the new user while usernames.enabled is on and no other user holds it.
   */
  pendingUsername?: string | undefined;
  /**
   * The backup codes left when a backup code was used, on a backup_code_used notice only: fixed when the code was used,
   * so the notice says it even if the factor has gone by the time the job sends it (review 16 section 15 point 5).
   */
  codesLeft?: number | undefined;
  /**
   * sign_up_passkey only (ARC-0126): when the code or link was proved, in milliseconds. Set once, by verifyPasskeySignUp,
   * which also removes both hashes, sets attempts back to 0 and gives the row 5 more minutes.
   */
  verifiedAt?: number | undefined;
  /**
   * sign_up_passkey only (ARC-0126, REQ-0196): the new person's user handle, 16 random bytes as 22-character base64url
   * text, made by the route when the proof is right and kept for the ceremony and any retry.
   */
  userHandle?: string | undefined;
  /**
   * sign_up_passkey only (ARC-0129): when the email job sent the existing_account_notice instead of a code. The row is
   * kept without hashes, so every code counts as wrong as for any other address, and a rerun of the job sends nothing.
   */
  noticedAt?: number | undefined;
  expiresAt: number;
}

/**
 * passwords: the password of one email account (ARC-0102, review 15 section 2). `hash` is the self-describing string
 * hashPassword made outside storage, never the password. `failedCount` counts consecutive failed sign-ins and goes back
 * to 0 on a success; at 100 `disabledAt` is set and password sign-in is refused until a reset by email clears both.
 * `updatedAt` is when a person last set the password (sign-up, reset or change): a failure, a rehash or a change of address
 * leaves it, so GET /me can show it as the password's last change (review 15 section 5, the five points, point 2). The
 * table is kept apart from accounts, so no account view, webhook payload, event or log line carries a hash: a reader
 * outside the password flows sees only whether a password is set and whether it is disabled.
 */
export interface PasswordFields {
  userId: string;
  accountId: string;
  hash: string;
  failedCount: number;
  disabledAt?: number | undefined;
  updatedAt: number;
}

/** The kinds of second factor a secondFactors row holds: an authenticator app's codes (TOTP) only. */
export type SecondFactorKind = "totp";

/**
 * secondFactors: one user's authenticator and backup codes (ARC-0115, review 16 sections 3, 4 and 15). One row per
 * (userId, kind). `secretSealed` is the authenticator secret sealed with AES-GCM under the key derived from
 * EVO_AUTH_SECOND_FACTOR_KEY, never the secret; `lastUsedStep` is the last 30-second step a code was accepted for, null
 * until one is; `confirmedAt` is when the authenticator was first confirmed, the "enabledAt" the reads show, absent
 * while the row is unconfirmed; `backupCodeHashes` the keyed hashes of the backup codes left, never a code.
 * `pendingSecretSealed` and `pendingCreatedAt` hold a replacement authenticator that waits for its confirmation while the
 * confirmed one keeps working (review 16 section 15 point 1). No view, event, payload or log line carries a secret, a
 * sealed secret, a code or a hash.
 */
export interface SecondFactorFields {
  userId: string;
  kind: SecondFactorKind;
  secretSealed: string;
  lastUsedStep: number | null;
  confirmedAt?: number | undefined;
  backupCodeHashes: readonly string[];
  createdAt: number;
  pendingSecretSealed?: string | undefined;
  pendingCreatedAt?: number | undefined;
}

/** Which first factor a pending sign-in challenge follows (ARC-0116). */
export const FIRST_FACTORS = Object.freeze(["password", "email_code", "email_link", "provider", "reset"] as const);
export type FirstFactor = (typeof FIRST_FACTORS)[number];

/**
 * signInChallenges: the pending step between a correct first factor and the second (ARC-0116, review 16 sections 2 and
 * 13). `challengeId` is 16 random bytes as 22 base64url characters, made by the caller as a session id is, and the one
 * the sealed __Host-evo_signin cookie names (by_challengeId, unique); `bindingHash` is the base64url
 * SHA-256 of the 32 random bytes the cookie carries beside it, made by the caller, never the binding. `firstFactor` says
 * which first factor passed and `provider` and `providerUserId` the provider account, for a provider sign-in only.
 * `attempts` counts wrong second steps, 0 to 5; the fifth deletes the row. `redirect` is where the first factor was
 * heading, already checked by checkRedirectTarget, or absent for a JSON first factor. `setupOnly` is true when the user
 * must set up an authenticator under secondFactor.required and has no way to pass a step. `expiresAt` is ten minutes
 * after `createdAt`. The row holds no token, code, secret or session id, and works once: completing and cancelling
 * delete it.
 */
export interface SignInChallengeFields {
  challengeId: string;
  userId: string;
  firstFactor: FirstFactor;
  provider?: string | undefined;
  providerUserId?: string | undefined;
  bindingHash: string;
  attempts: number;
  redirect?: string | undefined;
  setupOnly: boolean;
  expiresAt: number;
  createdAt: number;
}

/** The tables and the fields of a row in each. */
export interface TableFields {
  users: UserFields;
  accounts: AccountFields;
  sessions: SessionFields;
  rateLimits: RateLimitFields;
  cleanupJobs: CleanupJobFields;
  authEvents: AuthEventFields;
  authCodes: AuthCodeFields;
  passkeys: PasskeyFields;
  organizations: OrganizationFields;
  memberships: MembershipFields;
  invitations: InvitationFields;
  emailChallenges: EmailChallengeFields;
  passwords: PasswordFields;
  secondFactors: SecondFactorFields;
  signInChallenges: SignInChallengeFields;
}
export type TableName = keyof TableFields;

export const TABLE_NAMES = Object.freeze([
  "users",
  "accounts",
  "sessions",
  "rateLimits",
  "cleanupJobs",
  "authEvents",
  "authCodes",
  "passkeys",
  "organizations",
  "memberships",
  "invitations",
  "emailChallenges",
  "passwords",
  "secondFactors",
  "signInChallenges",
] as const);

/** A stored row: its fields, its document id and the time it was inserted. */
export type Doc<T extends TableName> = Readonly<TableFields[T]> & {
  readonly _id: string;
  readonly _creationTime: number;
};

export type UserDoc = Doc<"users">;
export type AccountDoc = Doc<"accounts">;
export type SessionDoc = Doc<"sessions">;
export type RateLimitDoc = Doc<"rateLimits">;
export type CleanupJobDoc = Doc<"cleanupJobs">;
export type AuthEventDoc = Doc<"authEvents">;
export type AuthCodeDoc = Doc<"authCodes">;
export type PasskeyDoc = Doc<"passkeys">;
export type OrganizationDoc = Doc<"organizations">;
export type MembershipDoc = Doc<"memberships">;
export type InvitationDoc = Doc<"invitations">;
export type EmailChallengeDoc = Doc<"emailChallenges">;
export type PasswordDoc = Doc<"passwords">;
export type SecondFactorDoc = Doc<"secondFactors">;
export type SignInChallengeDoc = Doc<"signInChallenges">;

/**
 * Index names and their fields, in order. `by_creationTime` is not a schema index: every table has it, ordered by
 * insertion, which is how a flow pages through a table (listUsers).
 */
export const INDEXES = Object.freeze({
  users: Object.freeze({ by_bannedAt: ["bannedAt"], by_username: ["username"], by_creationTime: ["_creationTime"] }),
  accounts: Object.freeze({
    by_provider_providerUserId: ["provider", "providerUserId"],
    by_userId: ["userId"],
    // The admin's exact search by login and by email (ARC-0045). A row without the lowercase form is in neither
    // range an equality reads, so it is found from its next sign-in on.
    by_loginLower: ["loginLower"],
    by_emailLower: ["emailLower"],
    by_creationTime: ["_creationTime"],
  }),
  sessions: Object.freeze({
    by_sessionId: ["sessionId"],
    by_userId: ["userId"],
    by_purgeAt: ["purgeAt"],
    by_creationTime: ["_creationTime"],
  }),
  rateLimits: Object.freeze({ by_key: ["key"], by_expiresAt: ["expiresAt"], by_creationTime: ["_creationTime"] }),
  cleanupJobs: Object.freeze({ by_key: ["key"], by_creationTime: ["_creationTime"] }),
  authEvents: Object.freeze({
    by_at: ["at"],
    by_userId: ["userId"],
    by_userId_actorUserId: ["userId", "actorUserId"],
    by_expiresAt: ["expiresAt"],
    by_creationTime: ["_creationTime"],
  }),
  authCodes: Object.freeze({ by_codeHash: ["codeHash"], by_expiresAt: ["expiresAt"], by_creationTime: ["_creationTime"] }),
  passkeys: Object.freeze({ by_userId: ["userId"], by_credentialIdHash: ["credentialIdHash"], by_creationTime: ["_creationTime"] }),
  organizations: Object.freeze({ by_slug: ["slug"], by_creationTime: ["_creationTime"] }),
  memberships: Object.freeze({
    by_organizationId_userId: ["organizationId", "userId"],
    by_userId: ["userId"],
    by_organizationId: ["organizationId"],
    by_creationTime: ["_creationTime"],
  }),
  invitations: Object.freeze({
    by_tokenHash: ["tokenHash"],
    by_organizationId: ["organizationId"],
    by_expiresAt: ["expiresAt"],
    by_creationTime: ["_creationTime"],
  }),
  emailChallenges: Object.freeze({
    by_linkHash: ["linkHash"],
    by_emailLower: ["emailLower"],
    by_expiresAt: ["expiresAt"],
    by_userId: ["userId"],
    by_creationTime: ["_creationTime"],
  }),
  passwords: Object.freeze({ by_accountId: ["accountId"], by_creationTime: ["_creationTime"] }),
  // by_confirmedAt_createdAt is the sweep's: an absent confirmedAt sorts first, so equality on it reads only the
  // unconfirmed rows, oldest first, whatever the number of confirmed ones.
  secondFactors: Object.freeze({
    by_userId_kind: ["userId", "kind"],
    by_confirmedAt_createdAt: ["confirmedAt", "createdAt"],
    by_creationTime: ["_creationTime"],
  }),
  signInChallenges: Object.freeze({
    by_challengeId: ["challengeId"],
    by_expiresAt: ["expiresAt"],
    by_userId: ["userId"],
    by_creationTime: ["_creationTime"],
  }),
} as const);

export type IndexName<T extends TableName> = keyof (typeof INDEXES)[T] & string;

/** The indexes an adapter keeps unique: an insert that repeats the values of one is refused. */
export const UNIQUE_INDEXES = Object.freeze({
  // A user without a username holds no entry in it, as for every unique index over an optional field.
  users: Object.freeze(["by_username"] as const),
  accounts: Object.freeze(["by_provider_providerUserId"] as const),
  sessions: Object.freeze(["by_sessionId"] as const),
  authCodes: Object.freeze(["by_codeHash"] as const),
  passkeys: Object.freeze(["by_credentialIdHash"] as const),
  organizations: Object.freeze(["by_slug"] as const),
  memberships: Object.freeze(["by_organizationId_userId"] as const),
  invitations: Object.freeze(["by_tokenHash"] as const),
  emailChallenges: Object.freeze(["by_linkHash"] as const),
  passwords: Object.freeze(["by_accountId"] as const),
  secondFactors: Object.freeze(["by_userId_kind"] as const),
  signInChallenges: Object.freeze(["by_challengeId"] as const),
} as const);
