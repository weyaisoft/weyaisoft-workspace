// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0008 REQ-0011 REQ-0013 REQ-0052 REQ-0056 REQ-0075 ARC-0003 IMP-0006
// Internal keys from the master secret (REQ-0056, ARC-0003): HKDF-SHA-256 over the decoded bytes of
// EVO_AUTH_SECRET with the fixed salt evo-auth and one versioned label per purpose. No internal key is a
// separate secret, and a new purpose takes a new label rather than reusing a key.

import { type Bytes, isUint8Array, utf8 } from "./encoding.js";

/** The fixed HKDF salt. */
export const HKDF_SALT = "evo-auth";

/** The phase 1 labels, one per purpose. */
export const HKDF_LABELS = {
  /** The client-address HMAC key. */
  clientAddress: "evo-auth/v1/client-address",
  /** The sign-in cookie's AES-256-GCM key (REQ-0075). */
  oauthFlow: "evo-auth/v1/oauth-flow",
  /** The refresh MAC key (REQ-0008). */
  refreshMac: "evo-auth/v1/refresh-mac",
} as const;

export type HkdfLabel = (typeof HKDF_LABELS)[keyof typeof HKDF_LABELS];

const KNOWN_LABELS: ReadonlySet<string> = new Set(Object.values(HKDF_LABELS));

/** The smallest master secret, in decoded bytes (REQ-0056). */
export const MIN_MASTER_SECRET_BYTES = 32;

/** HKDF-SHA-256 (RFC 5869) with any salt and info, giving length bytes (1 to 8160). */
export async function hkdfSha256(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Promise<Bytes> {
  if (!isUint8Array(ikm) || !isUint8Array(salt) || !isUint8Array(info)) {
    throw new TypeError("hkdfSha256: the key material, salt and info must be Uint8Arrays");
  }
  if (!Number.isInteger(length) || length < 1 || length > 255 * 32) {
    throw new RangeError("hkdfSha256: the length must be an integer from 1 to 8160");
  }
  const base = await crypto.subtle.importKey("raw", new Uint8Array(ikm), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(salt), info: new Uint8Array(info) },
    base,
    length * 8,
  );
  return new Uint8Array(bits);
}

/**
 * The 32-byte key for one purpose: HKDF-SHA-256 with the decoded master secret as input key material,
 * the salt evo-auth and the purpose's label as info. Refuses a master secret under 32 bytes and any
 * label that is not one of HKDF_LABELS.
 */
export async function hkdf(masterSecretBytes: Uint8Array, label: HkdfLabel): Promise<Bytes> {
  if (!isUint8Array(masterSecretBytes) || masterSecretBytes.length < MIN_MASTER_SECRET_BYTES) {
    throw new TypeError(`hkdf: the master secret must be at least ${MIN_MASTER_SECRET_BYTES} bytes`);
  }
  if (typeof label !== "string" || !KNOWN_LABELS.has(label)) throw new TypeError("hkdf: unknown label");
  return hkdfSha256(masterSecretBytes, utf8(HKDF_SALT), utf8(label), 32);
}

async function importDerived(
  masterSecretBytes: Uint8Array,
  label: HkdfLabel,
  algorithm: HmacImportParams | Algorithm,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const raw = await hkdf(masterSecretBytes, label);
  try {
    return await crypto.subtle.importKey("raw", raw, algorithm, false, usages);
  } finally {
    raw.fill(0);
  }
}

/** The client-address key: a non-extractable HMAC-SHA-256 key from evo-auth/v1/client-address. */
export function deriveClientAddressKey(masterSecretBytes: Uint8Array): Promise<CryptoKey> {
  return importDerived(masterSecretBytes, HKDF_LABELS.clientAddress, { name: "HMAC", hash: "SHA-256" }, ["sign"]);
}

/** The sign-in cookie key: a non-extractable AES-256-GCM key from evo-auth/v1/oauth-flow. */
export function deriveOAuthFlowKey(masterSecretBytes: Uint8Array): Promise<CryptoKey> {
  return importDerived(masterSecretBytes, HKDF_LABELS.oauthFlow, { name: "AES-GCM" }, ["encrypt", "decrypt"]);
}

/**
 * The label of the email-challenge key (review 15 section 1, ARC-0095), in the style of the phase 1 labels. It is kept
 * beside HKDF_LABELS rather than in it, which lists the phase 1 labels only.
 */
export const EMAIL_CHALLENGE_LABEL = "evo-auth/v1/email-challenge";

/**
 * The label of the pending sign-in cookie's key (review 16 section 13 point 10, ARC-0116), kept beside HKDF_LABELS as
 * EMAIL_CHALLENGE_LABEL is.
 */
export const SIGN_IN_CHALLENGE_LABEL = "evo-auth/v1/signin-challenge";

/**
 * The key the __Host-evo_signin cookie is sealed under: a non-extractable AES-256-GCM key from
 * evo-auth/v1/signin-challenge, so the cookie opens under no other cookie's key. Refuses a master secret under 32 bytes.
 */
export async function deriveSignInChallengeKey(masterSecretBytes: Uint8Array): Promise<CryptoKey> {
  if (!isUint8Array(masterSecretBytes) || masterSecretBytes.length < MIN_MASTER_SECRET_BYTES) {
    throw new TypeError(`deriveSignInChallengeKey: the master secret must be at least ${MIN_MASTER_SECRET_BYTES} bytes`);
  }
  const raw = await hkdfSha256(masterSecretBytes, utf8(HKDF_SALT), utf8(SIGN_IN_CHALLENGE_LABEL), 32);
  try {
    return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  } finally {
    raw.fill(0);
  }
}

/**
 * The email-challenge key: a non-extractable HMAC-SHA-256 key from evo-auth/v1/email-challenge, which a challenge's code
 * and link token are hashed with, so a stolen table cannot be reversed to a code. Refuses a master secret under 32 bytes.
 */
export async function deriveEmailChallengeKey(masterSecretBytes: Uint8Array): Promise<CryptoKey> {
  if (!isUint8Array(masterSecretBytes) || masterSecretBytes.length < MIN_MASTER_SECRET_BYTES) {
    throw new TypeError(`deriveEmailChallengeKey: the master secret must be at least ${MIN_MASTER_SECRET_BYTES} bytes`);
  }
  const raw = await hkdfSha256(masterSecretBytes, utf8(HKDF_SALT), utf8(EMAIL_CHALLENGE_LABEL), 32);
  try {
    return await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  } finally {
    raw.fill(0);
  }
}

/**
 * The labels of the second factor's two keys (review 16 sections 3, 4 and 13 point 10; ARC-0112, ARC-0114). Their input
 * key material is the decoded EVO_AUTH_SECOND_FACTOR_KEY, not EVO_AUTH_SECRET, so they are kept beside HKDF_LABELS
 * rather than in it, and hkdf's own label check and callers are unchanged.
 */
export const SECOND_FACTOR_SECRET_LABEL = "evo-auth/v1/second-factor-secret";
export const BACKUP_CODE_LABEL = "evo-auth/v1/backup-code";

/**
 * A non-extractable key for one label from the given input key material: HKDF-SHA-256 with the salt evo-auth and the
 * label as info, 32 bytes, imported and then wiped. Refuses key material under 32 bytes (review 16 section 13 point 8:
 * EVO_AUTH_SECOND_FACTOR_KEY has EVO_AUTH_SECRET's format).
 */
async function importLabelledKey(
  keyMaterial: Uint8Array,
  label: string,
  what: string,
  algorithm: HmacImportParams | Algorithm,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  if (!isUint8Array(keyMaterial) || keyMaterial.length < MIN_MASTER_SECRET_BYTES) {
    throw new TypeError(`${what}: the key material must be at least ${MIN_MASTER_SECRET_BYTES} bytes`);
  }
  const raw = await hkdfSha256(keyMaterial, utf8(HKDF_SALT), utf8(label), 32);
  try {
    return await crypto.subtle.importKey("raw", raw, algorithm, false, usages);
  } finally {
    raw.fill(0);
  }
}

/**
 * The key an authenticator secret is sealed under: a non-extractable AES-256-GCM key from evo-auth/v1/second-factor-secret,
 * derived from the decoded bytes of EVO_AUTH_SECOND_FACTOR_KEY (ARC-0112).
 */
export function deriveSecondFactorSecretKey(secondFactorKeyBytes: Uint8Array): Promise<CryptoKey> {
  return importLabelledKey(secondFactorKeyBytes, SECOND_FACTOR_SECRET_LABEL, "deriveSecondFactorSecretKey", { name: "AES-GCM" }, [
    "encrypt",
    "decrypt",
  ]);
}

/**
 * The key backup codes are hashed with: a non-extractable HMAC-SHA-256 key from evo-auth/v1/backup-code, derived from the
 * decoded bytes of EVO_AUTH_SECOND_FACTOR_KEY (ARC-0114, review 16 section 13 point 9).
 */
export function deriveBackupCodeKey(secondFactorKeyBytes: Uint8Array): Promise<CryptoKey> {
  return importLabelledKey(secondFactorKeyBytes, BACKUP_CODE_LABEL, "deriveBackupCodeKey", { name: "HMAC", hash: "SHA-256" }, ["sign"]);
}

/** The refresh MAC key: a non-extractable HMAC-SHA-256 key from evo-auth/v1/refresh-mac (REQ-0008). */
export function deriveRefreshMacKey(masterSecretBytes: Uint8Array): Promise<CryptoKey> {
  return importDerived(masterSecretBytes, HKDF_LABELS.refreshMac, { name: "HMAC", hash: "SHA-256" }, ["sign"]);
}
