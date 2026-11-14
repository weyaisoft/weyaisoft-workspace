// SPDX-License-Identifier: MIT
// Passkey verification (ARC-0074): decides whether a registration or a sign-in response from the browser is genuine.
// The browser's fields arrive as bytes, already decoded from base64url. The challenge, origin and rpId are the
// server's. Nothing here reads storage, cookies or the clock.
//
// Registration (verifyRegistration): clientDataJSON has type webauthn.create, the expected challenge, the expected
// origin exactly and crossOrigin absent or false; the attestation object holds authenticator data whose rpIdHash is
// SHA-256 of the rpId, with user-present, user-verified and attested credential data whose COSE key imports. The
// attestation statement is not verified: the server asks for attestation none.
//
// Sign-in (verifyAssertion): type webauthn.get, the same challenge, origin and rpIdHash rules and both flags, and the
// signature over authenticatorData || SHA-256(clientDataJSON) verified with the stored key by its stored algorithm
// (ES256 after DER-to-raw, or RS256). The sign counter is returned as sent; comparing it with the stored one is the
// caller's job.
//
// Every size is checked before any work. Every failure is the same refusal, a value and never a throw, carrying only
// a reason code for the log: never a challenge, key, credential id, origin or signature.

import { MAX_AUTHENTICATOR_DATA_BYTES, type AuthenticatorData, parseAuthenticatorData } from "./authenticator-data.js";
import { MAX_CBOR_BYTES, decodeCbor, isCborBytes, isCborMap } from "./cbor.js";
import { COSE_ES256, type CoseAlgorithm, MAX_COSE_KEY_BYTES, importCoseKey, importStoredCoseKey } from "./cose.js";
import { derToRawEcdsa } from "./der.js";
import { sha256, timingSafeEqual } from "../crypto/digest.js";
import { type Bytes, base64urlDecode, base64urlEncode, isUint8Array } from "../crypto/encoding.js";

/** The largest attestation object accepted, in bytes. */
export const MAX_ATTESTATION_OBJECT_BYTES = MAX_CBOR_BYTES;
/** The largest clientDataJSON accepted, in bytes. */
export const MAX_CLIENT_DATA_BYTES = 4096;
/** The largest signature accepted, in bytes: an RS256 signature with a 4096-bit key. */
export const MAX_SIGNATURE_BYTES = 512;
export { MAX_AUTHENTICATOR_DATA_BYTES, MAX_CREDENTIAL_ID_BYTES } from "./authenticator-data.js";

/** The reason codes of a refusal, for the log. */
export const PASSKEY_FAILURES = Object.freeze([
  "invalid_expectation",
  "malformed_input",
  "oversized",
  "malformed_client_data",
  "wrong_type",
  "wrong_challenge",
  "wrong_origin",
  "cross_origin",
  "malformed_attestation",
  "malformed_authenticator_data",
  "wrong_rp_id",
  "user_not_present",
  "user_not_verified",
  "unsupported_key",
  "invalid_stored_key",
  "bad_signature",
] as const);

export type PasskeyFailure = (typeof PASSKEY_FAILURES)[number];

export interface PasskeyRefusal {
  readonly ok: false;
  readonly reason: PasskeyFailure;
}

/** What the server expects of a ceremony. */
export interface PasskeyExpectation {
  /** The challenge the server issued, as bytes. */
  readonly challenge: Uint8Array;
  /** The origin the response must come from, matched exactly. */
  readonly origin: string;
  readonly rpId: string;
}

/** A registration response's fields, decoded from base64url. */
export interface RegistrationResponse {
  readonly clientDataJSON: Uint8Array;
  readonly attestationObject: Uint8Array;
}

export type RegistrationResult =
  | {
      readonly ok: true;
      /** The credential id in base64url. */
      readonly credentialId: string;
      /** The COSE key in base64url, as the authenticator wrote it. */
      readonly publicKey: string;
      readonly algorithm: CoseAlgorithm;
      readonly signCount: number;
      readonly backupEligible: boolean;
      readonly backedUp: boolean;
    }
  | PasskeyRefusal;

/** A sign-in response's fields, decoded from base64url. */
export interface AssertionResponse {
  readonly clientDataJSON: Uint8Array;
  readonly authenticatorData: Uint8Array;
  readonly signature: Uint8Array;
}

/** The stored passkey's key, as verifyRegistration returned it. */
export interface StoredPasskeyKey {
  readonly publicKey: string;
  readonly algorithm: number;
}

export type AssertionResult =
  | {
      readonly ok: true;
      readonly signCount: number;
      readonly backupEligible: boolean;
      readonly backedUp: boolean;
    }
  | PasskeyRefusal;

const REFUSALS = new Map<PasskeyFailure, PasskeyRefusal>(
  PASSKEY_FAILURES.map((reason) => [reason, Object.freeze({ ok: false, reason })]),
);
function refuse(reason: PasskeyFailure): PasskeyRefusal {
  return REFUSALS.get(reason)!;
}

const fatalUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function readExpectation(expected: unknown): PasskeyExpectation | null {
  if (typeof expected !== "object" || expected === null) return null;
  const { challenge, origin, rpId } = expected as Record<string, unknown>;
  if (!isUint8Array(challenge) || challenge.length === 0) return null;
  if (typeof origin !== "string" || origin.length === 0 || typeof rpId !== "string" || rpId.length === 0) return null;
  return { challenge, origin, rpId };
}

/** Reads the named byte fields of a response, or null if one is missing or not bytes. */
function readFields<K extends string>(input: unknown, names: readonly K[]): Record<K, Uint8Array> | null {
  if (typeof input !== "object" || input === null) return null;
  const out = {} as Record<K, Uint8Array>;
  for (const name of names) {
    const value = (input as Record<string, unknown>)[name];
    if (!isUint8Array(value)) return null;
    out[name] = value;
  }
  return out;
}

/** Checks clientDataJSON's type, challenge, origin and crossOrigin. Unknown members, such as topOrigin, are ignored. */
async function checkClientData(
  clientDataJSON: Uint8Array,
  type: "webauthn.create" | "webauthn.get",
  expected: PasskeyExpectation,
): Promise<PasskeyRefusal | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fatalUtf8.decode(clientDataJSON));
  } catch {
    return refuse("malformed_client_data");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return refuse("malformed_client_data");
  const data = parsed as Record<string, unknown>;
  const own = (name: string): unknown => (Object.hasOwn(data, name) ? data[name] : undefined);

  if (own("type") !== type) return refuse("wrong_type");
  const challenge = base64urlDecode(own("challenge"));
  if (challenge === null || !(await timingSafeEqual(challenge, expected.challenge))) return refuse("wrong_challenge");
  if (own("origin") !== expected.origin) return refuse("wrong_origin");
  const crossOrigin = own("crossOrigin");
  if (crossOrigin !== undefined && crossOrigin !== false) return refuse("cross_origin");
  return null;
}

/** Checks the authenticator data's rpIdHash and the user-present and user-verified flags. */
async function checkAuthenticator(data: AuthenticatorData, rpId: string): Promise<PasskeyRefusal | null> {
  if (!(await timingSafeEqual(data.rpIdHash, await sha256(rpId)))) return refuse("wrong_rp_id");
  if (!data.flags.userPresent) return refuse("user_not_present");
  if (!data.flags.userVerified) return refuse("user_not_verified");
  return null;
}

async function registration(input: unknown, expectation: unknown): Promise<RegistrationResult> {
  const expected = readExpectation(expectation);
  if (expected === null) return refuse("invalid_expectation");
  const fields = readFields(input, ["clientDataJSON", "attestationObject"] as const);
  if (fields === null) return refuse("malformed_input");
  const { clientDataJSON, attestationObject } = fields;
  if (clientDataJSON.length > MAX_CLIENT_DATA_BYTES || attestationObject.length > MAX_ATTESTATION_OBJECT_BYTES) {
    return refuse("oversized");
  }

  const clientFailure = await checkClientData(clientDataJSON, "webauthn.create", expected);
  if (clientFailure !== null) return clientFailure;

  const attestation = decodeCbor(attestationObject);
  if (!isCborMap(attestation)) return refuse("malformed_attestation");
  const authDataBytes = attestation.get("authData");
  if (typeof attestation.get("fmt") !== "string" || !isCborMap(attestation.get("attStmt")) || !isCborBytes(authDataBytes)) {
    return refuse("malformed_attestation");
  }
  if (authDataBytes.length > MAX_AUTHENTICATOR_DATA_BYTES) return refuse("oversized");
  const authData = parseAuthenticatorData(authDataBytes);
  if (authData === null || authData.attested === null) return refuse("malformed_authenticator_data");

  const authenticatorFailure = await checkAuthenticator(authData, expected.rpId);
  if (authenticatorFailure !== null) return authenticatorFailure;

  const { credentialId, publicKeyBytes, publicKey } = authData.attested;
  if (publicKeyBytes.length > MAX_COSE_KEY_BYTES) return refuse("unsupported_key");
  const imported = await importCoseKey(publicKey);
  if (imported === null) return refuse("unsupported_key");

  return Object.freeze({
    ok: true,
    credentialId: base64urlEncode(credentialId),
    publicKey: base64urlEncode(publicKeyBytes),
    algorithm: imported.algorithm,
    signCount: authData.signCount,
    backupEligible: authData.flags.backupEligible,
    backedUp: authData.flags.backedUp,
  });
}

async function assertion(input: unknown, expectation: unknown, storedKey: unknown): Promise<AssertionResult> {
  const expected = readExpectation(expectation);
  if (expected === null) return refuse("invalid_expectation");
  const fields = readFields(input, ["clientDataJSON", "authenticatorData", "signature"] as const);
  if (fields === null) return refuse("malformed_input");
  const { clientDataJSON, authenticatorData, signature } = fields;
  if (
    clientDataJSON.length > MAX_CLIENT_DATA_BYTES ||
    authenticatorData.length > MAX_AUTHENTICATOR_DATA_BYTES ||
    signature.length > MAX_SIGNATURE_BYTES
  ) {
    return refuse("oversized");
  }

  const clientFailure = await checkClientData(clientDataJSON, "webauthn.get", expected);
  if (clientFailure !== null) return clientFailure;

  // A sign-in carries no attested credential data.
  const authData = parseAuthenticatorData(authenticatorData);
  if (authData === null || authData.attested !== null) return refuse("malformed_authenticator_data");
  const authenticatorFailure = await checkAuthenticator(authData, expected.rpId);
  if (authenticatorFailure !== null) return authenticatorFailure;

  const { publicKey, algorithm } = (typeof storedKey === "object" && storedKey !== null ? storedKey : {}) as Record<string, unknown>;
  const imported = await importStoredCoseKey(publicKey, algorithm);
  if (imported === null) return refuse("invalid_stored_key");

  const clientDataHash = await sha256(clientDataJSON);
  const signed: Bytes = new Uint8Array(authenticatorData.length + clientDataHash.length);
  signed.set(authenticatorData, 0);
  signed.set(clientDataHash, authenticatorData.length);

  let valid = false;
  if (imported.algorithm === COSE_ES256) {
    const raw = derToRawEcdsa(signature);
    if (raw === null) return refuse("bad_signature");
    valid = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, imported.key, raw, signed);
  } else {
    // An RSA signature of the wrong length may reject rather than answer false.
    valid = await crypto.subtle
      .verify({ name: "RSASSA-PKCS1-v1_5" }, imported.key, new Uint8Array(signature), signed)
      .catch(() => false);
  }
  if (!valid) return refuse("bad_signature");

  return Object.freeze({
    ok: true,
    signCount: authData.signCount,
    backupEligible: authData.flags.backupEligible,
    backedUp: authData.flags.backedUp,
  });
}

/**
 * Verifies a registration response against what the server expects. On success it returns the credential id and the
 * COSE public key in base64url, the algorithm (-7 or -257), the sign counter and the two backup flags.
 */
export async function verifyRegistration(input: RegistrationResponse, expected: PasskeyExpectation): Promise<RegistrationResult> {
  try {
    return await registration(input, expected);
  } catch {
    // Every check above returns a value; this keeps the promise from rejecting whatever the runtime throws.
    return refuse("malformed_input");
  }
}

/**
 * Verifies a sign-in response against what the server expects and the stored key of the passkey it names. On success
 * it returns the sign counter as the authenticator sent it and the two backup flags.
 */
export async function verifyAssertion(
  input: AssertionResponse,
  expected: PasskeyExpectation,
  storedKey: StoredPasskeyKey,
): Promise<AssertionResult> {
  try {
    return await assertion(input, expected, storedKey);
  } catch {
    return refuse("malformed_input");
  }
}
