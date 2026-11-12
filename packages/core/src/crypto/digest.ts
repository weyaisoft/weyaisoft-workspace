// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0008 REQ-0011 REQ-0013 REQ-0052 REQ-0056 REQ-0075 ARC-0003 IMP-0006
// SHA-256, HMAC-SHA-256 and the constant-time comparison of ARC-0003, on Web Crypto only.

import { type Bytes, isUint8Array, toBytes } from "./encoding.js";

/** SHA-256 of the bytes, or of the UTF-8 bytes of a string. */
export async function sha256(data: Uint8Array | string): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", toBytes(data, "sha256")));
}

/** Imports raw bytes as a non-extractable HMAC-SHA-256 key that can only sign. */
export async function importHmacKey(raw: Uint8Array): Promise<CryptoKey> {
  if (!isUint8Array(raw) || raw.length === 0) throw new TypeError("importHmacKey: expected a non-empty Uint8Array");
  return crypto.subtle.importKey("raw", new Uint8Array(raw), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

/** HMAC-SHA-256 under the key, all 32 bytes. */
export async function hmacSha256(key: CryptoKey, data: Uint8Array | string): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, toBytes(data, "hmacSha256")));
}

/**
 * Constant-time equality of two secrets or hashes. Both inputs are hashed with SHA-256 first and the two
 * 32-byte digests are compared without an early exit, so the comparison takes the same time whatever the
 * inputs' lengths or contents (ARC-0003). Inputs of different lengths compare false.
 */
export async function timingSafeEqual(a: Uint8Array | string, b: Uint8Array | string): Promise<boolean> {
  const [da, db] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= da[i]! ^ db[i]!;
  return diff === 0;
}
