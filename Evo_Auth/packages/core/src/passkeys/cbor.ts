// SPDX-License-Identifier: MIT
// A minimal CBOR decoder (RFC 8949) for WebAuthn's attestation object, authenticator data and COSE keys (ARC-0074).
// It reads unsigned and negative integers, byte strings, text strings, arrays and maps, and nothing else: tags,
// floats, simple values (false, true, null, undefined), indefinite lengths and the reserved additional-information
// values are refused. Map keys are integers or text strings, each at most once. Integers are kept to the safe range
// of a JavaScript number. The input is capped at MAX_CBOR_BYTES and containers nest at most MAX_CBOR_DEPTH deep.
// Every refusal is null, never a throw.

import { type Bytes, isUint8Array } from "../crypto/encoding.js";

/** The largest input the decoder reads, in bytes. */
export const MAX_CBOR_BYTES = 16384;

/** The most arrays and maps that may be nested inside one another. */
export const MAX_CBOR_DEPTH = 8;

export type CborMap = Map<number | string, CborValue>;
export type CborValue = number | string | Bytes | CborValue[] | CborMap;

/** One decoded item and the offset just after it. */
export interface CborItem {
  readonly value: CborValue;
  readonly end: number;
}

const fatalUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Thrown only inside this module and caught by decodeCborItem; it carries no value.
const REFUSED = Symbol("cbor refused");

function decodeFrom(bytes: Uint8Array, start: number): CborItem {
  let pos = start;

  function uint(size: number): number {
    if (size > bytes.length - pos) throw REFUSED;
    let value = 0;
    for (let i = 0; i < size; i++) value = value * 256 + bytes[pos++]!;
    return value;
  }

  // The initial byte's major type and its argument.
  function head(): [number, number] {
    if (pos >= bytes.length) throw REFUSED;
    const initial = bytes[pos++]!;
    const info = initial & 0x1f;
    let argument: number;
    if (info < 24) argument = info;
    else if (info === 24) argument = uint(1);
    else if (info === 25) argument = uint(2);
    else if (info === 26) argument = uint(4);
    else if (info === 27) {
      const high = uint(4);
      const low = uint(4);
      // Above 2^53 - 1 a number loses precision.
      if (high > 0x1fffff) throw REFUSED;
      argument = high * 0x1_0000_0000 + low;
    } else throw REFUSED; // 28 to 30 are reserved, 31 is an indefinite length.
    return [initial >> 5, argument];
  }

  function item(depth: number): CborValue {
    const [major, argument] = head();
    switch (major) {
      case 0:
        return argument;
      case 1:
        if (argument >= Number.MAX_SAFE_INTEGER) throw REFUSED;
        return -1 - argument;
      case 2: {
        if (argument > bytes.length - pos) throw REFUSED;
        const out = new Uint8Array(bytes.subarray(pos, pos + argument));
        pos += argument;
        return out;
      }
      case 3: {
        if (argument > bytes.length - pos) throw REFUSED;
        const text = fatalUtf8.decode(bytes.subarray(pos, pos + argument));
        pos += argument;
        return text;
      }
      case 4: {
        // Each element takes at least one byte, so a count above what is left cannot be honest.
        if (depth >= MAX_CBOR_DEPTH || argument > bytes.length - pos) throw REFUSED;
        const out: CborValue[] = [];
        for (let i = 0; i < argument; i++) out.push(item(depth + 1));
        return out;
      }
      case 5: {
        if (depth >= MAX_CBOR_DEPTH || argument > (bytes.length - pos) / 2) throw REFUSED;
        const out: CborMap = new Map();
        for (let i = 0; i < argument; i++) {
          const key = item(depth + 1);
          if ((typeof key !== "number" && typeof key !== "string") || out.has(key)) throw REFUSED;
          out.set(key, item(depth + 1));
        }
        return out;
      }
      default:
        throw REFUSED; // 6 tags, 7 floats and simple values.
    }
  }

  const value = item(0);
  return { value, end: pos };
}

/**
 * Decodes the one item that starts at `start` and returns it with the offset just after it, so a caller can read
 * what follows (the attested credential data's COSE key is followed by the extensions). Null for anything refused.
 */
export function decodeCborItem(bytes: Uint8Array, start = 0): CborItem | null {
  if (!isUint8Array(bytes) || bytes.length > MAX_CBOR_BYTES) return null;
  if (!Number.isInteger(start) || start < 0 || start >= bytes.length) return null;
  try {
    return decodeFrom(bytes, start);
  } catch {
    return null;
  }
}

/** Decodes an input that must be exactly one item, with no trailing bytes. Null for anything refused. */
export function decodeCbor(bytes: Uint8Array): CborValue | null {
  const decoded = decodeCborItem(bytes);
  return decoded !== null && decoded.end === bytes.length ? decoded.value : null;
}

/** True for a decoded map. */
export function isCborMap(value: CborValue | null | undefined): value is CborMap {
  return value instanceof Map;
}

/** True for a decoded byte string. */
export function isCborBytes(value: CborValue | null | undefined): value is Bytes {
  return isUint8Array(value);
}
