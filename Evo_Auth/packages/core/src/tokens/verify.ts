// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0010 REQ-0012 REQ-0068 REQ-0069 ARC-0006 IMP-0009
// verifyAccessToken of ARC-0006 (REQ-0012, REQ-0069), bound once to the validated config and the public set as the
// key module gives it (publicSetOf). It reads no environment, request or storage and makes no network call: keys come
// only from that set, found by kid, and no header member is ever used to find one.
//
// Every byte of the token is the caller's. Nothing in the payload is trusted before the signature verifies, and the
// checks run in this order, each with its typed failure:
//   (a) shape: a string of at most MAX_TOKEN_LENGTH characters, three strict base64url parts, header and payload each
//       a UTF-8 JSON object: malformed;
//   (b) alg exactly ES256: unsupported_alg (jwk, jku and every other header member are ignored);
//   (c) kid a string naming a key of the set as it stands now: unknown_kid;
//   (d) a raw 64-byte signature valid over the signing input: bad_signature;
//   (e) claims: iss (wrong_iss), aud (wrong_aud; an array is refused), v (bad_version), then the types of the
//       version-1 claims (malformed), the verification claim vat when present (malformed unless a NumericDate no later
//       than iat plus the skew allowance, ARC-0121), the organisation claim o when present (malformed unless exactly { id, slg, rol }
//       within their rules, ARC-0083), then nbf (not_yet_valid) and exp (expired). Any other claim is ignored and left
//       out of the result.
// A missing iss, aud or v, or one of the wrong type, is malformed. The result is a value, never a throw, for anything
// a caller hands in, and a failure carries only its code: never the token, a claim or a key.

import {
  type AccessTokenClaims,
  MAX_TOKEN_LENGTH,
  TOKEN_VERSION,
  cutName,
  isId22,
  isNumericDate,
  isWellFormedText,
  keptPicture,
  readOrganizationClaim,
  readSettings,
} from "./claims.js";
import { importVerifyKey, verifyEs256 } from "../crypto/ecdsa.js";
import { base64urlDecode } from "../crypto/encoding.js";
import { PUBLIC_KEYS_VARIABLE, type PublicKeyRecord, type PublicKeySet, isKeyLive, readSetEntries } from "../keys/set.js";
import type { AuthConfig } from "../config/validate.js";

/** The typed failures of verifyAccessToken. */
export const ACCESS_TOKEN_FAILURES = Object.freeze([
  "malformed",
  "unsupported_alg",
  "unknown_kid",
  "bad_signature",
  "wrong_iss",
  "wrong_aud",
  "expired",
  "not_yet_valid",
  "bad_version",
] as const);

export type AccessTokenFailure = (typeof ACCESS_TOKEN_FAILURES)[number];

/** verifyAccessToken's outcome: the claims, or one typed failure. */
export type VerifyAccessTokenResult =
  | { readonly ok: true; readonly claims: AccessTokenClaims }
  | { readonly ok: false; readonly failure: AccessTokenFailure };

/** The verifier bound to one config and one public set. */
export interface AccessTokenVerifier {
  verifyAccessToken(token: unknown): Promise<VerifyAccessTokenResult>;
}

export interface AccessTokenVerifierOptions {
  /** The current time in milliseconds since the epoch; Date.now by default. Read once per verification. */
  readonly clock?: () => number;
}

const fatalUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const FAILURES = new Map<AccessTokenFailure, VerifyAccessTokenResult>(
  ACCESS_TOKEN_FAILURES.map((failure) => [failure, Object.freeze({ ok: false, failure })]),
);
function fail(failure: AccessTokenFailure): VerifyAccessTokenResult {
  return FAILURES.get(failure) as VerifyAccessTokenResult;
}

/** A JSON object decoded from strict base64url and strict UTF-8, or null. Its members are own data properties. */
function decodeObject(part: string): Record<string, unknown> | null {
  const bytes = base64urlDecode(part);
  if (bytes === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(fatalUtf8.decode(bytes));
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

/** An own member of a parsed JSON object; an inherited name such as toString or __proto__ reads as absent. */
function own(record: Record<string, unknown>, name: string): unknown {
  return Object.hasOwn(record, name) ? record[name] : undefined;
}

interface KeyEntry {
  readonly record: PublicKeyRecord;
  imported: Promise<CryptoKey> | undefined;
}

/**
 * Binds verifyAccessToken to the config validateConfig returned (publicUrl, appId, clockSkewSeconds) and to the
 * public set from publicSetOf. The set is checked again here and each kid recomputed. Keys are imported on first use
 * and cached by kid; a key is looked up only after its removeAfter is checked against the clock, so the cache never
 * keeps a retired key alive.
 */
export function createAccessTokenVerifier(
  config: AuthConfig,
  publicSet: PublicKeySet,
  options: AccessTokenVerifierOptions = {},
): AccessTokenVerifier {
  const settings = readSettings(config, "createAccessTokenVerifier");
  const clock = options?.clock ?? Date.now;
  if (typeof clock !== "function") throw new TypeError("createAccessTokenVerifier: options.clock must be a function");
  const keys = new Map<string, KeyEntry>();
  for (const { record, kid } of readSetEntries(publicSet)) keys.set(kid, { record, imported: undefined });

  function nowSeconds(): number {
    const ms: unknown = clock();
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0 || ms > Number.MAX_SAFE_INTEGER) {
      throw new TypeError("verifyAccessToken: options.clock must return milliseconds since the epoch");
    }
    return Math.floor(ms / 1000);
  }

  function importKey(kid: string, entry: KeyEntry): Promise<CryptoKey> {
    entry.imported ??= importVerifyKey(entry.record).catch(() => {
      entry.imported = undefined;
      // A configuration fault: publicSetOf's caller handed a set whose key does not import. Kids are public.
      throw new Error(`verifyAccessToken: the key ${kid} in ${PUBLIC_KEYS_VARIABLE} is not a valid P-256 public key`);
    });
    return entry.imported;
  }

  async function verifyAccessToken(token: unknown): Promise<VerifyAccessTokenResult> {
    const now = nowSeconds();

    // (a) Shape, before any decoding.
    if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) return fail("malformed");
    const first = token.indexOf(".");
    const second = first < 0 ? -1 : token.indexOf(".", first + 1);
    if (second < 0 || token.indexOf(".", second + 1) >= 0) return fail("malformed");
    const header = decodeObject(token.slice(0, first));
    const payload = header === null ? null : decodeObject(token.slice(first + 1, second));
    const signature = payload === null ? null : base64urlDecode(token.slice(second + 1));
    if (header === null || payload === null || signature === null) return fail("malformed");

    // (b) Only ES256, whatever key bytes signed the token.
    if (own(header, "alg") !== "ES256") return fail("unsupported_alg");

    // (c) The kid names a key of the set as it stands now.
    const kid = own(header, "kid");
    const entry = typeof kid === "string" ? keys.get(kid) : undefined;
    if (entry === undefined || !isKeyLive(entry.record, now)) return fail("unknown_kid");

    // (d) A raw 64-byte R || S signature over the first two parts as sent.
    if (signature.length !== 64) return fail("bad_signature");
    const key = await importKey(kid as string, entry);
    if (!(await verifyEs256(key, signature, token.slice(0, second)))) return fail("bad_signature");

    // (e) Claims, now that the payload is known to come from a key of the set.
    const iss = own(payload, "iss");
    if (typeof iss !== "string") return fail("malformed");
    if (iss !== settings.issuer) return fail("wrong_iss");
    const aud = own(payload, "aud");
    if (Array.isArray(aud)) return fail("wrong_aud");
    if (typeof aud !== "string") return fail("malformed");
    if (aud !== settings.audience) return fail("wrong_aud");
    if (!Object.hasOwn(payload, "v")) return fail("malformed");
    if (payload.v !== TOKEN_VERSION) return fail("bad_version");

    // Every version 1 claim is required but picture, vat and o. A member outside that list is ignored, as RFC 7519 section 4
    // has it, so a newer issuer can add a claim without a new v (REQ-0125, ARC-0070); it is never read and never
    // returned, since the claims below are built from the known names alone.
    const sub = own(payload, "sub");
    const sid = own(payload, "sid");
    const iat = own(payload, "iat");
    const nbf = own(payload, "nbf");
    const exp = own(payload, "exp");
    const jti = own(payload, "jti");
    const name = own(payload, "name");
    const picture = own(payload, "picture");
    if (!isWellFormedText(sub) || !isId22(sid) || !isId22(jti)) return fail("malformed");
    if (!isNumericDate(iat) || !isNumericDate(nbf) || !isNumericDate(exp)) return fail("malformed");
    if (typeof name !== "string" || cutName(name) !== name) return fail("malformed");
    if (picture !== undefined && (typeof picture !== "string" || keptPicture(picture) !== picture)) return fail("malformed");
    // The verification claim (ARC-0121), when present, is a NumericDate no later than the issue time plus the skew
    // allowance; an app's step-up decides from it, so a malformed one refuses the token.
    const vat = own(payload, "vat");
    if (vat !== undefined && (!isNumericDate(vat) || vat > iat + settings.skewSeconds)) return fail("malformed");
    // The organisation claim (ARC-0083), when present, is exactly { id, slg, rol } within their rules; anything else
    // there refuses the token, since a caller may decide permissions from it.
    const o = own(payload, "o");
    const organization = o === undefined ? null : readOrganizationClaim(o);
    if (o !== undefined && organization === null) return fail("malformed");

    // Both edges accept at the boundary, in whole seconds.
    if (nbf > now + settings.skewSeconds) return fail("not_yet_valid");
    if (exp < now - settings.skewSeconds) return fail("expired");

    const claims: { -readonly [K in keyof AccessTokenClaims]: AccessTokenClaims[K] } = {
      iss,
      aud,
      sub,
      sid,
      iat,
      nbf,
      exp,
      jti,
      v: TOKEN_VERSION,
      name,
    };
    if (picture !== undefined) claims.picture = picture;
    if (vat !== undefined) claims.vat = vat;
    if (organization !== null) claims.o = organization;
    return Object.freeze({ ok: true, claims: Object.freeze(claims) });
  }

  return Object.freeze({ verifyAccessToken });
}
