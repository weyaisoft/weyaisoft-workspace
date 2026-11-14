// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0008 REQ-0011 REQ-0013 REQ-0052 REQ-0056 REQ-0075 ARC-0003 IMP-0006 IMP-0030
// ES256 (REQ-0011, ARC-0003): ECDSA P-256 with SHA-256 and raw 64-byte R || S signatures, JWK import and
// export, and RFC 7638 thumbprints for kid values. A kid field in a JWK is never read: the kid is always
// recomputed from the key. Signing runs only in actions, HTTP actions, the app server and the command line.

import { type Bytes, base64urlDecode, base64urlEncode, isUint8Array, toBytes, utf8 } from "./encoding.js";
import { thumbprintSha256 } from "./thumbprint-sha256.js";

/** The public part of a P-256 key, with only the members RFC 7638 requires. */
export interface Es256PublicJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

/** A P-256 private key as a JWK. */
export interface Es256PrivateJwk extends Es256PublicJwk {
  d: string;
}

const CURVE = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGNING = { name: "ECDSA", hash: "SHA-256" } as const;
const SIGNATURE_BYTES = 64;

function isCoordinate(value: unknown): value is string {
  return base64urlDecode(value)?.length === 32;
}

/**
 * Reads a P-256 JWK strictly. kty must be EC and crv P-256; x and y (and d when private) are 32 bytes in
 * canonical base64url; alg, when present, must be ES256 and use, when present, sig. With private "no", a
 * JWK holding d is refused, so a private key cannot pass for a public one. Returns null for anything else.
 */
function readJwk(jwk: unknown, privatePart: "yes" | "no" | "either"): Es256PublicJwk | Es256PrivateJwk | null {
  if (typeof jwk !== "object" || jwk === null || Array.isArray(jwk)) return null;
  const j = jwk as Record<string, unknown>;
  if (j.kty !== "EC" || j.crv !== "P-256" || !isCoordinate(j.x) || !isCoordinate(j.y)) return null;
  if (j.alg !== undefined && j.alg !== "ES256") return null;
  if (j.use !== undefined && j.use !== "sig") return null;
  const hasD = j.d !== undefined;
  if (hasD && !isCoordinate(j.d)) return null;
  if ((privatePart === "yes" && !hasD) || (privatePart === "no" && hasD)) return null;
  const pub: Es256PublicJwk = { kty: "EC", crv: "P-256", x: j.x, y: j.y };
  return hasD ? { ...pub, d: j.d as string } : pub;
}

/** Imports an ES256 private JWK as a non-extractable signing key. Throws on anything else. */
export async function importSigningKey(jwk: unknown): Promise<CryptoKey> {
  const read = readJwk(jwk, "yes");
  if (read === null) throw new TypeError("importSigningKey: not an ES256 private JWK");
  return crypto.subtle.importKey("jwk", read, CURVE, false, ["sign"]);
}

/** Imports an ES256 public JWK as a verification key. Throws on anything else, including a private JWK. */
export async function importVerifyKey(jwk: unknown): Promise<CryptoKey> {
  const read = readJwk(jwk, "no");
  if (read === null) throw new TypeError("importVerifyKey: not an ES256 public JWK");
  return crypto.subtle.importKey("jwk", read, CURVE, true, ["verify"]);
}

function requireEs256Key(key: CryptoKey, type: KeyType, what: string): void {
  const algorithm = (key as { algorithm?: { name?: unknown; namedCurve?: unknown } } | null)?.algorithm;
  if (algorithm?.name !== "ECDSA" || algorithm.namedCurve !== "P-256" || key.type !== type) {
    throw new TypeError(`${what}: expected an ECDSA P-256 ${type} key`);
  }
}

/** Exports a P-256 public key as a JWK holding only kty, crv, x and y. */
export async function exportPublicJwk(key: CryptoKey): Promise<Es256PublicJwk> {
  requireEs256Key(key, "public", "exportPublicJwk");
  const read = readJwk(await crypto.subtle.exportKey("jwk", key), "no");
  if (read === null) throw new TypeError("exportPublicJwk: the key did not export as an ES256 public JWK");
  return read;
}

/** Exports an extractable P-256 private key (one just generated) as a JWK holding kty, crv, x, y and d. */
export async function exportPrivateJwk(key: CryptoKey): Promise<Es256PrivateJwk> {
  requireEs256Key(key, "private", "exportPrivateJwk");
  if (!key.extractable) throw new TypeError("exportPrivateJwk: the key is not extractable");
  const read = readJwk(await crypto.subtle.exportKey("jwk", key), "yes");
  if (read === null) throw new TypeError("exportPrivateJwk: the key did not export as an ES256 private JWK");
  return read as Es256PrivateJwk;
}

/**
 * RFC 7638: the JSON object of the required members in lexicographic order of their names, with no
 * whitespace, hashed with SHA-256 and written in base64url. The members are those of the key type. Computed
 * synchronously by core's thumbprint SHA-256, the one thumbprint implementation.
 */
export function thumbprintOfRequiredMembersSync(members: Readonly<Record<string, string>>): string {
  const names = Object.keys(members).sort();
  const json = `{${names.map((n) => `${JSON.stringify(n)}:${JSON.stringify(members[n])}`).join(",")}}`;
  return base64urlEncode(thumbprintSha256(utf8(json)));
}

/** thumbprintOfRequiredMembersSync, returned as a promise for callers that already await it. */
export async function thumbprintOfRequiredMembers(members: Readonly<Record<string, string>>): Promise<string> {
  return thumbprintOfRequiredMembersSync(members);
}

/**
 * The RFC 7638 SHA-256 thumbprint of a P-256 JWK (public or private), used as its kid, computed synchronously.
 * Only crv, kty, x and y are hashed; any kid member is ignored. Throws if the value is not a P-256 JWK.
 */
export function jwkThumbprintSync(jwk: unknown): string {
  const read = readJwk(jwk, "either");
  if (read === null) throw new TypeError("jwkThumbprint: not an ES256 JWK");
  return thumbprintOfRequiredMembersSync({ crv: read.crv, kty: read.kty, x: read.x, y: read.y });
}

/** jwkThumbprintSync, returned as a promise; a value that is not a P-256 JWK rejects with a TypeError. */
export async function jwkThumbprint(jwk: unknown): Promise<string> {
  return jwkThumbprintSync(jwk);
}

/** Signs with ES256 and returns the raw 64-byte R || S signature. */
export async function signEs256(privateKey: CryptoKey, data: Uint8Array | string): Promise<Bytes> {
  requireEs256Key(privateKey, "private", "signEs256");
  const signature = new Uint8Array(await crypto.subtle.sign(SIGNING, privateKey, toBytes(data, "signEs256")));
  if (signature.length !== SIGNATURE_BYTES) throw new Error("signEs256: the signature is not 64 bytes");
  return signature;
}

/**
 * Verifies a raw 64-byte R || S ES256 signature. Anything that is not exactly 64 bytes, a DER signature
 * included, is false.
 */
export async function verifyEs256(publicKey: CryptoKey, signature: Uint8Array, data: Uint8Array | string): Promise<boolean> {
  requireEs256Key(publicKey, "public", "verifyEs256");
  if (!isUint8Array(signature) || signature.length !== SIGNATURE_BYTES) return false;
  return crypto.subtle.verify(SIGNING, publicKey, new Uint8Array(signature), toBytes(data, "verifyEs256"));
}
