// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0010 REQ-0012 REQ-0068 REQ-0069 ARC-0006 IMP-0009
// The access-token signer of ARC-0006. It is not a public export: only the signing pipeline (ARC-0034)
// calls it, and the package root never re-exports it. It is bound once to the validated config and takes the active
// key (loadSigningKey's SigningKeyEntry) as an argument, so code that only verifies never holds a private key. It
// reads no clock, environment, request or storage, and makes no network call: the pipeline passes the issue time
// (its one reading for the whole response) and the jti it made in its preflight.
//
// Header and claims are written from fixed lists in a fixed order, never by spreading an input object, so nothing
// else can ride along: metadata never reaches a token (REQ-0068). Every refusal here is a fault of the calling code
// and throws a TypeError or Error naming the member, never its value.

import {
  type AccessTokenClaims,
  MAX_TOKEN_LENGTH,
  type OrganizationClaim,
  TOKEN_VERSION,
  cutName,
  isId22,
  isKid,
  isWellFormedText,
  keptPicture,
  readOrganizationClaim,
  readSettings,
} from "./claims.js";
import { signEs256 } from "../crypto/ecdsa.js";
import { base64urlEncode, utf8 } from "../crypto/encoding.js";
import type { AuthConfig } from "../config/validate.js";
import type { SigningKeyEntry } from "../secrets/index.js";

/**
 * What the signer is given: the claim inputs the storage outcome carries, under its names, plus the jti and the
 * issue time from the pipeline. Any other member of the object is ignored.
 */
export interface AccessTokenInput {
  readonly userId: string;
  /** 22 base64url characters (newSessionId). */
  readonly sessionId: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  /** The session's expiry, in milliseconds since the epoch. */
  readonly expiresAt: number;
  /** 22 base64url characters, made with newJti() in the pipeline's preflight. */
  readonly jti: string;
  /** The issue time in milliseconds since the epoch; claims carry it rounded down to a second. */
  readonly issuedAtMs: number;
  /**
   * The session's active organisation as storage read it in the same operation, or null or absent for none: written as
   * the o claim { id, slg, rol } (ARC-0083). The pipeline passes it only while organisations are on.
   */
  readonly organization?: { readonly id: string; readonly slug: string; readonly role: string } | null;
  /**
   * The session's lastVerifiedAt in milliseconds since the epoch as storage read it in the same operation, or null or
   * absent for a session never verified: written as vat in whole seconds (ARC-0121), left out when there is none.
   */
  readonly lastVerifiedAt?: number | null;
}

/** A signed token and the claims it carries. */
export interface SignedAccessToken {
  /** The compact JWS: header.payload.signature. */
  readonly accessToken: string;
  readonly claims: AccessTokenClaims;
}

/** The signer bound to one validated config. */
export interface AccessTokenSigner {
  signAccessToken(signingKey: SigningKeyEntry, input: AccessTokenInput): Promise<SignedAccessToken>;
}

const WHAT = "signAccessToken";

function requireMs(value: unknown, member: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new TypeError(`${WHAT}: input.${member} must be milliseconds since the epoch`);
  }
  return value;
}

/**
 * The o claim from input.organization, each member read once: null for null or absent, otherwise the claim, refused
 * unless each member is within readOrganizationClaim's rule.
 */
function readOrganization(given: unknown): OrganizationClaim | null {
  if (given === undefined || given === null) return null;
  if (typeof given !== "object") throw new TypeError(`${WHAT}: input.organization must be null or { id, slug, role }`);
  const source = given as Record<string, unknown>;
  const claim = readOrganizationClaim({ id: source.id, slg: source.slug, rol: source.role });
  if (claim === null) throw new TypeError(`${WHAT}: input.organization must hold an organisation id, a slug and a role key`);
  return claim;
}

function encodeJson(value: object): string {
  return base64urlEncode(utf8(JSON.stringify(value)));
}

/** Binds the signer to the config validateConfig returned: publicUrl, appId and accessToken.lifetimeSeconds. */
export function createAccessTokenSigner(config: AuthConfig): AccessTokenSigner {
  const settings = readSettings(config, "createAccessTokenSigner");

  async function signAccessToken(signingKey: SigningKeyEntry, input: AccessTokenInput): Promise<SignedAccessToken> {
    if (signingKey === null || typeof signingKey !== "object") {
      throw new TypeError(`${WHAT}: signingKey must be the entry loadSigningKey returns`);
    }
    const key: unknown = signingKey.key;
    const kid: unknown = signingKey.kid;
    if (!isKid(kid)) throw new TypeError(`${WHAT}: signingKey.kid must be a recomputed RFC 7638 thumbprint`);
    if (input === null || typeof input !== "object") throw new TypeError(`${WHAT}: input must be an object`);

    // Each member is read once, into a local, so the value checked is the value written.
    const userId: unknown = input.userId;
    const sessionId: unknown = input.sessionId;
    const displayName: unknown = input.displayName;
    const avatarUrl: unknown = input.avatarUrl;
    const jti: unknown = input.jti;
    const expiresAt = requireMs(input.expiresAt, "expiresAt");
    const issuedAtMs = requireMs(input.issuedAtMs, "issuedAtMs");
    if (!isWellFormedText(userId)) throw new TypeError(`${WHAT}: input.userId must be non-empty, well-formed text`);
    if (!isId22(sessionId)) throw new TypeError(`${WHAT}: input.sessionId must be 22 base64url characters`);
    if (typeof displayName !== "string") throw new TypeError(`${WHAT}: input.displayName must be a string`);
    if (avatarUrl !== null && typeof avatarUrl !== "string") throw new TypeError(`${WHAT}: input.avatarUrl must be a string or null`);
    if (!isId22(jti)) throw new TypeError(`${WHAT}: input.jti must be 22 base64url characters`);
    const organization = readOrganization(input.organization);
    const lastVerifiedAt: unknown = input.lastVerifiedAt;
    if (lastVerifiedAt !== undefined && lastVerifiedAt !== null) requireMs(lastVerifiedAt, "lastVerifiedAt");

    const iat = Math.floor(issuedAtMs / 1000);
    const exp = Math.min(iat + settings.lifetimeSeconds, Math.floor(expiresAt / 1000));
    if (exp <= iat) throw new Error(`${WHAT}: the session expires before the token would; end the session instead of signing`);

    const picture = keptPicture(avatarUrl);
    const claims: { -readonly [K in keyof AccessTokenClaims]: AccessTokenClaims[K] } = {
      iss: settings.issuer,
      aud: settings.audience,
      sub: userId,
      sid: sessionId,
      iat,
      nbf: iat,
      exp,
      jti,
      v: TOKEN_VERSION,
      name: cutName(displayName),
    };
    if (picture !== undefined) claims.picture = picture;
    // vat is never later than iat: a verification stamped by a storage clock a little ahead of this one is carried as
    // the issue second, which can only make it look older, never fresher (ARC-0121).
    if (typeof lastVerifiedAt === "number") claims.vat = Math.min(Math.floor(lastVerifiedAt / 1000), iat);
    if (organization !== null) claims.o = organization;

    const signingInput = `${encodeJson({ alg: "ES256", typ: "JWT", kid })}.${encodeJson(claims)}`;
    // signEs256 refuses anything but an ECDSA P-256 private key.
    const signature = await signEs256(key as CryptoKey, signingInput);
    const accessToken = `${signingInput}.${base64urlEncode(signature)}`;
    if (accessToken.length > MAX_TOKEN_LENGTH) {
      throw new Error(`${WHAT}: the token would be longer than ${MAX_TOKEN_LENGTH} characters; shorten publicUrl, appId or the user id`);
    }
    return Object.freeze({ accessToken, claims: Object.freeze(claims) });
  }

  return Object.freeze({ signAccessToken });
}
