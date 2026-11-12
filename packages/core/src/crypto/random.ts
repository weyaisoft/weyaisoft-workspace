// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0008 REQ-0011 REQ-0013 REQ-0052 REQ-0056 REQ-0075 ARC-0003 IMP-0006
// Random values of ARC-0003: crypto.getRandomValues, written as base64url without padding.
// In Convex these run only in actions and HTTP actions, never in a query or mutation (ARC-0003 placement).

import { type Bytes, base64urlEncode } from "./encoding.js";
import { sha256 } from "./digest.js";

/** n bytes from crypto.getRandomValues; n is an integer from 1 to 65536 (the Web Crypto limit). */
export function randomBytes(n: number): Bytes {
  if (!Number.isInteger(n) || n < 1 || n > 65536) {
    throw new RangeError("randomBytes: the length must be an integer from 1 to 65536");
  }
  return crypto.getRandomValues(new Uint8Array(n));
}

/** A session id: 16 random bytes as exactly 22 base64url characters (REQ-0008). */
export function newSessionId(): string {
  return base64urlEncode(randomBytes(16));
}

/** A refresh token nonce: 32 random bytes as exactly 43 base64url characters (REQ-0008). */
export function newNonce(): string {
  return base64urlEncode(randomBytes(32));
}

/** An OAuth state: 32 random bytes (256 bits) as 43 base64url characters (REQ-0013). */
export function newState(): string {
  return base64urlEncode(randomBytes(32));
}

/** A PKCE code_verifier: 32 random bytes as 43 base64url characters (REQ-0013, RFC 7636). */
export function newCodeVerifier(): string {
  return base64urlEncode(randomBytes(32));
}

/** A token id (jti): 16 random bytes as 22 base64url characters. */
export function newJti(): string {
  return base64urlEncode(randomBytes(16));
}

// RFC 7636 section 4.1: 43 to 128 unreserved characters.
const CODE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

/** The PKCE S256 code_challenge: base64url(SHA-256(ASCII(code_verifier))), RFC 7636 section 4.2. */
export async function codeChallengeS256(codeVerifier: string): Promise<string> {
  if (typeof codeVerifier !== "string" || !CODE_VERIFIER.test(codeVerifier)) {
    throw new TypeError("codeChallengeS256: the code_verifier must be 43 to 128 unreserved characters");
  }
  return base64urlEncode(await sha256(codeVerifier));
}
