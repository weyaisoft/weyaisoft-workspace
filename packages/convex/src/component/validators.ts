// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0051 REQ-0072 ARC-0005 ARC-0013 ARC-0015 ARC-0036 IMP-0016
// The validators of the component's tables and function arguments (REQ-0020, ARC-0005, ARC-0015). Every object
// validator is exact: Convex refuses a field it does not name. Arguments carry hashes, ids, generations and request
// data only, never a token, a key or a raw address. The only v.any() is the value inside a metadata object, which is
// JSON the app defines; the metadata flows refuse anything that is not plain JSON. Row ids travel as strings, not
// v.id(), so an id of another table reaches the transaction adapter, which answers it as a missing row (transaction.ts).
// The type checks at the end fail the build when a field is added to or removed from core's records, settings or
// hooks without the same change here.

import { v, type Infer, type VLiteral, type VUnion } from "convex/values";
import {
  AUTH_EVENT_TYPES,
  EMAIL_CHALLENGE_PURPOSES,
  FIRST_FACTORS,
  REVOKE_REASONS,
  type Hooks,
  type OrganizationActor,
  type OrganizationPolicy,
  type SecondFactorRemover,
  type SecondFactorStarter,
  type UsernameChanger,
  type PendingSlot,
  type SecondStepProof,
  type StorageSettings,
  type TableFields,
  type TableName,
} from "@evo-auth/core/storage";

/** A validator accepting exactly the strings of one of core's frozen lists. */
function oneOf<T extends string>(values: readonly T[]): VUnion<T, VLiteral<T, "required">[], "required"> {
  const literals = values.map((value) => v.literal(value));
  const [first, second, ...rest] = literals;
  if (first === undefined || second === undefined) throw new Error("a union needs at least two values");
  return v.union(first, second, ...rest) as unknown as VUnion<T, VLiteral<T, "required">[], "required">;
}

/** One of core's revoke reasons. */
export const revokeReason = oneOf(REVOKE_REASONS);

/** A metadata object: string keys, app-defined JSON values. */
export const metadata = v.record(v.string(), v.any());

/** The fields of each table, as REQ-0020 and core's record types name them. */
export const tableFields = {
  users: {
    displayName: v.string(),
    avatarUrl: v.union(v.string(), v.null()),
    createdAt: v.number(),
    updatedAt: v.number(),
    bannedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    revokedAllAt: v.optional(v.number()),
    publicMetadata: metadata,
    privateMetadata: metadata,
    // The primary account's email, display data only (ARC-0044). Optional, so rows written before it need no backfill.
    email: v.optional(v.string()),
    // Where a new session starts its active organisation (ARC-0081). Optional, so rows written before it need no backfill.
    lastActiveOrganizationId: v.optional(v.string()),
    // A passkey sign-up's user handle (ARC-0126), written only when such a user is created. Optional, so rows written
    // before it need no backfill.
    passkeyUserHandle: v.optional(v.string()),
    // The user's username (review 18 section 4, ARC-0135), unique through by_username. Optional, so rows written before
    // it need no backfill.
    username: v.optional(v.string()),
  },
  accounts: {
    userId: v.string(),
    provider: v.string(),
    providerUserId: v.string(),
    login: v.string(),
    linkedAt: v.number(),
    // Display data and its lowercase search forms (ARC-0044), all optional: an old row reads emailVerified false and
    // gets loginLower at its next sign-in.
    email: v.optional(v.string()),
    emailVerified: v.optional(v.boolean()),
    loginLower: v.optional(v.string()),
    emailLower: v.optional(v.string()),
  },
  sessions: {
    sessionId: v.string(),
    userId: v.string(),
    createdAt: v.number(),
    lastActiveAt: v.number(),
    lastVerifiedAt: v.optional(v.number()),
    expiresAt: v.number(),
    purgeAt: v.number(),
    eventsUntil: v.number(),
    revokedAt: v.optional(v.number()),
    revokeReason: v.optional(revokeReason),
    userAgent: v.string(),
    currentGeneration: v.number(),
    currentNonceHashes: v.array(v.string()),
    previousNonceHash: v.optional(v.string()),
    previousUsedAt: v.optional(v.number()),
    // The session's active organisation (ARC-0081). Optional, so rows written before it need no backfill.
    activeOrganizationId: v.optional(v.string()),
    // Set on the session a credential removal was made from, which that removal's revoke-all leaves live (review 14
    // section 16.2). Optional, so rows written before it need no backfill.
    sparedAt: v.optional(v.number()),
  },
  rateLimits: {
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
    expiresAt: v.number(),
  },
  cleanupJobs: {
    key: v.string(),
    jobId: v.string(),
  },
  authEvents: {
    type: oneOf(AUTH_EVENT_TYPES),
    userId: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    reason: v.optional(revokeReason),
    actorUserId: v.optional(v.string()),
    // The provider account of account_linked and account_unlinked (ARC-0048). Optional, so rows written before them
    // need no backfill.
    provider: v.optional(v.string()),
    providerUserId: v.optional(v.string()),
    // The organisation of an organisation event (ARC-0087). Optional, so rows written before it need no backfill.
    organizationId: v.optional(v.string()),
    at: v.number(),
    expiresAt: v.number(),
  },
  // The hub's one-time codes (ARC-0052): a new table, so a deployment written before it needs no backfill.
  authCodes: {
    codeHash: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    nonce: v.string(),
    userId: v.string(),
    authTime: v.number(),
    expiresAt: v.number(),
  },
  // A user's passkeys (ARC-0076): a new table, so a deployment written before it needs no backfill.
  passkeys: {
    userId: v.string(),
    credentialId: v.string(),
    credentialIdHash: v.string(),
    publicKey: v.string(),
    algorithm: v.number(),
    signCount: v.number(),
    transports: v.array(v.string()),
    backupEligible: v.boolean(),
    backedUp: v.boolean(),
    name: v.string(),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
  },
  // Organisations, their memberships and invitations (ARC-0081): new tables, so a deployment written before them needs
  // no backfill. memberCount (review 14 section 12 ruling 3) came before any release of the tables.
  organizations: {
    name: v.string(),
    slug: v.string(),
    imageUrl: v.union(v.string(), v.null()),
    createdBy: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    publicMetadata: metadata,
    privateMetadata: metadata,
    memberCount: v.number(),
  },
  memberships: {
    organizationId: v.string(),
    userId: v.string(),
    role: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  },
  invitations: {
    organizationId: v.string(),
    role: v.string(),
    tokenHash: v.string(),
    invitedBy: v.string(),
    issuer: v.union(v.literal("member"), v.literal("admin"), v.literal("api")),
    createdAt: v.number(),
    expiresAt: v.number(),
  },
  // Email challenges (ARC-0096): a new table, so a deployment written before it needs no backfill. The row holds the
  // keyed hash of what its message carried, never the code, the link token or the link; the route writes it without
  // either, and the email job sets them when it sends (review 15 section 5, the code route's timing).
  emailChallenges: {
    purpose: oneOf(EMAIL_CHALLENGE_PURPOSES),
    emailLower: v.string(),
    userId: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    codeHash: v.optional(v.string()),
    linkHash: v.optional(v.string()),
    attempts: v.number(),
    binding: v.string(),
    pendingPasswordHash: v.optional(v.string()),
    // A password sign-up's chosen username until its code or link is verified (review 18 section 4, ARC-0135): optional
    // and not indexed, so rows written before it need no backfill.
    pendingUsername: v.optional(v.string()),
    expiresAt: v.number(),
    codesLeft: v.optional(v.number()),
    // Passkey sign-up's row (ARC-0126): when the address was proved, the new person's handle, and when the notice was sent
    // instead of a code. Optional, so rows written before them need no backfill.
    verifiedAt: v.optional(v.number()),
    userHandle: v.optional(v.string()),
    noticedAt: v.optional(v.number()),
  },
  // Passwords (ARC-0100): a new table, one row per email account, holding the self-describing hash, never the password.
  passwords: {
    userId: v.string(),
    accountId: v.string(),
    hash: v.string(),
    failedCount: v.number(),
    disabledAt: v.optional(v.number()),
    updatedAt: v.number(),
  },
  // Second factors (ARC-0115): a new table, one row per user and kind, holding the sealed authenticator secret and the
  // backup codes' keyed hashes, never a secret or a code in the clear.
  secondFactors: {
    userId: v.string(),
    kind: v.literal("totp"),
    secretSealed: v.string(),
    lastUsedStep: v.union(v.number(), v.null()),
    confirmedAt: v.optional(v.number()),
    backupCodeHashes: v.array(v.string()),
    createdAt: v.number(),
    pendingSecretSealed: v.optional(v.string()),
    pendingCreatedAt: v.optional(v.number()),
  },
  // Pending sign-in challenges (ARC-0116): a new table, one row per challenge between a first factor and the second,
  // holding the binding's SHA-256, never the binding, and no token, code, secret or session id.
  signInChallenges: {
    challengeId: v.string(),
    userId: v.string(),
    firstFactor: oneOf(FIRST_FACTORS),
    provider: v.optional(v.string()),
    providerUserId: v.optional(v.string()),
    bindingHash: v.string(),
    attempts: v.number(),
    redirect: v.optional(v.string()),
    setupOnly: v.boolean(),
    expiresAt: v.number(),
    createdAt: v.number(),
  },
} as const;

/** A user row as a hook receives it: the stored fields with the document id and creation time. */
export const userDoc = v.object({ _id: v.string(), _creationTime: v.number(), ...tableFields.users });

/** An organisation row as createInvitation answers it and onInvitationCreated receives it: the stored fields with the document id and creation time. */
export const organizationDoc = v.object({ _id: v.string(), _creationTime: v.number(), ...tableFields.organizations });

const rateLimitSetting = v.object({ limit: v.number(), windowSeconds: v.number() });

/** The storage settings each mutation receives as an argument (ARC-0005). The component reads no environment. */
export const settings = v.object({
  sessionLifetimeSeconds: v.number(),
  refreshReuseGraceSeconds: v.number(),
  authEventsRetentionSeconds: v.number(),
  signInAccountLimit: rateLimitSetting,
  sessionRefreshLimit: rateLimitSetting,
  secondFactor: v.object({ enabled: v.boolean(), required: v.boolean(), passkeys: v.boolean() }),
});

const userEvent = v.function({ fnType: "mutation", args: { user: userDoc } });

/** The hooks as function handles the app made; an absent hook is not called (ARC-0013). */
export const hooks = v.object({
  onUserCreated: v.optional(userEvent),
  onUserUpdated: v.optional(userEvent),
  onUserDeleted: v.optional(userEvent),
  onSignIn: v.optional(v.function({ fnType: "mutation", args: { user: userDoc, sessionId: v.string() } })),
});

/** What every mutation receives besides its own arguments. */
export const operationContext = { settings, hooks };

/** A refresh candidate the HTTP action verified: its generation and nonce hash, never the token (ARC-0015). */
export const candidate = v.object({ generation: v.number(), nonceHash: v.string() });

/** The one event the storage operation recordEvent takes: a refused redirect (ARC-0014). Every other event type is
 * written by the flow that makes the change, inside its own mutation. */
export const redirectFallbackEvent = v.object({ type: v.literal("redirect_fallback") });

/** The provider account a reverification or an unlink names. */
export const providerAccount = v.object({ provider: v.string(), providerUserId: v.string() });

/** What the provider told the callback about the person signing in. */
export const signInProfile = v.object({
  provider: v.string(),
  providerUserId: v.string(),
  login: v.string(),
  displayName: v.string(),
  avatarUrl: v.union(v.string(), v.null()),
  email: v.optional(v.string()),
  emailVerified: v.optional(v.boolean()),
});

/** What an authorize request binds a hub code to: the hash of the code, never the code (ARC-0052). */
export const authCodeGrant = v.object({
  codeHash: v.string(),
  clientId: v.string(),
  redirectUri: v.string(),
  codeChallenge: v.string(),
  nonce: v.string(),
});

/**
 * A registration the HTTP action verified (ARC-0077): the credential id and its hash, the COSE key and algorithm, the
 * counter, the transports, the backup flags and the name. The key is public; nothing here is a secret.
 */
export const passkeyRegistration = v.object({
  credentialId: v.string(),
  credentialIdHash: v.string(),
  publicKey: v.string(),
  algorithm: v.number(),
  signCount: v.number(),
  transports: v.array(v.string()),
  backupEligible: v.boolean(),
  backedUp: v.boolean(),
  name: v.string(),
});

/** An assertion the HTTP action verified: the credential hash, the counter, the backup flags and the user handle. */
export const passkeyAssertion = v.object({
  credentialIdHash: v.string(),
  signCount: v.number(),
  backupEligible: v.boolean(),
  backedUp: v.boolean(),
  userHandle: v.union(v.string(), v.null()),
});

/** Who removes a passkey: the user's own session with the reverification window, or an admin naming the user. */
/** Who starts an authenticator: a signed-in session with the reverification window, or a user mid-sign-in (ARC-0115). */
export const secondFactorStarter = v.union(v.object({ sessionId: v.string(), maxAgeSeconds: v.number() }), v.object({ userId: v.string() }));

/**
 * A row's three sealed fields as a route or the reseal read them (ARC-0115, review 20 section 2): sealed text only, which
 * no component function opens.
 */
export const secondFactorSealedTexts = v.object({
  secretSealed: v.string(),
  pendingSecretSealed: v.union(v.string(), v.null()),
  backupCodeHashes: v.array(v.string()),
});

/** A reseal (review 20 Q8): the texts read and every one of them sealed again under the current key, by the HTTP action. */
export const secondFactorReseal = v.object({ expected: secondFactorSealedTexts, next: secondFactorSealedTexts });

/**
 * What POST /second-factor/reverify proves (ARC-0120, ARC-0144): an authenticator's matched step with the stored secret
 * it matched, or the stored sealed backup code a code matched; each with the reseal or null.
 */
export const secondFactorProof = v.union(
  v.object({ method: v.literal("authenticator"), matchedSealed: v.string(), step: v.number(), reseal: v.union(secondFactorReseal, v.null()) }),
  v.object({ method: v.literal("backup_code"), matchedSealedCode: v.string(), reseal: v.union(secondFactorReseal, v.null()) }),
);

/** Who removes a second factor: the person's session, or an admin (actorUserId) or the command line (null) by user. */
export const secondFactorRemover = v.union(
  v.object({ sessionId: v.string(), maxAgeSeconds: v.number() }),
  v.object({ userId: v.string(), actorUserId: v.union(v.string(), v.null()) }),
);

/** Who changes a username: the person's session, or an admin (actorUserId) or the server API (null) by user. */
export const usernameChanger = v.union(
  v.object({ sessionId: v.string(), maxAgeSeconds: v.number() }),
  v.object({ userId: v.string(), actorUserId: v.union(v.string(), v.null()) }),
);

export const passkeyRemover = v.union(
  v.object({ sessionId: v.string(), maxAgeSeconds: v.number() }),
  v.object({ userId: v.string(), actorUserId: v.string() }),
);

/**
 * The organisation policy each organisation function receives (ARC-0082): each role key with its permissions, the
 * creator's role, who may create, the admins' ids and the creation bucket. The component reads no config.
 */
export const organizationPolicy = v.object({
  roles: v.record(v.string(), v.array(v.string())),
  creatorRole: v.string(),
  creation: v.union(v.literal("anyone"), v.literal("admins")),
  adminUserIds: v.array(v.string()),
  createLimit: rateLimitSetting,
});

/** Who calls an organisation function: a member by the id a route verified, an app admin, or the server API. */
export const organizationActor = v.union(
  v.object({ kind: v.literal("member"), userId: v.string() }),
  v.object({ kind: v.literal("admin"), userId: v.string() }),
  v.object({ kind: v.literal("app") }),
);

/** An organisation's profile as creation takes it. */
export const organizationInput = v.object({ name: v.string(), slug: v.string(), imageUrl: v.union(v.string(), v.null()) });

/**
 * createInvitation's input (ARC-0084): the token's hash, which the row keeps. Neither the token nor the link is ever an
 * argument of a component function (review 14 section 13 ruling 1).
 */
export const invitationInput = v.object({
  organizationId: v.string(),
  role: v.string(),
  expiresInSeconds: v.number(),
  invitedBy: v.string(),
  tokenHash: v.string(),
});

/** A profile change: one or more of the three fields, which the flow checks. */
export const organizationChanges = v.object({
  name: v.optional(v.string()),
  slug: v.optional(v.string()),
  imageUrl: v.optional(v.union(v.string(), v.null())),
});

/**
 * The slot a first factor's sign-in gives for a pending challenge (ARC-0116): the challenge id and the binding's SHA-256,
 * made in the HTTP action, and the redirect; never the binding itself.
 */
export const pendingSlot = v.object({ challengeId: v.string(), bindingHash: v.string(), redirect: v.union(v.string(), v.null()) });

/**
 * What passes the second step (ARC-0117, ARC-0144), as the HTTP action checked it: an authenticator code's matched step
 * with the stored secret it matched, the stored sealed backup code a code matched (or null for none), each with the
 * reseal or null; a verified passkey assertion; or set-up's matched secret, that secret sealed under the current key,
 * the step and the ten sealed backup codes. Never a code, a secret in the clear or a backup code.
 */
export const secondStepProof = v.union(
  v.object({ method: v.literal("authenticator"), matchedSealed: v.string(), step: v.union(v.number(), v.null()), reseal: v.union(secondFactorReseal, v.null()) }),
  v.object({ method: v.literal("backup_code"), matchedSealedCode: v.union(v.string(), v.null()), notify: v.boolean(), reseal: v.union(secondFactorReseal, v.null()) }),
  v.object({ method: v.literal("passkey"), assertion: v.union(passkeyAssertion, v.null()) }),
  v.object({
    method: v.literal("set_up"),
    matchedSealed: v.string(),
    currentSealed: v.string(),
    step: v.number(),
    backupCodeHashes: v.array(v.string()),
    notify: v.boolean(),
  }),
);

/** The failure buckets the second step counts a wrong attempt in: each key, limit and window. */
export const failureBuckets = v.array(v.object({ key: v.string(), limit: v.number(), windowSeconds: v.number() }));

/** The session named in uat, with its verified candidates, for sign-in to replace. */
export const replacedSession = v.object({ sessionId: v.string(), candidates: v.array(candidate) });

/**
 * startEmailChallenge's input (ARC-0095, ARC-0099): the purpose, the normalised address and the binding, and for sign-up
 * the hash of the chosen password, made in the HTTP action, and the chosen username in its stored form when one was given
 * (ARC-0137). No code or link hash: the email job sets them. The code, the token, the link and the password are never
 * arguments of a component function.
 */
export const emailChallengeInput = v.union(
  v.object({ purpose: v.union(v.literal("sign_in"), v.literal("reset_password"), v.literal("sign_up_passkey")), emailLower: v.string(), binding: v.string() }),
  v.object({ purpose: v.literal("sign_up"), emailLower: v.string(), binding: v.string(), pendingPasswordHash: v.string(), pendingUsername: v.optional(v.string()) }),
);

/**
 * What completes a challenge: the cookie's challenge id and binding with the code's keyed hash, or the link's keyed hash,
 * and the purposes the route takes (review 15 section 5, records pass 29).
 */
const emailPurposes = v.array(oneOf(EMAIL_CHALLENGE_PURPOSES));
export const emailCodeProof = v.object({ kind: v.literal("code"), challengeId: v.string(), binding: v.string(), codeHash: v.string(), purposes: emailPurposes });
export const emailProof = v.union(
  emailCodeProof,
  v.object({ kind: v.literal("link"), linkHash: v.string(), binding: v.union(v.string(), v.null()), purposes: emailPurposes }),
);

/**
 * What verifyPasskeySignUp checks (ARC-0126): the email cookie's challenge id and binding (null for a link opened without
 * it) with a code's or a link's keyed hash, or nothing beside them for a retry and for a failed registration.
 */
export const passkeySignUpProof = v.union(
  v.object({ kind: v.literal("code"), challengeId: v.string(), binding: v.string(), codeHash: v.string() }),
  v.object({ kind: v.literal("link"), linkHash: v.string(), challengeId: v.union(v.string(), v.null()), binding: v.union(v.string(), v.null()) }),
  v.object({ kind: v.literal("none"), challengeId: v.string(), binding: v.string() }),
  v.object({ kind: v.literal("ceremony_failed"), challengeId: v.string(), binding: v.string() }),
);

// ---- compile-time agreement with core ----

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;
type OptionalKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T];
type Loose<T> = { [K in keyof T]: T[K] extends readonly (infer E)[] ? E[] : T[K] };
type FieldsOf<T extends TableName> = Infer<ReturnType<typeof v.object<(typeof tableFields)[T]>>>;
type Agrees<A, B> = [
  Equal<keyof A, keyof B>,
  Equal<OptionalKeys<A>, OptionalKeys<B>>,
  Loose<A> extends Loose<B> ? true : false,
  Loose<B> extends Loose<A> ? true : false,
] extends [true, true, true, true]
  ? true
  : false;

export type TablesAgreeWithCore = Assert<
  Agrees<FieldsOf<"users">, TableFields["users"]> extends true
    ? Agrees<FieldsOf<"accounts">, TableFields["accounts"]> extends true
      ? Agrees<FieldsOf<"sessions">, TableFields["sessions"]> extends true
        ? Agrees<FieldsOf<"rateLimits">, TableFields["rateLimits"]> extends true
          ? Agrees<FieldsOf<"cleanupJobs">, TableFields["cleanupJobs"]> extends true
            ? Agrees<FieldsOf<"authEvents">, TableFields["authEvents"]> extends true
              ? Agrees<FieldsOf<"authCodes">, TableFields["authCodes"]> extends true
                ? Agrees<FieldsOf<"passkeys">, TableFields["passkeys"]> extends true
                  ? Agrees<FieldsOf<"organizations">, TableFields["organizations"]> extends true
                    ? Agrees<FieldsOf<"memberships">, TableFields["memberships"]> extends true
                      ? Agrees<FieldsOf<"invitations">, TableFields["invitations"]> extends true
                        ? Agrees<FieldsOf<"emailChallenges">, TableFields["emailChallenges"]> extends true
                          ? Agrees<FieldsOf<"passwords">, TableFields["passwords"]> extends true
                            ? Agrees<FieldsOf<"secondFactors">, TableFields["secondFactors"]> extends true
                              ? Agrees<FieldsOf<"signInChallenges">, TableFields["signInChallenges"]> extends true
                                ? Equal<keyof typeof tableFields, TableName>
                                : false
                              : false
                            : false
                          : false
                        : false
                      : false
                    : false
                  : false
                : false
              : false
            : false
          : false
        : false
      : false
    : false
>;
export type SettingsAgreeWithCore = Assert<Agrees<Infer<typeof settings>, StorageSettings>>;
export type HooksAgreeWithCore = Assert<Equal<keyof Infer<typeof hooks>, keyof Hooks>>;
// The roles are a record of lists on both sides; readonly differs, so the members are compared by name and the rest by
// assignment from the validator to core.
export type PolicyAgreesWithCore = Assert<
  Equal<keyof Infer<typeof organizationPolicy>, keyof OrganizationPolicy> extends true
    ? Infer<typeof organizationPolicy> extends OrganizationPolicy
      ? true
      : false
    : false
>;
export type SecondFactorStarterAgreesWithCore = Assert<Agrees<Infer<typeof secondFactorStarter>, SecondFactorStarter>>;
export type SecondFactorRemoverAgreesWithCore = Assert<Agrees<Infer<typeof secondFactorRemover>, SecondFactorRemover>>;
export type UsernameChangerAgreesWithCore = Assert<Agrees<Infer<typeof usernameChanger>, UsernameChanger>>;
export type PendingSlotAgreesWithCore = Assert<Agrees<Infer<typeof pendingSlot>, PendingSlot>>;
export type SecondStepProofAgreesWithCore = Assert<
  Infer<typeof secondStepProof> extends SecondStepProof ? (Equal<Infer<typeof secondStepProof>["method"], SecondStepProof["method"]> extends true ? true : false) : false
>;
export type ActorAgreesWithCore = Assert<Equal<Infer<typeof organizationActor>["kind"], OrganizationActor["kind"]>>;
