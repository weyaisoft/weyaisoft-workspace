// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0017 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 BRN-0067 BRN-0068 BRN-0069 BRN-0070 BRN-0071 BRN-0072 BRN-0073 BRN-0074 BRN-0075 BRN-0076 BRN-0077 REQ-0092 REQ-0093 REQ-0097 ARC-0040 ARC-0041 ARC-0042 IMP-0059
// The id_token check of oidc() (ARC-0041, REQ-0093, REQ-0097). The token is hostile input until every check has
// passed, and the checks run in this order, the first failure ending it: (1) three base64url parts, the header and
// payload JSON objects; (2) the header's alg is RS256 or ES256, read from the header against this allow-list and never
// from a key, so none, every HS* and anything else are refused before a key is looked at; (3) the JWKS is fetched on
// each call through the shared request rule (no redirect, the 10-second timeout, the 1 MiB cap) and nothing of it is
// kept between calls; (4) the candidate keys are those of the alg's key type, narrowed by kid when the header has one
// (the kid is a selection hint only), an RSA key whose modulus is shorter than 2048 bits is no candidate (RFC 7518
// section 3.3), and the signature must verify against one of them; (5) iss, aud and azp; (6) exp
// and iat with the skew, and sub; (7) the nonce, compared with the sealed one in constant time; (8) for a
// reverification, auth_time when present. Every failure is the same oauth_failed, carrying nothing from the token or
// the endpoint. Nothing here logs, and the function never throws.

import { timingSafeEqual } from "../crypto/digest.js";
import { base64urlDecode, utf8 } from "../crypto/encoding.js";
import { USER_AGENT, isRecord, oauthFailed, requestJsonObject } from "./request.js";
import type { ProviderFailure } from "./types.js";

/** What verifyIdToken checks the token against. Every member comes from configuration or core, never from the token. */
export interface VerifyIdTokenOptions {
  /** The configured issuer; iss must equal it, or one of otherIssuers, exactly. */
  readonly issuer: string;
  /**
   * Further exact values iss may take, for a service that documents more than one form of its issuer. Set only by a
   * preset inside this package (google(), ARC-0072); oidc() has no option that reaches it.
   */
  readonly otherIssuers?: readonly string[];
  /**
   * One further form iss may take: the template with `{claim}` replaced by the token's own claim of that name (review
   * 15 section 3, Microsoft's per-tenant issuer). The claim counts only when it is 1 to 128 letters, digits, _ or -.
   * Set only by a preset inside this package; oidc() has no option that reaches it.
   */
  readonly issuerTemplate?: IssuerTemplate;
  /** The provider's client id; aud must contain it. */
  readonly clientId: string;
  /** The configured JWKS address, fetched on each call. */
  readonly jwksUri: string;
  /** The nonce sealed in the sign-in cookie. */
  readonly nonce: string;
  /** The current time in whole seconds since the epoch. */
  readonly nowSeconds: number;
  /** The clock skew allowed, in whole seconds. */
  readonly skewSeconds: number;
  /** For a reverification, when it started, in whole seconds since the epoch; otherwise null. */
  readonly reauthenticatedAfter: number | null;
}

/** An issuer with one claim's value put in: `template` holds `{claim}` exactly once. */
export interface IssuerTemplate {
  readonly template: string;
  readonly claim: string;
}

/** A claim value an issuer template accepts: no slash, dot, colon or anything else that could reshape the address. */
const TEMPLATE_VALUE = /^[A-Za-z0-9_-]{1,128}$/;

/** The issuer the template gives for this token, or undefined when the token's claim is absent or not a plain value. */
function templatedIssuer(issuerTemplate: IssuerTemplate | undefined, payload: Record<string, unknown>): string | undefined {
  if (issuerTemplate === undefined) return undefined;
  const value = own(payload, issuerTemplate.claim);
  if (typeof value !== "string" || !TEMPLATE_VALUE.test(value)) return undefined;
  return issuerTemplate.template.replace(`{${issuerTemplate.claim}}`, () => value);
}

/** The token's claims after every check passed, or the one refusal. */
export type VerifyIdTokenResult = { readonly ok: true; readonly claims: Readonly<Record<string, unknown>> } | ProviderFailure;

/** How one allowed algorithm finds, imports and verifies with a key. */
interface AlgorithmRule {
  /** The JWK key type the algorithm's keys have. */
  readonly kty: string;
  /** The public members of a candidate key, as WebCrypto imports them, or undefined when they are missing. */
  readonly publicJwk: (key: Record<string, unknown>) => JsonWebKey | undefined;
  readonly importAlgorithm: RsaHashedImportParams | EcKeyImportParams;
  readonly verifyAlgorithm: AlgorithmIdentifier | EcdsaParams;
  /** The exact signature length in bytes, when the algorithm has one. */
  readonly signatureBytes?: number;
}

const text = (value: unknown): value is string => typeof value === "string" && value !== "";

/** The shortest RSA modulus RS256 may use, in bits (RFC 7518 section 3.3). */
const MIN_RSA_MODULUS_BITS = 2048;

/** The bit length of an RSA modulus given as a JWK's base64url `n`, leading zero bytes ignored; 0 when it does not decode. */
function modulusBits(n: string): number {
  const bytes = base64urlDecode(n);
  if (bytes === null) return 0;
  let start = 0;
  while (start < bytes.length && bytes[start] === 0) start += 1;
  if (start === bytes.length) return 0;
  return (bytes.length - start - 1) * 8 + (32 - Math.clz32(bytes[start] as number));
}

/**
 * The allow-list (REQ-0093): RS256 and ES256 only. A token's alg is looked up here and nowhere else; anything this map
 * does not hold is refused before the JWKS is fetched.
 */
const ALGORITHMS: ReadonlyMap<string, AlgorithmRule> = new Map<string, AlgorithmRule>([
  [
    "RS256",
    {
      kty: "RSA",
      // The size is read from n before the key is imported: a modulus shorter than 2048 bits is not used.
      publicJwk: (key) =>
        text(key["n"]) && text(key["e"]) && modulusBits(key["n"]) >= MIN_RSA_MODULUS_BITS ? { kty: "RSA", n: key["n"], e: key["e"] } : undefined,
      importAlgorithm: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      verifyAlgorithm: { name: "RSASSA-PKCS1-v1_5" },
    },
  ],
  [
    "ES256",
    {
      kty: "EC",
      publicJwk: (key) =>
        key["crv"] === "P-256" && text(key["x"]) && text(key["y"]) ? { kty: "EC", crv: "P-256", x: key["x"], y: key["y"] } : undefined,
      importAlgorithm: { name: "ECDSA", namedCurve: "P-256" },
      // ES256 signatures are the 64-byte r and s, which WebCrypto takes as they are (RFC 7518 section 3.4).
      verifyAlgorithm: { name: "ECDSA", hash: "SHA-256" },
      signatureBytes: 64,
    },
  ],
]);

/** The longest sub core accepts, in characters (REQ-0093). */
const MAX_SUB_LENGTH = 255;

const fatalUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** A JSON object decoded from strict base64url and strict UTF-8, or undefined. */
function decodeObject(part: string): Record<string, unknown> | undefined {
  const bytes = base64urlDecode(part);
  if (bytes === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(fatalUtf8.decode(bytes));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** An own member of a parsed JSON object; an inherited name such as toString or __proto__ reads as absent. */
function own(record: Record<string, unknown>, name: string): unknown {
  return Object.hasOwn(record, name) ? record[name] : undefined;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Whether any candidate key verifies the signature. A key that does not import is skipped. */
async function verifiesWithAny(
  rule: AlgorithmRule,
  candidates: readonly Record<string, unknown>[],
  signature: Uint8Array<ArrayBuffer>,
  signingInput: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  for (const candidate of candidates) {
    const jwk = rule.publicJwk(candidate);
    if (jwk === undefined) continue;
    try {
      const key = await crypto.subtle.importKey("jwk", jwk, rule.importAlgorithm, false, ["verify"]);
      if (await crypto.subtle.verify(rule.verifyAlgorithm, key, signature, signingInput)) return true;
    } catch {
      // A key WebCrypto refuses is no candidate.
    }
  }
  return false;
}

/** The checks in order; undefined at the first failure. */
async function checked(idToken: unknown, options: VerifyIdTokenOptions): Promise<Readonly<Record<string, unknown>> | undefined> {
  // (1) A compact JWS: three parts, the header and the payload JSON objects, the signature non-empty bytes.
  if (typeof idToken !== "string") return undefined;
  const parts = idToken.split(".");
  if (parts.length !== 3) return undefined;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = decodeObject(headerPart);
  const payload = decodeObject(payloadPart);
  const signature = base64urlDecode(signaturePart);
  if (header === undefined || payload === undefined || signature === null || signature.length === 0) return undefined;

  // (2) The algorithm comes from the header and must be on the allow-list. A critical header extension is one this
  // check does not understand, so it is refused (RFC 7515 section 4.1.11).
  const alg = own(header, "alg");
  const rule = typeof alg === "string" ? ALGORITHMS.get(alg) : undefined;
  if (rule === undefined || own(header, "crit") !== undefined) return undefined;
  const kid = own(header, "kid");
  if (kid !== undefined && typeof kid !== "string") return undefined;
  if (rule.signatureBytes !== undefined && signature.length !== rule.signatureBytes) return undefined;

  // (3) The JWKS, fetched now under the request rule.
  const jwks = await requestJsonObject(options.jwksUri, {
    method: "GET",
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
  });
  const keys = jwks === undefined ? undefined : own(jwks, "keys");
  if (!Array.isArray(keys)) return undefined;

  // (4) Candidates: keys of the algorithm's type (and alg, when a key names one) meant for signatures, narrowed by kid
  // when the header has one. An RSA candidate shorter than 2048 bits is then skipped by publicJwk.
  const candidates = keys.filter(
    (key): key is Record<string, unknown> =>
      isRecord(key) &&
      own(key, "kty") === rule.kty &&
      (own(key, "alg") === undefined || own(key, "alg") === alg) &&
      (own(key, "use") === undefined || own(key, "use") === "sig") &&
      (kid === undefined || own(key, "kid") === kid),
  );
  if (!(await verifiesWithAny(rule, candidates, signature, utf8(`${headerPart}.${payloadPart}`)))) return undefined;

  // (5) The issuer exactly (the configured one, one of the preset's other documented forms, or the preset's template
  // with the token's own claim put in); the client among the audiences; azp naming the client when there are several
  // audiences, and whenever azp is present.
  const iss = own(payload, "iss");
  if (
    typeof iss !== "string" ||
    (iss !== options.issuer && !(options.otherIssuers ?? []).includes(iss) && iss !== templatedIssuer(options.issuerTemplate, payload))
  ) {
    return undefined;
  }
  const aud = own(payload, "aud");
  const audiences = typeof aud === "string" ? [aud] : Array.isArray(aud) && aud.every((each) => typeof each === "string") ? (aud as string[]) : [];
  if (!audiences.includes(options.clientId)) return undefined;
  const azp = own(payload, "azp");
  if (audiences.length > 1 && azp !== options.clientId) return undefined;
  if (azp !== undefined && azp !== options.clientId) return undefined;

  // (6) The times, with the skew, and the subject.
  const exp = own(payload, "exp");
  const iat = own(payload, "iat");
  if (!isNumber(exp) || exp <= options.nowSeconds - options.skewSeconds) return undefined;
  if (!isNumber(iat) || iat > options.nowSeconds + options.skewSeconds) return undefined;
  const sub = own(payload, "sub");
  if (typeof sub !== "string" || sub.length < 1 || sub.length > MAX_SUB_LENGTH) return undefined;

  // (7) The nonce sealed at start, compared in constant time.
  const nonce = own(payload, "nonce");
  if (typeof nonce !== "string" || !(await timingSafeEqual(nonce, options.nonce))) return undefined;

  // (8) A reverification: a present auth_time must be no earlier than the start minus the skew. An absent one passes:
  // the round trip then proves control of the provider session, not a fresh login (REQ-0097).
  if (options.reauthenticatedAfter !== null) {
    const authTime = own(payload, "auth_time");
    if (authTime !== undefined && (!isNumber(authTime) || authTime < options.reauthenticatedAfter - options.skewSeconds)) return undefined;
  }
  return Object.freeze({ ...payload });
}

/**
 * Checks an id_token (ARC-0041) and returns its claims, or the one oauth_failed for any failure. Never throws, whatever
 * the token or the JWKS endpoint holds.
 */
export async function verifyIdToken(idToken: unknown, options: VerifyIdTokenOptions): Promise<VerifyIdTokenResult> {
  try {
    const claims = await checked(idToken, options);
    return claims === undefined ? oauthFailed() : { ok: true, claims };
  } catch {
    return oauthFailed();
  }
}
