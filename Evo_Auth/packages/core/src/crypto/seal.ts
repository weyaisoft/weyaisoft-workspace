// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0008 REQ-0011 REQ-0013 REQ-0052 REQ-0056 REQ-0075 ARC-0003 IMP-0006
// Sealed cookie values (ARC-0003, REQ-0075): AES-256-GCM with 12 random bytes of IV for each seal and the
// cookie name as additional authenticated data. The sealed value is base64url(IV || ciphertext || tag);
// the clear {exp}. prefix of the sign-in cookie belongs to its caller, not to this module.

import { base64urlDecode, base64urlEncode, utf8 } from "./encoding.js";
import { randomBytes } from "./random.js";

const IV_BYTES = 12;
const TAG_BYTES = 16;

// A lone surrogate would be silently replaced by U+FFFD when encoded, so it is refused instead.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function requireAesGcmKey(key: CryptoKey, usage: KeyUsage, what: string): void {
  const algorithm = (key as { algorithm?: { name?: unknown; length?: unknown } } | null)?.algorithm;
  if (algorithm?.name !== "AES-GCM" || algorithm.length !== 256 || !key.usages.includes(usage)) {
    throw new TypeError(`${what}: expected an AES-256-GCM key that can ${usage}`);
  }
}

/** Seals a UTF-8 text payload under the key, bound to the cookie name. */
export async function seal(key: CryptoKey, name: string, payload: string): Promise<string> {
  requireAesGcmKey(key, "encrypt", "seal");
  if (typeof name !== "string" || name.length === 0) throw new TypeError("seal: the cookie name must be a non-empty string");
  if (typeof payload !== "string" || LONE_SURROGATE.test(payload)) {
    throw new TypeError("seal: the payload must be well-formed text");
  }
  const iv = randomBytes(IV_BYTES);
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8(name), tagLength: 128 }, key, utf8(payload)),
  );
  const out = new Uint8Array(IV_BYTES + sealed.length);
  out.set(iv);
  out.set(sealed, IV_BYTES);
  return base64urlEncode(out);
}

/**
 * Opens a value made by seal under the same key and cookie name. Returns the payload, or null for every
 * failure alike: a tampered, truncated or malformed value, a value sealed under another key, or a value
 * moved to another cookie name.
 */
export async function open(key: CryptoKey, name: string, value: string): Promise<string | null> {
  requireAesGcmKey(key, "decrypt", "open");
  if (typeof name !== "string" || name.length === 0) return null;
  const bytes = base64urlDecode(value);
  if (bytes === null || bytes.length < IV_BYTES + TAG_BYTES) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(0, IV_BYTES), additionalData: utf8(name), tagLength: 128 },
      key,
      bytes.slice(IV_BYTES),
    );
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(plain);
  } catch {
    return null;
  }
}
