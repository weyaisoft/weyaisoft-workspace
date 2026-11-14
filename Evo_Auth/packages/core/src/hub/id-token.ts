// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 BRN-0082 BRN-0083 BRN-0084 REQ-0105 REQ-0106 REQ-0108 REQ-0111 REQ-0112 ARC-0053 IMP-0067
// The hub's id_token (ARC-0053, REQ-0108): what an app receives at the token route about who signed in. It is signed
// with the deployment's active signing key and its kid, as access tokens are, so the existing JWKS publishes the key
// an app checks it with. Its claims are written from a fixed list in a fixed order, never by spreading an input:
// iss, sub, aud, iat, exp, nonce, auth_time, name, and preferred_username, picture, email and email_verified when the
// user has them. It never carries sid, v or jti, so the access-token verifier, which requires sid and v and checks aud
// against appId, refuses it in every case; its aud is a client's origin, which is never appId or the hub's own origin
// (ARC-0050), so the two kinds of token never share an audience. Every refusal here is a fault of the calling code and
// throws a TypeError naming the member, never its value.

import { type AuthConfig, isValidatedConfig } from "../config/validate.js";
import { signEs256 } from "../crypto/ecdsa.js";
import { base64urlEncode, utf8 } from "../crypto/encoding.js";
import type { SigningKeyEntry } from "../secrets/index.js";
import type { AuthCodeUser } from "../storage/index.js";
import { cutName, isKid, isWellFormedText, keptPicture } from "../tokens/claims.js";

/** How long an id_token is valid, in seconds: exp is iat plus this (ARC-0053, at most 300). */
export const ID_TOKEN_LIFETIME_SECONDS = 300;

/** The longest nonce an id_token carries: the authorize route's bound (review 12 section 9, choice 3). */
const MAX_NONCE_LENGTH = 255;

/** The claims of an id_token, in the order they are written. The four optional ones are left out when the user has none. */
export interface IdTokenClaims {
  readonly iss: string;
  readonly sub: string;
  readonly aud: string;
  readonly iat: number;
  readonly exp: number;
  readonly nonce: string;
  readonly auth_time: number;
  readonly name: string;
  readonly preferred_username?: string;
  readonly picture?: string;
  readonly email?: string;
  readonly email_verified?: boolean;
}

/** What mintIdToken is given: the fields a redeemed code returned, the client it was bound to and the issue time. */
export interface IdTokenInput {
  /** The client the code was issued to: an origin, the token's aud. */
  readonly clientId: string;
  /** The hub user's id, the token's sub: the one subject across apps (REQ-0108). */
  readonly userId: string;
  /** The nonce the code was bound to, copied unchanged. */
  readonly nonce: string;
  /** When the user last signed in at a provider, in milliseconds since the epoch: the code's authTime. */
  readonly authTime: number;
  /** The user's display data from the redeemed code. */
  readonly user: AuthCodeUser;
  /** The issue time in milliseconds since the epoch; iat carries it rounded down to a second. */
  readonly issuedAtMs: number;
}

const WHAT = "mintIdToken";

function requireMs(value: unknown, member: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${WHAT}: input.${member} must be whole milliseconds since the epoch`);
  }
  return value;
}

function isPrintableAscii(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x20 || unit > 0x7e) return false;
  }
  return true;
}

/** The client id as an audience: a bare origin, never the hub's own origin and never appId. */
function requireAudience(config: AuthConfig, value: unknown): string {
  let url: URL | undefined;
  try {
    url = typeof value === "string" ? new URL(value) : undefined;
  } catch {
    url = undefined;
  }
  if (url === undefined || url.origin !== value) throw new TypeError(`${WHAT}: input.clientId must be a bare origin`);
  if (value === new URL(config.publicUrl).origin || value === config.appId) {
    throw new TypeError(`${WHAT}: input.clientId must not be the hub's own origin or its appId`);
  }
  return value;
}

function encodeJson(value: object): string {
  return base64urlEncode(utf8(JSON.stringify(value)));
}

/**
 * Mints the id_token for one redeemed code (ARC-0053), signed ES256 with the active signing key and its kid. iss is
 * publicUrl; sub the user id; aud the client id as one string; iat the issue time and exp 300 seconds later; nonce
 * copied; auth_time the code's authTime in seconds; name the display name as access tokens cut it; preferred_username
 * the login when it is not empty; picture the avatar URL when access tokens would keep it; email and email_verified
 * (true only for the boolean true) when the user has an email. Nothing else, and never sid. config must be the object
 * validateConfig returned, with hub.enabled true.
 */
export async function mintIdToken(config: AuthConfig, signingKey: SigningKeyEntry, input: IdTokenInput): Promise<string> {
  if (!isValidatedConfig(config)) throw new TypeError(`${WHAT}: config must be the object validateConfig returned`);
  if (!config.hub.enabled) throw new TypeError(`${WHAT}: config must have hub.enabled true`);
  if (signingKey === null || typeof signingKey !== "object") throw new TypeError(`${WHAT}: signingKey must be the entry loadSigningKey returns`);
  const key: unknown = signingKey.key;
  const kid: unknown = signingKey.kid;
  if (!isKid(kid)) throw new TypeError(`${WHAT}: signingKey.kid must be a recomputed RFC 7638 thumbprint`);
  if (input === null || typeof input !== "object") throw new TypeError(`${WHAT}: input must be an object`);

  // Each member is read once, into a local, so the value checked is the value written.
  const aud = requireAudience(config, input.clientId);
  const userId: unknown = input.userId;
  const nonce: unknown = input.nonce;
  const authTime = requireMs(input.authTime, "authTime");
  const issuedAtMs = requireMs(input.issuedAtMs, "issuedAtMs");
  const user: unknown = input.user;
  if (!isWellFormedText(userId)) throw new TypeError(`${WHAT}: input.userId must be non-empty, well-formed text`);
  if (typeof nonce !== "string" || nonce.length === 0 || nonce.length > MAX_NONCE_LENGTH || !isPrintableAscii(nonce)) {
    throw new TypeError(`${WHAT}: input.nonce must be 1 to ${MAX_NONCE_LENGTH} printable ASCII characters`);
  }
  if (user === null || typeof user !== "object") throw new TypeError(`${WHAT}: input.user must be the user a redeemed code returned`);
  const { displayName, avatarUrl, login, email, emailVerified } = user as Record<keyof AuthCodeUser, unknown>;
  if (typeof displayName !== "string") throw new TypeError(`${WHAT}: input.user.displayName must be a string`);
  if (avatarUrl !== null && typeof avatarUrl !== "string") throw new TypeError(`${WHAT}: input.user.avatarUrl must be a string or null`);
  if (login !== undefined && typeof login !== "string") throw new TypeError(`${WHAT}: input.user.login must be a string when present`);
  if (email !== undefined && typeof email !== "string") throw new TypeError(`${WHAT}: input.user.email must be a string when present`);

  const iat = Math.floor(issuedAtMs / 1000);
  const claims: { -readonly [K in keyof IdTokenClaims]: IdTokenClaims[K] } = {
    iss: config.publicUrl,
    sub: userId,
    aud,
    iat,
    exp: iat + ID_TOKEN_LIFETIME_SECONDS,
    nonce,
    auth_time: Math.floor(authTime / 1000),
    name: cutName(displayName),
  };
  const username = typeof login === "string" ? cutName(login) : "";
  if (username !== "") claims.preferred_username = username;
  const picture = keptPicture(avatarUrl as string | null);
  if (picture !== undefined) claims.picture = picture;
  if (typeof email === "string" && email !== "") {
    claims.email = email;
    claims.email_verified = emailVerified === true;
  }

  const signingInput = `${encodeJson({ alg: "ES256", typ: "JWT", kid })}.${encodeJson(claims)}`;
  // signEs256 refuses anything but an ECDSA P-256 private key.
  const signature = await signEs256(key as CryptoKey, signingInput);
  return `${signingInput}.${base64urlEncode(signature)}`;
}
