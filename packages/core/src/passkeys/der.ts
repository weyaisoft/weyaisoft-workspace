// SPDX-License-Identifier: MIT
// ECDSA P-256 signature conversion from DER (SEQUENCE of two INTEGERs, RFC 3279 section 2.2.3), the form a WebAuthn
// ES256 signature arrives in, to the raw 64-byte R || S form Web Crypto verifies (ARC-0074). Web Crypto given DER as
// raw answers false without an error, so every ES256 assertion goes through here first. Only strict DER of exactly two
// positive, minimally encoded integers from 1 to n - 1 is accepted; anything else is null.

import { type Bytes, isUint8Array } from "../crypto/encoding.js";

/** The longest DER ES256 signature: 2 + 2 * (2 + 33) bytes. */
export const MAX_DER_SIGNATURE_BYTES = 72;

// The order n of the P-256 group.
const ORDER = Uint8Array.from([
  0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xbc, 0xe6, 0xfa, 0xad, 0xa7, 0x17, 0x9e, 0x84, 0xf3, 0xb9, 0xca, 0xc2, 0xfc, 0x63, 0x25, 0x51,
]);

/** Compares two 32-byte big-endian numbers: true when a < b. */
function lessThan(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < 32; i++) {
    if (a[i]! !== b[i]!) return a[i]! < b[i]!;
  }
  return false;
}

/**
 * Reads one INTEGER at `pos` into 32 bytes of `out` at `at`. Returns the offset after it, or -1 if it is not a
 * positive, minimally encoded integer from 1 to n - 1.
 */
function readInteger(der: Uint8Array, pos: number, out: Uint8Array, at: number): number {
  if (der.length - pos < 2 || der[pos] !== 0x02) return -1;
  const length = der[pos + 1]!;
  const start = pos + 2;
  if (length < 1 || length > 33 || length > der.length - start) return -1;
  let value = der.subarray(start, start + length);
  // DER integers are signed: a set top bit is negative, and a leading zero is allowed only before such a bit.
  if ((value[0]! & 0x80) !== 0) return -1;
  if (value[0] === 0x00) {
    if (length === 1 || (value[1]! & 0x80) === 0) return -1;
    value = value.subarray(1);
  }
  if (value.length > 32) return -1;
  const padded = new Uint8Array(32);
  padded.set(value, 32 - value.length);
  if (padded.every((b) => b === 0) || !lessThan(padded, ORDER)) return -1;
  out.set(padded, at);
  return start + length;
}

/** The raw 64-byte R || S form of a DER ES256 signature, or null. */
export function derToRawEcdsa(der: Uint8Array): Bytes | null {
  if (!isUint8Array(der) || der.length < 8 || der.length > MAX_DER_SIGNATURE_BYTES) return null;
  // At most 72 bytes, so the sequence length always takes the short form.
  if (der[0] !== 0x30 || der[1] !== der.length - 2) return null;
  const raw = new Uint8Array(64);
  const afterR = readInteger(der, 2, raw, 0);
  if (afterR < 0) return null;
  const afterS = readInteger(der, afterR, raw, 32);
  if (afterS !== der.length) return null;
  return raw;
}
