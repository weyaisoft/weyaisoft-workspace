// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0015 REQ-0072 ARC-0034 IMP-0039
// The signing pipeline of ARC-0034: the one place that turns a committed session change into a refresh token, an
// access token and cookies. Four steps, in this order: (1) preflight: load the active key, which must be in the public
// set, and make the new nonce, its hash, the jti and, at sign-in, the session id; (2) commit: one storage operation,
// given only ids and hashes; (3) after the commit only: the refresh token from the session id and generation the
// operation returned, and the access token from the returned claim inputs; (4) the result: the session, refresh and
// uat cookies together. Invariants: no cookie carrying a token is set unless the MAC and the signature both succeeded;
// the session and refresh cookies are never set in different results; nothing is computed from a value the commit did
// not return. The pipeline builds no Response: each route owns its status, body and other headers, and reads
// everything it must send from the result. A passkey sign-in (ARC-0077) commits through passkeySignIn instead of
// completeSignIn, with the assertion the route verified, and from the commit on is a sign-in like any other. So do a
// password sign-in (passwordSignIn, with the password the route verified outside storage) and a password reset
// (completePasswordReset, with the reset code's proof and the new password's hash) (ARC-0100, ARC-0103).
//
// The second step (ARC-0116, ARC-0117): while secondFactor.enabled is on, every first factor's commit is given a pending
// slot made in the preflight (a challenge id, a binding of 32 random bytes and its SHA-256, and the redirect), and a
// commit that answers second_factor gives the pending result: no token and no session cookie, only the sealed
// __Host-evo_signin cookie. The second step itself (kind second_step) commits through completeSignInChallenge and, when it
// passes, is a sign-in like any other from the commit on; a wrong one gives the step_refused result and no cookie.

import { type AuthConfig, isValidatedConfig } from "../config/validate.js";
import type { AuthCookieJar } from "../cookies/index.js";
import { newJti, newNonce, newSessionId } from "../crypto/random.js";
import { newSignInBinding, sealSignInCookie, signInBindingHash } from "../second-factor/pending.js";
import { nonceHash, refreshToken as computeRefreshToken } from "../crypto/refresh.js";
import { loadSigningKey } from "../keys/load.js";
import { KeysError } from "../keys/set.js";
import type { Logger } from "../log/index.js";
import { accountSubject } from "../ratelimit/index.js";
import { type AuthSecrets, SecretsError, type SigningKeyEntry, isAuthSecrets } from "../secrets/index.js";
import type {
  CompleteEmailSignInOutcome,
  CompletePasskeySignUpOutcome,
  CompletePasswordResetOutcome,
  CompleteSignInChallengeOutcome,
  CompleteSignInOutcome,
  EmailCodeProof,
  EmailProof,
  ExchangeRefreshOutcome,
  IssuedSession,
  PasskeyAssertion,
  PasskeyRegistration,
  PasskeySignInOutcome,
  PasswordFailureBucket,
  PasswordSignInOutcome,
  PendingSignIn,
  PendingSlot,
  ReplacedSession,
  SecondStepProof,
  SignInProfile,
  Storage,
} from "../storage/operations.js";
import type { EmailChallengePurpose } from "../storage/records.js";
import type { VerifiedCandidate } from "../storage/verified-candidate.js";
import { type AccessTokenSigner, createAccessTokenSigner } from "../tokens/sign.js";

/** Computes a refresh token {sid}.{gen}.{nonce}.{mac}; crypto's refreshToken unless a test replaces it. */
export type RefreshTokenFunction = (macKey: CryptoKey, sessionId: string, generation: number, nonce: string) => Promise<string>;

/**
 * What a factory binds once, and nothing from the request. `refreshToken` and `signer` default to the real refresh
 * MAC and createAccessTokenSigner(config); they can be replaced so a test can make either fail, and nothing in the
 * configuration can replace them.
 */
export interface PipelineContext {
  /** The object validateConfig returned. */
  readonly config: AuthConfig;
  /** The auth-role object from fromEnv. */
  readonly secrets: AuthSecrets;
  readonly storage: Storage;
  /** createCookies(config). */
  readonly cookies: AuthCookieJar;
  /** deriveRefreshMacKey(secrets.masterSecret()). */
  readonly macKey: CryptoKey;
  readonly logger: Logger;
  /** The time in milliseconds since the epoch: the same clock the storage adapter's transactions read. */
  readonly clock: () => number;
  readonly refreshToken?: RefreshTokenFunction;
  readonly signer?: AccessTokenSigner;
  /**
   * deriveSignInChallengeKey(secrets.masterSecret()): seals the __Host-evo_signin cookie. Needed while
   * secondFactor.enabled is on, when a first factor's commit may answer with a pending challenge (ARC-0116).
   */
  readonly signInKey?: CryptoKey;
}

/** A rotation: the non-empty result of createCookies(config).verifiedCandidates(header, macKey). */
export interface RotationOperation {
  readonly kind: "rotation";
  readonly sessionId: string;
  readonly candidates: readonly VerifiedCandidate[];
}

/**
 * A sign-in: the provider's profile, the request's user agent and the session named in uat to replace, or null; and the
 * redirect the sign-in is heading to, which a pending challenge keeps for after the second step.
 */
export interface SignInOperation {
  readonly kind: "sign_in";
  readonly profile: SignInProfile;
  readonly userAgent: string;
  readonly replaced: ReplacedSession | null;
  readonly redirect?: string | null;
}

/**
 * The second step (ARC-0117): the challenge the __Host-evo_signin cookie named and its binding's SHA-256, the proof the
 * route checked, the two second-factor buckets a wrong attempt counts in, the request's user agent and the session named
 * in uat to replace, or null.
 */
export interface SecondStepOperation {
  readonly kind: "second_step";
  readonly challengeId: string;
  readonly bindingHash: string;
  readonly proof: SecondStepProof;
  readonly failureBuckets: readonly PasswordFailureBucket[];
  readonly userAgent: string;
  readonly replaced: ReplacedSession | null;
}

/**
 * A passkey sign-in: the assertion the route verified against the stored key (ARC-0077), the request's user agent and
 * the session named in uat to replace, or null. The assertion's members are passed to passkeySignIn as read here.
 */
export interface PasskeySignInOperation {
  readonly kind: "passkey_sign_in";
  readonly assertion: PasskeyAssertion;
  readonly userAgent: string;
  readonly replaced: ReplacedSession | null;
}

/**
 * A passkey sign-up (ARC-0128): the sign_up_passkey row the email cookie named and its binding, the address readPasskeySignUp
 * gave, the registration the route verified, the request's user agent and the session named in uat to replace, or null.
 * Its commit, completePasskeySignUp, creates the user and starts the session directly: no second-step decision (review 17
 * section 12 point 10), so no pending slot is ever made for it.
 */
export interface PasskeySignUpOperation {
  readonly kind: "passkey_sign_up";
  readonly challengeId: string;
  readonly binding: string;
  readonly emailLower: string;
  readonly registration: PasskeyRegistration;
  readonly userAgent: string;
  readonly replaced: ReplacedSession | null;
}

/**
 * An email sign-in (ARC-0095): the proof the route read (the email cookie's challenge and the code's keyed hash, or the
 * link's keyed hash and the cookie's binding), emailAuth.signUp, the sign_in_account subject the cookie carried (null
 * when the browser had no email cookie), the request's user agent and the session named in uat to replace, or null.
 * `usernames` is usernames.enabled (absent reads as false), so a password sign-up's chosen name is set at completion only
 * while it is on (review 18 section 12 point 11, ARC-0137).
 */
export interface EmailSignInOperation {
  readonly kind: "email_sign_in";
  readonly proof: EmailProof;
  readonly signUp: boolean;
  readonly usernames?: boolean;
  readonly accountSubject: string | null;
  readonly userAgent: string;
  readonly replaced: ReplacedSession | null;
}

/**
 * A password sign-in (ARC-0100): the email account and the stored value the route verified the password against, the new
 * hash when that value was made with older parameters (or null), the sign_in_account subject accountSubject("email",
 * address), the request's user agent and the session named in uat to replace, or null.
 */
export interface PasswordSignInOperation {
  readonly kind: "password_sign_in";
  readonly accountId: string;
  readonly verifiedHash: string;
  readonly rehash: string | null;
  readonly accountSubject: string;
  readonly userAgent: string;
  readonly replaced: ReplacedSession | null;
}

/**
 * A password reset (ARC-0103): the reset code's proof from the email cookie, the new password's hash, the sign_in_account
 * subject the cookie carried, the request's user agent and the session named in uat to replace, or null.
 */
export interface PasswordResetOperation {
  readonly kind: "password_reset";
  readonly proof: EmailCodeProof;
  readonly hash: string;
  readonly accountSubject: string;
  readonly userAgent: string;
  readonly replaced: ReplacedSession | null;
}

export type IssueOperation =
  | RotationOperation
  | SignInOperation
  | PasskeySignInOperation
  | PasskeySignUpOperation
  | EmailSignInOperation
  | PasswordSignInOperation
  | PasswordResetOperation
  | SecondStepOperation;

/** Tokens were issued: the three signed-in cookies, and what POST {basePath}/token answers with. */
export interface IssuedResult {
  readonly kind: "issued";
  /** What the commit did: a sign-in, a normal rotation or a grace sibling. */
  readonly commit: "signed_in" | "rotated" | "grace";
  /** Exactly three Set-Cookie lines: session, refresh and uat, in that order. */
  readonly setCookie: readonly [string, string, string];
  readonly accessToken: string;
  /**
   * When the access token expires: an integer count of milliseconds since the epoch, the token's exp claim times
   * 1,000, like every expiresAt outside a JWT. The JWT's own claims stay in seconds.
   */
  readonly expiresAt: number;
  readonly sessionId: string;
  readonly userId: string;
  readonly generation: number;
  /** A completed second step's redirect, the one its challenge kept (ARC-0117); null otherwise. */
  readonly redirect: string | null;
  /** An email completion's: the sign-up's chosen name was taken, so the account was made without it (ARC-0137). */
  readonly usernameTaken?: true;
}

/**
 * A first factor passed and a second step applies (ARC-0116, ARC-0117): no token, no session, refresh or uat cookie, only
 * the sealed __Host-evo_signin cookie, and the challenge as it is shown, for the route's answer.
 */
export interface PendingResult {
  readonly kind: "pending";
  readonly pending: PendingSignIn;
  /** Exactly one Set-Cookie line: the pending sign-in cookie. */
  readonly setCookie: readonly [string];
  /** An email completion's: the sign-up's chosen name was taken, so the account was made without it (ARC-0137). */
  readonly usernameTaken?: true;
}

/**
 * A second step storage did not pass (ARC-0117): a wrong proof (counted), the fifth wrong one (the challenge voided),
 * an expired challenge, another browser's binding, a proof for the other kind of step, a set-up whose secret was
 * replaced or is too old, or `changed`: the stored text the route matched was replaced in between, nothing counted.
 * No cookie is set or cleared by the pipeline.
 */
export interface StepRefusedResult {
  readonly kind: "step_refused";
  readonly reason: "wrong_code" | "too_many_attempts" | "challenge_expired" | "other_browser" | "wrong_step" | "setup_refused" | "changed";
  readonly setCookie: readonly [];
}

/** A refused refresh (ARC-0010, ARC-0027, REQ-0090): the session, refresh and uat cookies are cleared. */
export interface TerminalResult {
  readonly kind: "terminal";
  readonly code: "invalid_refresh" | "session_ended" | "refresh_reuse";
  /** createCookies(config).signedOut(). */
  readonly setCookie: readonly string[];
}

/** A rate limit, a storage failure or a failed sign: no cookie is set or cleared. */
export type TransientResult =
  | { readonly kind: "transient"; readonly code: "rate_limited"; readonly retryAfterSeconds: number; readonly setCookie: readonly [] }
  | { readonly kind: "transient"; readonly code: "signing_failed" | "unavailable"; readonly setCookie: readonly [] };

/**
 * A sign-in that storage refused: a banned or deleted user, or a session id that already exists; for a passkey
 * sign-in also an unknown passkey or a user handle that is not its owner's (user_refused) and a counter that did not
 * move forward (counter_regressed). It answers the generic oauth_failed and the pipeline sets and clears no session,
 * refresh or uat cookie, because a refused sign-in must leave whoever is already signed in on that browser untouched;
 * the route clears only its own ceremony cookie.
 */
export interface RefusedResult {
  readonly kind: "refused";
  readonly code: "oauth_failed";
  /**
   * other_browser: an email link opened in a browser that holds no email cookie of its challenge (ARC-0095).
   * address_taken and passkey_exists: a passkey sign-up whose address has an email account by now, or whose credential is
   * stored already (ARC-0128).
   */
  readonly reason: "user_refused" | "session_exists" | "counter_regressed" | "other_browser" | "address_taken" | "passkey_exists";
  readonly setCookie: readonly [];
}

export type IssueResult = IssuedResult | TerminalResult | TransientResult | RefusedResult | PendingResult | StepRefusedResult;

const SESSION_ID = /^[A-Za-z0-9_-]{22}$/;
const NO_COOKIES: readonly [] = Object.freeze([]) as readonly [];

// ---- Argument checks: a fault in ctx or op is a bug in the calling code, a TypeError naming the member. ----

function fault(member: string, rule: string): TypeError {
  return new TypeError(`issueSession: ${member} must be ${rule}`);
}

function requireFunction<F>(value: unknown, member: string): F {
  if (typeof value !== "function") throw fault(member, "a function");
  return value as F;
}

function requireCandidates(value: unknown, member: string): readonly VerifiedCandidate[] {
  if (!Array.isArray(value) || value.length === 0) throw fault(member, "the non-empty candidates of verifiedCandidates");
  const copy: VerifiedCandidate[] = [];
  for (const candidate of value as unknown[]) {
    const generation = (candidate as { generation?: unknown } | null)?.generation;
    const hash = (candidate as { nonceHash?: unknown } | null)?.nonceHash;
    if (
      typeof generation !== "number" ||
      !Number.isSafeInteger(generation) ||
      generation < 0 ||
      typeof hash !== "string" ||
      hash.length === 0
    ) {
      throw fault(member, "the non-empty candidates of verifiedCandidates");
    }
    copy.push(candidate as VerifiedCandidate);
  }
  return Object.freeze(copy);
}

function requireSessionId(value: unknown, member: string): string {
  if (typeof value !== "string" || !SESSION_ID.test(value)) throw fault(member, "a session id of 22 base64url characters");
  return value;
}

function requireString(value: unknown, member: string): string {
  if (typeof value !== "string") throw fault(member, "a string");
  return value;
}

interface Context {
  readonly config: AuthConfig;
  readonly secrets: AuthSecrets;
  readonly storage: Storage;
  readonly cookies: AuthCookieJar;
  readonly macKey: CryptoKey;
  readonly logger: Logger;
  readonly clock: () => number;
  readonly refreshToken: RefreshTokenFunction;
  readonly signer: AccessTokenSigner;
  readonly signInKey: CryptoKey | null;
}

/** Reads each member of ctx once and checks it. */
function readContext(ctx: PipelineContext, kind: IssueOperation["kind"]): Context {
  if (ctx === null || typeof ctx !== "object") throw fault("ctx", "an object");
  const config: unknown = ctx.config;
  const secrets: unknown = ctx.secrets;
  const storage: unknown = ctx.storage;
  const cookies: unknown = ctx.cookies;
  const macKey: unknown = ctx.macKey;
  const logger: unknown = ctx.logger;
  const clock: unknown = ctx.clock;
  const refreshToken: unknown = ctx.refreshToken;
  const signer: unknown = ctx.signer;
  const signInKey: unknown = ctx.signInKey;

  if (!isValidatedConfig(config)) throw fault("ctx.config", "the object validateConfig returned");
  if (!isAuthSecrets(secrets)) throw fault("ctx.secrets", "the auth-role object from fromEnv");
  if (storage === null || typeof storage !== "object") throw fault("ctx.storage", "a storage adapter");
  const operations =
    kind === "rotation"
      ? (["exchangeRefresh"] as const)
      : kind === "passkey_sign_in"
        ? (["passkeySignIn", "revokeSession"] as const)
        : kind === "passkey_sign_up"
          ? (["completePasskeySignUp", "revokeSession"] as const)
        : kind === "email_sign_in"
          ? (["completeEmailSignIn", "revokeSession"] as const)
          : kind === "password_sign_in"
            ? (["passwordSignIn", "revokeSession"] as const)
            : kind === "password_reset"
              ? (["completePasswordReset", "revokeSession"] as const)
              : kind === "second_step"
                ? (["completeSignInChallenge", "revokeSession"] as const)
                : (["completeSignIn", "revokeSession"] as const);
  for (const name of operations) requireFunction((storage as Record<string, unknown>)[name], `ctx.storage.${name}`);
  if (cookies === null || typeof cookies !== "object") throw fault("ctx.cookies", "the jar createCookies returned");
  requireFunction((cookies as Record<string, unknown>).signedIn, "ctx.cookies.signedIn");
  requireFunction((cookies as Record<string, unknown>).signedOut, "ctx.cookies.signedOut");
  if (!(macKey instanceof CryptoKey) || macKey.algorithm.name !== "HMAC") throw fault("ctx.macKey", "the refresh MAC key");
  requireFunction(logger, "ctx.logger");
  requireFunction(clock, "ctx.clock");
  if (refreshToken !== undefined) requireFunction(refreshToken, "ctx.refreshToken");
  if (signer !== undefined) {
    if (signer === null || typeof signer !== "object") throw fault("ctx.signer", "an access-token signer");
    requireFunction((signer as Record<string, unknown>).signAccessToken, "ctx.signer.signAccessToken");
  }
  // A first factor's commit may answer with a pending challenge only while secondFactor.enabled is on, and its cookie
  // needs the key; without it the slot is never made.
  if (signInKey !== undefined && !(signInKey instanceof CryptoKey && signInKey.algorithm.name === "AES-GCM")) {
    throw fault("ctx.signInKey", "the AES-GCM key from deriveSignInChallengeKey");
  }
  if (kind !== "rotation" && kind !== "passkey_sign_in" && kind !== "passkey_sign_up" && kind !== "second_step" && config.secondFactor.enabled && signInKey === undefined) {
    throw fault("ctx.signInKey", "given while secondFactor.enabled is on");
  }
  return {
    config,
    secrets,
    storage: storage as Storage,
    cookies: cookies as AuthCookieJar,
    macKey,
    logger: logger as Logger,
    clock: clock as () => number,
    refreshToken: (refreshToken as RefreshTokenFunction | undefined) ?? computeRefreshToken,
    signer: (signer as AccessTokenSigner | undefined) ?? createAccessTokenSigner(config),
    signInKey: (signInKey as CryptoKey | undefined) ?? null,
  };
}

type Operation =
  | { readonly kind: "rotation"; readonly sessionId: string; readonly candidates: readonly VerifiedCandidate[] }
  | {
      readonly kind: "sign_in";
      readonly profile: SignInProfile;
      readonly userAgent: string;
      readonly replaced: ReplacedSession | null;
      readonly redirect: string | null;
    }
  | {
      readonly kind: "second_step";
      readonly challengeId: string;
      readonly bindingHash: string;
      readonly proof: SecondStepProof;
      readonly failureBuckets: readonly PasswordFailureBucket[];
      readonly userAgent: string;
      readonly replaced: ReplacedSession | null;
    }
  | { readonly kind: "passkey_sign_in"; readonly assertion: PasskeyAssertion; readonly userAgent: string; readonly replaced: ReplacedSession | null }
  | {
      readonly kind: "passkey_sign_up";
      readonly challengeId: string;
      readonly binding: string;
      readonly emailLower: string;
      readonly registration: PasskeyRegistration;
      readonly userAgent: string;
      readonly replaced: ReplacedSession | null;
    }
  | {
      readonly kind: "email_sign_in";
      readonly proof: EmailProof;
      readonly signUp: boolean;
      readonly usernames: boolean;
      readonly accountSubject: string | null;
      readonly userAgent: string;
      readonly replaced: ReplacedSession | null;
    }
  | {
      readonly kind: "password_sign_in";
      readonly accountId: string;
      readonly verifiedHash: string;
      readonly rehash: string | null;
      readonly accountSubject: string;
      readonly userAgent: string;
      readonly replaced: ReplacedSession | null;
    }
  | {
      readonly kind: "password_reset";
      readonly proof: EmailCodeProof;
      readonly hash: string;
      readonly accountSubject: string;
      readonly userAgent: string;
      readonly replaced: ReplacedSession | null;
    };

/** The session named in uat to replace at a sign-in, each member read once: null, or the session id and candidates. */
function readReplaced(given: unknown): ReplacedSession | null {
  if (given === null) return null;
  if (typeof given !== "object") throw fault("op.replaced", "null or the non-empty result of verifiedCandidates");
  const source = given as Record<string, unknown>;
  return Object.freeze({
    sessionId: requireSessionId(source.sessionId, "op.replaced.sessionId"),
    candidates: requireCandidates(source.candidates, "op.replaced.candidates"),
  });
}

/** A passkey sign-in's assertion, each member read once into a copy; storage checks each value's form again. */
function readPasskeyAssertion(given: unknown): PasskeyAssertion {
  if (given === null || typeof given !== "object") throw fault("op.assertion", "the verified assertion");
  const source = given as Record<string, unknown>;
  const credentialIdHash = requireString(source.credentialIdHash, "op.assertion.credentialIdHash");
  const signCount: unknown = source.signCount;
  const backupEligible: unknown = source.backupEligible;
  const backedUp: unknown = source.backedUp;
  const userHandle: unknown = source.userHandle;
  if (typeof signCount !== "number") throw fault("op.assertion.signCount", "a number");
  if (typeof backupEligible !== "boolean") throw fault("op.assertion.backupEligible", "true or false");
  if (typeof backedUp !== "boolean") throw fault("op.assertion.backedUp", "true or false");
  if (userHandle !== null && typeof userHandle !== "string") throw fault("op.assertion.userHandle", "a string or null");
  return Object.freeze({ credentialIdHash, signCount, backupEligible, backedUp, userHandle });
}

/** A passkey sign-up's registration, each member read once into a copy; storage checks each value's form again. */
function readRegistration(given: unknown): PasskeyRegistration {
  if (given === null || typeof given !== "object") throw fault("op.registration", "the verified registration");
  const source = given as Record<string, unknown>;
  const transports: unknown = source.transports;
  const algorithm: unknown = source.algorithm;
  const signCount: unknown = source.signCount;
  const backupEligible: unknown = source.backupEligible;
  const backedUp: unknown = source.backedUp;
  if (!Array.isArray(transports) || !transports.every((item) => typeof item === "string")) throw fault("op.registration.transports", "a list of strings");
  if (typeof algorithm !== "number") throw fault("op.registration.algorithm", "a number");
  if (typeof signCount !== "number") throw fault("op.registration.signCount", "a number");
  if (typeof backupEligible !== "boolean") throw fault("op.registration.backupEligible", "true or false");
  if (typeof backedUp !== "boolean") throw fault("op.registration.backedUp", "true or false");
  return Object.freeze({
    credentialId: requireString(source.credentialId, "op.registration.credentialId"),
    credentialIdHash: requireString(source.credentialIdHash, "op.registration.credentialIdHash"),
    publicKey: requireString(source.publicKey, "op.registration.publicKey"),
    algorithm,
    signCount,
    transports: Object.freeze([...(transports as string[])]),
    backupEligible,
    backedUp,
    name: requireString(source.name, "op.registration.name"),
  });
}

/** An email sign-in's proof, each member read once into a copy; storage checks each value's form again. */
function readEmailProof(given: unknown): EmailProof {
  if (given === null || typeof given !== "object") throw fault("op.proof", "the email proof");
  const source = given as Record<string, unknown>;
  if (source.kind === "code") {
    return Object.freeze({
      kind: "code",
      challengeId: requireString(source.challengeId, "op.proof.challengeId"),
      binding: requireString(source.binding, "op.proof.binding"),
      codeHash: requireString(source.codeHash, "op.proof.codeHash"),
      purposes: readPurposes(source.purposes),
    });
  }
  if (source.kind !== "link") throw fault("op.proof.kind", "code or link");
  const binding: unknown = source.binding;
  if (binding !== null && typeof binding !== "string") throw fault("op.proof.binding", "a string or null");
  return Object.freeze({ kind: "link", linkHash: requireString(source.linkHash, "op.proof.linkHash"), binding, purposes: readPurposes(source.purposes) });
}

/** The purposes a proof's route accepts, copied; storage checks each one's name again. */
function readPurposes(given: unknown): readonly EmailChallengePurpose[] {
  if (!Array.isArray(given) || !given.every((purpose) => typeof purpose === "string")) throw fault("op.proof.purposes", "a list of purposes");
  return Object.freeze([...(given as EmailChallengePurpose[])]);
}

/** Reads each member of op once and checks it; the storage operation receives these copies. */
function readOperation(op: IssueOperation): Operation {
  if (op === null || typeof op !== "object") throw fault("op", "an object");
  const kind: unknown = op.kind;
  if (kind === "rotation") {
    const rotation = op as RotationOperation;
    const sessionId = requireSessionId(rotation.sessionId, "op.sessionId");
    const candidates = requireCandidates(rotation.candidates, "op.candidates");
    return { kind, sessionId, candidates };
  }
  if (kind === "passkey_sign_in") {
    const passkey = op as PasskeySignInOperation;
    const assertion = readPasskeyAssertion(passkey.assertion);
    const userAgent = requireString(passkey.userAgent, "op.userAgent");
    return { kind, assertion, userAgent, replaced: readReplaced(passkey.replaced) };
  }
  if (kind === "passkey_sign_up") {
    const signUp = op as PasskeySignUpOperation;
    const challengeId = requireString(signUp.challengeId, "op.challengeId");
    const binding = requireString(signUp.binding, "op.binding");
    const emailLower = requireString(signUp.emailLower, "op.emailLower");
    const registration = readRegistration(signUp.registration);
    const userAgent = requireString(signUp.userAgent, "op.userAgent");
    return { kind, challengeId, binding, emailLower, registration, userAgent, replaced: readReplaced(signUp.replaced) };
  }
  if (kind === "email_sign_in") {
    const email = op as EmailSignInOperation;
    const proof = readEmailProof(email.proof);
    const signUp: unknown = email.signUp;
    const accountSubject: unknown = email.accountSubject;
    const usernames: unknown = email.usernames ?? false;
    if (typeof signUp !== "boolean") throw fault("op.signUp", "true or false");
    if (typeof usernames !== "boolean") throw fault("op.usernames", "true, false or absent");
    if (accountSubject !== null && typeof accountSubject !== "string") throw fault("op.accountSubject", "a string or null");
    const userAgent = requireString(email.userAgent, "op.userAgent");
    return { kind, proof, signUp, usernames, accountSubject, userAgent, replaced: readReplaced(email.replaced) };
  }
  if (kind === "password_sign_in") {
    const password = op as PasswordSignInOperation;
    const rehash: unknown = password.rehash;
    if (rehash !== null && typeof rehash !== "string") throw fault("op.rehash", "a string or null");
    return {
      kind,
      accountId: requireString(password.accountId, "op.accountId"),
      verifiedHash: requireString(password.verifiedHash, "op.verifiedHash"),
      rehash,
      accountSubject: requireString(password.accountSubject, "op.accountSubject"),
      userAgent: requireString(password.userAgent, "op.userAgent"),
      replaced: readReplaced(password.replaced),
    };
  }
  if (kind === "password_reset") {
    const reset = op as PasswordResetOperation;
    const proof = readEmailProof(reset.proof);
    if (proof.kind !== "code") throw fault("op.proof.kind", "code");
    return {
      kind,
      proof,
      hash: requireString(reset.hash, "op.hash"),
      accountSubject: requireString(reset.accountSubject, "op.accountSubject"),
      userAgent: requireString(reset.userAgent, "op.userAgent"),
      replaced: readReplaced(reset.replaced),
    };
  }
  if (kind === "second_step") {
    const step = op as SecondStepOperation;
    const proof: unknown = step.proof;
    const buckets: unknown = step.failureBuckets;
    if (proof === null || typeof proof !== "object") throw fault("op.proof", "a second-step proof");
    if (!Array.isArray(buckets) || buckets.length === 0) throw fault("op.failureBuckets", "the second-factor buckets");
    return {
      kind,
      challengeId: requireSessionId(step.challengeId, "op.challengeId"),
      bindingHash: requireString(step.bindingHash, "op.bindingHash"),
      proof: proof as SecondStepProof,
      failureBuckets: Object.freeze((buckets as PasswordFailureBucket[]).map(({ key, limit, windowSeconds }) => Object.freeze({ key, limit, windowSeconds }))),
      userAgent: requireString(step.userAgent, "op.userAgent"),
      replaced: readReplaced(step.replaced),
    };
  }
  if (kind !== "sign_in") throw fault("op.kind", "rotation, sign_in, passkey_sign_in, passkey_sign_up, email_sign_in, password_sign_in, password_reset or second_step");
  const signIn = op as SignInOperation;
  const given: unknown = signIn.profile;
  if (given === null || typeof given !== "object") throw fault("op.profile", "the provider's profile");
  const source = given as Record<string, unknown>;
  const avatarUrl: unknown = source.avatarUrl;
  const email: unknown = source.email;
  const emailVerified: unknown = source.emailVerified;
  if (avatarUrl !== null && typeof avatarUrl !== "string") throw fault("op.profile.avatarUrl", "a string or null");
  if (email !== undefined && typeof email !== "string") throw fault("op.profile.email", "a string or absent");
  if (emailVerified !== undefined && typeof emailVerified !== "boolean") throw fault("op.profile.emailVerified", "true, false or absent");
  const profile: SignInProfile = Object.freeze({
    provider: requireString(source.provider, "op.profile.provider"),
    providerUserId: requireString(source.providerUserId, "op.profile.providerUserId"),
    login: requireString(source.login, "op.profile.login"),
    displayName: requireString(source.displayName, "op.profile.displayName"),
    avatarUrl,
    // Display data only (REQ-0095), carried to the storage operation as the callback bounded it.
    ...(email === undefined ? {} : { email }),
    ...(emailVerified === undefined ? {} : { emailVerified }),
  });
  const userAgent = requireString(signIn.userAgent, "op.userAgent");
  return { kind, profile, userAgent, replaced: readReplaced(signIn.replaced), redirect: readRedirect(signIn.redirect) };
}

/** The redirect a first factor is heading to: absent or null for none, otherwise a non-empty string. */
function readRedirect(given: unknown): string | null {
  if (given === undefined || given === null) return null;
  if (typeof given !== "string" || given.length === 0) throw fault("op.redirect", "a non-empty string, null or absent");
  return given;
}

// ---- Results ----

/**
 * The pending result of a first factor whose commit answered second_factor: the challenge must be the slot's, made from
 * it in this very commit, and its cookie is sealed under the sign-in key until the challenge expires. Anything else is
 * a fault in the adapter, a storage failure; a cookie that cannot be sealed is signing_failed, and the challenge then
 * expires unused.
 */
async function pendingResult(
  pending: PendingSignIn,
  slot: PendingSlot | null,
  binding: string | null,
  key: CryptoKey | null,
  cookies: AuthCookieJar,
  clock: () => number,
  logger: Logger,
): Promise<PendingResult | TransientResult> {
  if (slot === null || binding === null || key === null || pending === null || typeof pending !== "object" || pending.challengeId !== slot.challengeId) {
    logger("pipeline.commit_failed", "unavailable");
    return transient("unavailable");
  }
  try {
    const sealed = await sealSignInCookie({ key, cookieName: cookies.names.signin, nowMs: clock() }, { id: slot.challengeId, binding }, pending.expiresAt);
    logger("pipeline.second_factor");
    return Object.freeze({ kind: "pending", pending, setCookie: Object.freeze([cookies.signin(sealed)]) as readonly [string] });
  } catch {
    logger("pipeline.sign_failed", "signing_failed");
    return transient("signing_failed");
  }
}

/** True when an email completion's commit says the sign-up's chosen name was taken (ARC-0137); only exactly true counts. */
function usernameTakenIn(committed: object): boolean {
  return "usernameTaken" in committed && committed.usernameTaken === true;
}

function terminal(cookies: AuthCookieJar, code: TerminalResult["code"]): TerminalResult {
  return Object.freeze({ kind: "terminal", code, setCookie: Object.freeze([...cookies.signedOut()]) });
}

function transient(code: "signing_failed" | "unavailable"): TransientResult {
  return Object.freeze({ kind: "transient", code, setCookie: NO_COOKIES });
}

/** Whole seconds left, rounded down, from milliseconds. */
function wholeSecondsLeft(msLeft: number): number {
  return Math.floor(msLeft / 1000);
}

/**
 * Runs the four steps of ARC-0034 for a rotation (the handshake and POST {basePath}/token), a sign-in (the callback)
 * or a passkey sign-in (POST {basePath}/passkeys/signin/verify), and returns everything the response must carry. It never retries the signer and never throws for a
 * refusal or a failure, an adapter fault included: a storage operation that throws, or resolves to anything but an
 * outcome the storage interface names, is the transient unavailable. It throws in two cases only: an argument fault
 * in ctx or op, a TypeError naming the member, before the preflight; and an error from the key loader that is neither
 * a KeysError nor a SecretsError, which passes through unchanged before any storage call, for the handler to answer
 * as unavailable.
 */
export async function issueSession(ctx: PipelineContext, op: IssueOperation): Promise<IssueResult> {
  const operation = readOperation(op);
  const { config, secrets, storage, cookies, macKey, logger, clock, refreshToken, signer, signInKey } = readContext(ctx, operation.kind);

  // (1) Preflight: before any state changes. A missing or malformed key, or one whose recomputed kid is not in the
  // public set, is signing_failed with no storage call (ARC-0007, ARC-0034).
  let signingKey: SigningKeyEntry;
  try {
    signingKey = await loadSigningKey(secrets);
  } catch (error) {
    if (!(error instanceof KeysError) && !(error instanceof SecretsError)) throw error;
    logger("pipeline.preflight_failed", "signing_failed");
    return transient("signing_failed");
  }
  // At sign-in, the subject of the provider account's sign_in_account bucket: storage counts the bucket but never
  // hashes, so the subject is made here, before the commit. A profile it cannot be made from fails here too.
  let signInSubject: string | null = null;
  if (operation.kind === "sign_in") {
    try {
      signInSubject = await accountSubject(operation.profile.provider, operation.profile.providerUserId);
    } catch {
      logger("pipeline.preflight_failed", "signing_failed");
      return transient("signing_failed");
    }
  }
  const nonce = newNonce();
  const newNonceHash = await nonceHash(nonce);
  const jti = newJti();
  // A first factor's pending slot, while secondFactor.enabled is on (ARC-0116): the challenge id and the binding are
  // random values made here, as the session id is; storage receives the binding's SHA-256 only.
  let binding: string | null = null;
  let slot: PendingSlot | null = null;
  if (signInKey !== null && operation.kind !== "rotation" && operation.kind !== "passkey_sign_in" && operation.kind !== "passkey_sign_up" && operation.kind !== "second_step") {
    binding = newSignInBinding();
    slot = Object.freeze({
      challengeId: newSessionId(),
      bindingHash: await signInBindingHash(binding),
      redirect: operation.kind === "sign_in" ? operation.redirect : null,
    });
  }

  // (2) Commit: exactly one storage operation, given only ids and hashes. A throw is a storage failure: transient,
  // with no cookie (unavailable, ARC-0026).
  let committed:
    | ExchangeRefreshOutcome
    | CompleteSignInOutcome
    | PasskeySignInOutcome
    | CompletePasskeySignUpOutcome
    | CompleteEmailSignInOutcome
    | PasswordSignInOutcome
    | CompletePasswordResetOutcome
    | CompleteSignInChallengeOutcome;
  try {
    committed =
      operation.kind === "rotation"
        ? await storage.exchangeRefresh(operation.sessionId, operation.candidates, newNonceHash)
        : operation.kind === "passkey_sign_in"
          ? await storage.passkeySignIn(operation.assertion, operation.userAgent, operation.replaced, newSessionId(), newNonceHash)
          : operation.kind === "passkey_sign_up"
            ? await storage.completePasskeySignUp(
                operation.challengeId,
                operation.binding,
                operation.emailLower,
                operation.registration,
                operation.userAgent,
                operation.replaced,
                newSessionId(),
                newNonceHash,
              )
          : operation.kind === "email_sign_in"
            ? await storage.completeEmailSignIn(
                operation.proof,
                operation.signUp,
                operation.accountSubject,
                operation.userAgent,
                operation.replaced,
                newSessionId(),
                newNonceHash,
                slot,
                operation.usernames,
              )
            : operation.kind === "password_sign_in"
              ? await storage.passwordSignIn(
                  operation.accountId,
                  operation.verifiedHash,
                  operation.rehash,
                  operation.accountSubject,
                  operation.userAgent,
                  operation.replaced,
                  newSessionId(),
                  newNonceHash,
                  slot,
                )
              : operation.kind === "password_reset"
                ? await storage.completePasswordReset(
                    operation.proof,
                    operation.hash,
                    operation.accountSubject,
                    operation.userAgent,
                    operation.replaced,
                    newSessionId(),
                    newNonceHash,
                    slot,
                  )
                : operation.kind === "second_step"
                  ? await storage.completeSignInChallenge(
                      operation.challengeId,
                      operation.bindingHash,
                      operation.proof,
                      operation.failureBuckets,
                      operation.userAgent,
                      operation.replaced,
                      newSessionId(),
                      newNonceHash,
                    )
                  : await storage.completeSignIn(operation.profile, signInSubject as string, operation.userAgent, operation.replaced, newSessionId(), newNonceHash, slot);
  } catch {
    logger("pipeline.commit_failed", "unavailable");
    return transient("unavailable");
  }

  // An adapter that resolves to something other than an outcome object is a fault in the adapter: a storage failure,
  // never a success and never a thrown error.
  if (committed === null || typeof committed !== "object") {
    logger("pipeline.commit_failed", "unavailable");
    return transient("unavailable");
  }
  switch (committed.outcome) {
    case "rotated":
    case "grace":
    case "signed_in":
      break;
    case "rate_limited":
      logger("pipeline.refused", "rate_limited");
      return Object.freeze({ kind: "transient", code: "rate_limited", retryAfterSeconds: committed.retryAfterSeconds, setCookie: NO_COOKIES });
    case "reuse":
      logger("pipeline.refused", "refresh_reuse");
      return terminal(cookies, "refresh_reuse");
    case "invalid_refresh":
    case "session_ended":
      logger("pipeline.refused", committed.outcome);
      return terminal(cookies, committed.outcome);
    case "user_refused":
    case "session_exists":
    case "counter_regressed":
      logger("pipeline.refused", "oauth_failed");
      return Object.freeze({ kind: "refused", code: "oauth_failed", reason: committed.outcome, setCookie: NO_COOKIES });
    case "refused":
      // passkeySignIn's refusal: no passkey with that hash, a handle that is not its owner's, or a banned or deleted
      // user. Answered as completeSignIn's user_refused is, so none is told apart from the others.
      logger("pipeline.refused", "oauth_failed");
      return Object.freeze({ kind: "refused", code: "oauth_failed", reason: "user_refused", setCookie: NO_COOKIES });
    case "other_browser":
      logger("pipeline.refused", "oauth_failed");
      return Object.freeze({ kind: "refused", code: "oauth_failed", reason: "other_browser", setCookie: NO_COOKIES });
    case "address_taken":
    case "passkey_exists":
      // A passkey sign-up's duplicate (ARC-0128): an answer the route turns into its plain refusal.
      logger(`pipeline.${committed.outcome}`, "invalid_request");
      return Object.freeze({ kind: "refused", code: "oauth_failed", reason: committed.outcome, setCookie: NO_COOKIES });
    case "second_factor": {
      const result = await pendingResult(committed.pending, slot, binding, signInKey, cookies, clock, logger);
      return result.kind === "pending" && usernameTakenIn(committed) ? Object.freeze({ ...result, usernameTaken: true as const }) : result;
    }
    case "wrong_code":
    case "too_many_attempts":
    case "wrong_step":
    case "setup_refused":
      logger(`pipeline.${committed.outcome}`, "invalid_request");
      return Object.freeze({ kind: "step_refused", reason: committed.outcome, setCookie: NO_COOKIES });
    case "changed":
      // The text the route matched was replaced in between (review 20 Q2): nothing was counted, and the route retries once.
      logger("pipeline.changed", "unavailable");
      return Object.freeze({ kind: "step_refused", reason: "changed", setCookie: NO_COOKIES });
    case "expired":
      logger("pipeline.challenge_expired", "invalid_request");
      return Object.freeze({ kind: "step_refused", reason: "challenge_expired", setCookie: NO_COOKIES });
    case "mismatch":
      logger("pipeline.other_browser", "not_found");
      return Object.freeze({ kind: "step_refused", reason: "other_browser", setCookie: NO_COOKIES });
    default:
      // An outcome the storage interface does not define: a fault in the adapter, treated as a storage failure.
      logger("pipeline.commit_failed", "unavailable");
      return transient("unavailable");
  }

  // (3) and (4), after the commit only, from the values the operation returned and one clock reading.
  const issued: IssuedSession = committed;
  const commit = committed.outcome;
  try {
    const now = clock();
    const expiresAt: unknown = issued.expiresAt;
    if (typeof now !== "number" || !Number.isFinite(now)) throw new TypeError("issueSession: ctx.clock must return milliseconds");
    if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) throw new TypeError("issueSession: the commit's expiresAt must be milliseconds");
    // The writer refuses a Max-Age under 1, so under one second of session life left counts as expired.
    const sessionMaxAge = wholeSecondsLeft(expiresAt - now);
    if (sessionMaxAge < 1) {
      logger("pipeline.refused", "session_ended");
      return terminal(cookies, "session_ended");
    }
    const token = await refreshToken(macKey, issued.sessionId, issued.generation, nonce);
    const signed = await signer.signAccessToken(signingKey, {
      userId: issued.userId,
      sessionId: issued.sessionId,
      displayName: issued.displayName,
      avatarUrl: issued.avatarUrl,
      expiresAt,
      jti,
      issuedAtMs: now,
      // The active organisation the commit read from storage (ARC-0083); none while organisations are off.
      organization: config.organizations.enabled ? (issued.organization ?? null) : null,
      // The session's last verification the commit read from storage (ARC-0121); none for a session never verified.
      lastVerifiedAt: issued.verifiedAt ?? null,
    });
    // The signer's result is checked before any cookie is built: a non-empty token, and an exp in whole seconds after
    // the issue second and no later than the session's expiry. Anything else is a failed sign.
    const accessToken: unknown = signed.accessToken;
    const exp: unknown = signed.claims.exp;
    if (typeof accessToken !== "string" || accessToken.length === 0) throw new TypeError("issueSession: the signer gave no token");
    if (typeof exp !== "number" || !Number.isSafeInteger(exp) || exp <= Math.floor(now / 1000) || exp > Math.floor(expiresAt / 1000)) {
      throw new TypeError("issueSession: the signer's exp is outside the session");
    }
    // The token's exp is the session's expiry rounded down to a second at most, so in the session's last two seconds
    // the token can have under one second left while the session has more: that too counts as expired.
    const accessTokenMaxAge = wholeSecondsLeft(exp * 1000 - now);
    if (accessTokenMaxAge < 1) {
      logger("pipeline.refused", "session_ended");
      return terminal(cookies, "session_ended");
    }
    const lines = cookies.signedIn({
      accessToken,
      accessTokenMaxAge,
      refreshToken: token,
      sessionMaxAge,
      sessionId: issued.sessionId,
      // The session's sign-in time, the same number at sign-in and at every rotation; the writer refuses a value
      // that is not a whole number of seconds.
      signedInSeconds: Math.floor(issued.createdAt / 1000),
    });
    if (lines.length !== 3) throw new Error("issueSession: the cookie writer must give the three signed-in cookies");
    const [session, refresh, uat] = lines as readonly [string, string, string];
    return Object.freeze({
      kind: "issued",
      commit,
      setCookie: Object.freeze([session, refresh, uat]) as readonly [string, string, string],
      accessToken,
      expiresAt: exp * 1000,
      sessionId: issued.sessionId,
      userId: issued.userId,
      generation: issued.generation,
      redirect: "redirect" in committed && typeof committed.redirect === "string" ? committed.redirect : null,
      ...(usernameTakenIn(committed) ? { usernameTaken: true as const } : {}),
    });
  } catch {
    // The committed change stands. A rotation writes nothing more: the browser keeps its previous refresh token,
    // which the grace window accepts. A sign-in's session has a token no browser holds, so it is revoked, by the
    // session id the commit returned.
    logger("pipeline.sign_failed", "signing_failed");
    if (commit === "signed_in") {
      try {
        await storage.revokeSession(issued.sessionId, "sign_failed");
      } catch {
        logger("pipeline.sign_failed_revoke_failed", "unavailable");
      }
    }
    return transient("signing_failed");
  }
}
