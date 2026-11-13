// SPDX-License-Identifier: MIT
// The authenticator data of WebAuthn (Level 3, section 6.1): rpIdHash (32 bytes), flags (1), signCount (4, big-endian),
// then the attested credential data when AT is set (AAGUID 16, credential id length 2, credential id, COSE key) and an
// extensions map when ED is set (ARC-0074). Nothing may follow: with ED clear the data ends after the credential data,
// with ED set the extensions map takes exactly what is left. Extensions are decoded only to find their end and are
// never read. Null for anything malformed.

import { type CborValue, decodeCborItem, isCborMap } from "./cbor.js";
import { type Bytes, isUint8Array } from "../crypto/encoding.js";

/** The largest authenticator data accepted, in bytes. */
export const MAX_AUTHENTICATOR_DATA_BYTES = 4096;

/** The longest credential id WebAuthn allows, in bytes. */
export const MAX_CREDENTIAL_ID_BYTES = 1023;

const UP = 0x01;
const UV = 0x04;
const BE = 0x08;
const BS = 0x10;
const AT = 0x40;
const ED = 0x80;

export interface AuthenticatorFlags {
  readonly userPresent: boolean;
  readonly userVerified: boolean;
  readonly backupEligible: boolean;
  readonly backedUp: boolean;
}

export interface AttestedCredentialData {
  readonly aaguid: Bytes;
  readonly credentialId: Bytes;
  /** The COSE key exactly as the authenticator wrote it. */
  readonly publicKeyBytes: Bytes;
  readonly publicKey: CborValue;
}

export interface AuthenticatorData {
  readonly rpIdHash: Bytes;
  readonly flags: AuthenticatorFlags;
  readonly signCount: number;
  /** Present exactly when the AT flag is set. */
  readonly attested: AttestedCredentialData | null;
}

/** Parses authenticator data, or returns null if it is malformed or over MAX_AUTHENTICATOR_DATA_BYTES. */
export function parseAuthenticatorData(bytes: Uint8Array): AuthenticatorData | null {
  if (!isUint8Array(bytes) || bytes.length < 37 || bytes.length > MAX_AUTHENTICATOR_DATA_BYTES) return null;
  const flags = bytes[32]!;
  // A credential cannot be backed up unless it is backup-eligible (section 6.1.3).
  if ((flags & BS) !== 0 && (flags & BE) === 0) return null;
  const signCount = ((bytes[33]! << 24) >>> 0) + (bytes[34]! << 16) + (bytes[35]! << 8) + bytes[36]!;
  let pos = 37;

  let attested: AttestedCredentialData | null = null;
  if ((flags & AT) !== 0) {
    if (bytes.length - pos < 18) return null;
    const aaguid = new Uint8Array(bytes.subarray(pos, pos + 16));
    const idLength = (bytes[pos + 16]! << 8) | bytes[pos + 17]!;
    pos += 18;
    if (idLength < 1 || idLength > MAX_CREDENTIAL_ID_BYTES || idLength > bytes.length - pos) return null;
    const credentialId = new Uint8Array(bytes.subarray(pos, pos + idLength));
    pos += idLength;
    const key = decodeCborItem(bytes, pos);
    if (key === null) return null;
    attested = { aaguid, credentialId, publicKeyBytes: new Uint8Array(bytes.subarray(pos, key.end)), publicKey: key.value };
    pos = key.end;
  }

  if ((flags & ED) !== 0) {
    const extensions = decodeCborItem(bytes, pos);
    if (extensions === null || !isCborMap(extensions.value)) return null;
    pos = extensions.end;
  }
  if (pos !== bytes.length) return null;

  return {
    rpIdHash: new Uint8Array(bytes.subarray(0, 32)),
    flags: {
      userPresent: (flags & UP) !== 0,
      userVerified: (flags & UV) !== 0,
      backupEligible: (flags & BE) !== 0,
      backedUp: (flags & BS) !== 0,
    },
    signCount,
    attested,
  };
}
