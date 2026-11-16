// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0010 REQ-0012 REQ-0068 REQ-0069 ARC-0006 IMP-0009
// The access token's fixed shape (ARC-0006): the claim list, the size rules for name and picture, and the settings
// the signer and the verifier read. Both sides use these same rules, so the verifier accepts exactly what the signer
// can write.
//
// Size (REQ-0010). The custom claims are name, picture, sid and v; they must serialise to at most 1,200 bytes for
// every name and picture. The records' two rules (name cut to 128 characters, picture only an https URL of at most
// 512 characters) do not guarantee that alone: a name of 128 control characters is 768 bytes of JSON escapes, and a
// picture of 512 characters outside ASCII is up to 1,536 bytes. Two narrow rules close the gap:
// - name: control characters U+0000 to U+001F are dropped and a lone surrogate becomes U+FFFD before the cut, so each
//   UTF-16 unit kept costs at most 3 bytes of JSON (a name of at most 384 bytes);
// - picture: also left out unless every character is visible ASCII other than " and \, so its JSON form is its own
//   characters (at most 512 bytes).
// A "character" is a UTF-16 code unit and the cut never splits a surrogate pair (the smaller of the two readings;
// the design notes do not define it). The worst case is then 61 + 384 + 512 = 957 bytes.
//
// The organisation claim o (ARC-0083) is { id, slg, rol }: the active organisation's id, its slug and the member's
// role key, present only while organisations are on and the session has an active organisation the user is still a
// member of. Each member is a string JSON writes as its own characters (readOrganizationClaim), so o adds at most 168
// bytes and the worst case with it is 1,125 bytes.
//
// The verification claim vat (ARC-0121, REQ-0187) is the session's last verification in whole seconds since the epoch,
// present only when the session has one. It is a non-negative whole number; until the year 2286 it has at most 10
// digits, so with its comma and quoted name it adds at most 17 bytes, and the worst case with o and vat is 1,142 bytes
// (measured by TST-0191), within the 1,200-byte budget.

import type { AuthConfig } from "../config/validate.js";
import { ROLE_KEY_PATTERN, isOrganizationSlug } from "../storage/records.js";

/**
 * The claim names, in the order the signer writes them. picture is left out when the rules drop it, and vat when the
 * session was never verified (ARC-0121). The organisation claim o, when present, follows them (ARC-0083).
 */
export const CLAIM_NAMES = Object.freeze(["iss", "aud", "sub", "sid", "iat", "nbf", "exp", "jti", "v", "name", "picture", "vat"] as const);

/**
 * Every claim the token can carry, the organisation claim o included: the release check's claims list (review 21
 * Q18), kept apart from CLAIM_NAMES, which is the signer's order without o.
 */
export const TOKEN_CLAIMS = Object.freeze([...CLAIM_NAMES, "o"] as const);

/** The one claim format version. */
export const TOKEN_VERSION = 1;

/** The longest name kept, in UTF-16 code units. */
export const MAX_NAME_UNITS = 128;

/** The longest picture URL kept, in characters. */
export const MAX_PICTURE_LENGTH = 512;

/**
 * The longest token the verifier decodes. Every token this service issues also travels in the session cookie,
 * whose whole Set-Cookie header stays under 4,096 bytes, so no issued token reaches this length; the signer refuses
 * to write one that would.
 */
export const MAX_TOKEN_LENGTH = 4096;

/**
 * The organisation claim (ARC-0083): the active organisation's id, its slug and the member's role key. It carries no
 * permission: those are worked out from the role through the config the verifier holds.
 */
export interface OrganizationClaim {
  readonly id: string;
  readonly slg: string;
  readonly rol: string;
}

/** The verified claims. picture, vat and o are absent when they were left out. */
export interface AccessTokenClaims {
  readonly iss: string;
  readonly aud: string;
  readonly sub: string;
  readonly sid: string;
  readonly iat: number;
  readonly nbf: number;
  readonly exp: number;
  readonly jti: string;
  readonly v: 1;
  readonly name: string;
  readonly picture?: string;
  /** The session's last verification, in whole seconds since the epoch; absent for a session never verified. */
  readonly vat?: number;
  readonly o?: OrganizationClaim;
}

// A session id and a jti: 16 random bytes as exactly 22 base64url characters (ARC-0005, ARC-0006).
const ID_22 = /^[A-Za-z0-9_-]{22}$/;
// An RFC 7638 SHA-256 thumbprint: 32 bytes as exactly 43 base64url characters.
const KID = /^[A-Za-z0-9_-]{43}$/;
// Visible ASCII except " and \: the characters JSON writes as themselves.
const PICTURE_CHARS = /^[\x21\x23-\x5B\x5D-\x7E]+$/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export function isId22(value: unknown): value is string {
  return typeof value === "string" && ID_22.test(value);
}

export function isKid(value: unknown): value is string {
  return typeof value === "string" && KID.test(value);
}

/** A non-empty string with no lone surrogate, so its UTF-8 form is exact. */
export function isWellFormedText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !LONE_SURROGATE.test(value);
}

/** A JWT NumericDate as this service writes it: whole seconds since 1970, 0 or more. */
export function isNumericDate(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * The name as the token carries it: control characters U+0000 to U+001F dropped, each lone surrogate replaced by
 * U+FFFD, then cut to 128 UTF-16 code units without splitting a surrogate pair.
 */
export function cutName(name: string): string {
  let out = "";
  let units = 0;
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code < 0x20) continue;
    let piece: string;
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = name.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        piece = name.slice(i, i + 2);
        i++;
      } else {
        piece = "�";
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      piece = "�";
    } else {
      piece = name[i] as string;
    }
    if (units + piece.length > MAX_NAME_UNITS) break;
    out += piece;
    units += piece.length;
  }
  return out;
}

// An organisation id: 1 to 64 visible ASCII characters other than " and \ (the storage id bound, ARC-0005), so its
// JSON form is its own characters.
const ORGANIZATION_ID = /^[\x21\x23-\x5B\x5D-\x7E]{1,64}$/;

/**
 * The organisation claim when `value` is exactly one: a plain object of the three members id, slg and rol and no
 * other, each a string within its rule. Otherwise null. The signer and the verifier both use it.
 */
export function readOrganizationClaim(value: unknown): OrganizationClaim | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 3 || !keys.includes("id") || !keys.includes("slg") || !keys.includes("rol")) return null;
  const { id, slg, rol } = record;
  if (typeof id !== "string" || !ORGANIZATION_ID.test(id)) return null;
  if (!isOrganizationSlug(slg)) return null;
  if (typeof rol !== "string" || !ROLE_KEY_PATTERN.test(rol)) return null;
  return Object.freeze({ id, slg, rol });
}

/** The picture as the token carries it, or undefined when it is left out. */
export function keptPicture(url: string | null): string | undefined {
  if (typeof url !== "string" || url.length > MAX_PICTURE_LENGTH || !PICTURE_CHARS.test(url)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  return parsed.protocol === "https:" ? url : undefined;
}

/** The settings the token service reads, copied once from the validated config. */
export interface TokenSettings {
  readonly issuer: string;
  readonly audience: string;
  readonly lifetimeSeconds: number;
  readonly skewSeconds: number;
}

function requireInteger(value: unknown, setting: string, min: number, max: number, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new TypeError(`${what}: the config's ${setting} must be a whole number from ${min} to ${max}; pass the object validateConfig returns`);
  }
  return value;
}

/**
 * Reads the four settings from the config validateConfig returns, refusing (by setting name, never value) a config
 * that lacks them. A configuration fault, so it throws at start-up.
 */
export function readSettings(config: AuthConfig, what: string): TokenSettings {
  if (config === null || typeof config !== "object") throw new TypeError(`${what}: pass the config object validateConfig returns`);
  const issuer: unknown = config.publicUrl;
  const audience: unknown = config.appId;
  if (!isWellFormedText(issuer)) throw new TypeError(`${what}: the config's publicUrl must be text; pass the object validateConfig returns`);
  if (!isWellFormedText(audience)) throw new TypeError(`${what}: the config's appId must be text; pass the object validateConfig returns`);
  return Object.freeze({
    issuer,
    audience,
    lifetimeSeconds: requireInteger(config.accessToken?.lifetimeSeconds, "accessToken.lifetimeSeconds", 60, 900, what),
    skewSeconds: requireInteger(config.clockSkewSeconds, "clockSkewSeconds", 0, 60, what),
  });
}
