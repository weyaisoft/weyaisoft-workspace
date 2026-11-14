// SPDX-License-Identifier: MIT
// COSE public keys (RFC 9052, RFC 9053, RFC 8230) imported into Web Crypto through a JWK (ARC-0074). Two keys are
// accepted: EC2 P-256 for ES256 (kty 2, crv 1, alg -7) and RSA of 2048 to 4096 bits for RS256 (kty 3, alg -257).
// Every other key type, curve or algorithm is refused, and so is a key carrying a private member. Other labels are
// ignored. The result's key can only verify.

import { type CborValue, decodeCbor, isCborBytes, isCborMap } from "./cbor.js";
import { base64urlDecode, base64urlEncode } from "../crypto/encoding.js";

export const COSE_ES256 = -7;
export const COSE_RS256 = -257;

export type CoseAlgorithm = typeof COSE_ES256 | typeof COSE_RS256;

/** The largest COSE key accepted, in bytes; an RSA-4096 key takes about 530. */
export const MAX_COSE_KEY_BYTES = 1024;

export interface ImportedCoseKey {
  readonly key: CryptoKey;
  readonly algorithm: CoseAlgorithm;
}

// COSE labels (RFC 9052 section 7.1, RFC 9053 section 7.1.1, RFC 8230 section 4).
const KTY = 1;
const ALG = 3;
const EC2 = 2;
const RSA = 3;
const EC2_CRV = -1;
const EC2_X = -2;
const EC2_Y = -3;
const EC2_D = -4;
const P256 = 1;
const RSA_N = -1;
const RSA_E = -2;
// d, p, q, dP, dQ, qInv, other, r_i, d_i, t_i: present only in a private key.
const RSA_PRIVATE = [-3, -4, -5, -6, -7, -8, -9, -10, -11, -12];

async function importJwk(jwk: JsonWebKey, algorithm: EcKeyImportParams | RsaHashedImportParams): Promise<CryptoKey | null> {
  try {
    return await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
  } catch {
    // A point off the curve or a malformed modulus.
    return null;
  }
}

/** Imports a decoded COSE key as a verification key with its algorithm, or null if it is not one of the two. */
export async function importCoseKey(cose: CborValue | null): Promise<ImportedCoseKey | null> {
  if (!isCborMap(cose)) return null;
  const kty = cose.get(KTY);
  const alg = cose.get(ALG);

  if (kty === EC2 && alg === COSE_ES256) {
    const x = cose.get(EC2_X);
    const y = cose.get(EC2_Y);
    if (cose.get(EC2_CRV) !== P256 || cose.has(EC2_D)) return null;
    if (!isCborBytes(x) || x.length !== 32 || !isCborBytes(y) || y.length !== 32) return null;
    const jwk: JsonWebKey = { kty: "EC", crv: "P-256", x: base64urlEncode(x), y: base64urlEncode(y) };
    const key = await importJwk(jwk, { name: "ECDSA", namedCurve: "P-256" });
    return key === null ? null : { key, algorithm: COSE_ES256 };
  }

  if (kty === RSA && alg === COSE_RS256) {
    const n = cose.get(RSA_N);
    const e = cose.get(RSA_E);
    if (RSA_PRIVATE.some((label) => cose.has(label))) return null;
    // 2048 to 4096 bits: 256 to 512 bytes with the top bit of the first set.
    if (!isCborBytes(n) || n.length < 256 || n.length > 512 || (n[0]! & 0x80) === 0) return null;
    if (!isCborBytes(e) || e.length < 1 || e.length > 4 || e[0] === 0) return null;
    const jwk: JsonWebKey = { kty: "RSA", alg: "RS256", n: base64urlEncode(n), e: base64urlEncode(e) };
    const key = await importJwk(jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" });
    return key === null ? null : { key, algorithm: COSE_RS256 };
  }

  return null;
}

/**
 * Imports a stored key: the COSE key in base64url as a registration returned it, which must carry the stored
 * algorithm. Null for anything else.
 */
export async function importStoredCoseKey(publicKey: unknown, algorithm: unknown): Promise<ImportedCoseKey | null> {
  if (typeof publicKey !== "string" || publicKey.length > Math.ceil((MAX_COSE_KEY_BYTES * 4) / 3)) return null;
  if (algorithm !== COSE_ES256 && algorithm !== COSE_RS256) return null;
  const bytes = base64urlDecode(publicKey);
  if (bytes === null || bytes.length === 0 || bytes.length > MAX_COSE_KEY_BYTES) return null;
  const imported = await importCoseKey(decodeCbor(bytes));
  return imported !== null && imported.algorithm === algorithm ? imported : null;
}
