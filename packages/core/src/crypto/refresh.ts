// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0026 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0004 REQ-0008 REQ-0011 REQ-0013 REQ-0052 REQ-0056 REQ-0075 ARC-0003 IMP-0006
// The refresh token of REQ-0008: {sid}.{gen}.{nonce}.{mac}. The MAC is computed and verified only in the
// route handler, with the key from deriveRefreshMacKey; only generations, nonce hashes and session ids
// cross into storage, never the nonce, the MAC or a key (ARC-0003).

import { base64urlDecode, base64urlEncode } from "./encoding.js";
import { hmacSha256, sha256, timingSafeEqual } from "./digest.js";

// Field rules of REQ-0008. No field can contain a dot, so the MAC input fixes sid, gen and nonce.
const SID = /^[A-Za-z0-9_-]{22}$/;
const GEN = /^(?:0|[1-9][0-9]{0,8})$/;
const B64_43 = /^[A-Za-z0-9_-]{43}$/;
const MAX_GENERATION = 999_999_999;

declare const verified: unique symbol;

/**
 * A refresh token whose MAC verified for the session id named in uat: its generation and the hash of its
 * nonce. Only verifyRefresh makes one, so a storage operation typed to take it cannot be handed an
 * unverified value. It carries no sid; the sid check happens inside verifyRefresh.
 */
export type VerifiedCandidate = {
  readonly generation: number;
  readonly nonceHash: string;
  readonly [verified]: true;
};

function requireFields(sid: string, gen: number, nonce: string, what: string): void {
  if (typeof sid !== "string" || !SID.test(sid)) throw new TypeError(`${what}: the session id must be 22 base64url characters`);
  if (!Number.isInteger(gen) || gen < 0 || gen > MAX_GENERATION) {
    throw new TypeError(`${what}: the generation must be an integer from 0 to ${MAX_GENERATION}`);
  }
  if (typeof nonce !== "string" || !B64_43.test(nonce)) throw new TypeError(`${what}: the nonce must be 43 base64url characters`);
}

/**
 * base64url(SHA-256) of the exact 43 ASCII characters of the nonce, the only part of a refresh token that
 * storage keeps. The hash is over the text, so another base64url spelling of the same bytes hashes
 * differently.
 */
export async function nonceHash(nonce: string): Promise<string> {
  if (typeof nonce !== "string" || !B64_43.test(nonce)) throw new TypeError("nonceHash: the nonce must be 43 base64url characters");
  return base64urlEncode(await sha256(nonce));
}

/** The MAC field: base64url(HMAC-SHA-256) over the ASCII text {sid}.{gen}.{nonce}, the full 32 bytes. */
export async function refreshMac(key: CryptoKey, sid: string, gen: number, nonce: string): Promise<string> {
  requireFields(sid, gen, nonce, "refreshMac");
  return base64urlEncode(await hmacSha256(key, `${sid}.${gen}.${nonce}`));
}

/**
 * The refresh token {sid}.{gen}.{nonce}.{mac}. Compute it only after the storage operation that issues
 * the generation has committed, from the session id and generation that operation returns.
 */
export async function refreshToken(key: CryptoKey, sid: string, gen: number, nonce: string): Promise<string> {
  return `${sid}.${gen}.${nonce}.${await refreshMac(key, sid, gen, nonce)}`;
}

/**
 * Verifies a refresh cookie value for the session id named in uat. Returns null (junk) unless the value is
 * exactly four fields that meet REQ-0008's rules, its sid equals sessionId byte for byte, and its MAC,
 * recomputed and compared with timingSafeEqual, matches. A parse failure, a wrong length, another session's
 * token and a wrong MAC are the same outcome. Otherwise returns the VerifiedCandidate {generation, nonceHash}.
 */
export async function verifyRefresh(key: CryptoKey, value: string, sessionId: string): Promise<VerifiedCandidate | null> {
  if (typeof value !== "string" || typeof sessionId !== "string") return null;
  const fields = value.split(".");
  if (fields.length !== 4) return null;
  const [sid, gen, nonce, mac] = fields as [string, string, string, string];
  if (!SID.test(sid) || !GEN.test(gen) || !B64_43.test(nonce) || !B64_43.test(mac)) return null;
  // The reader's prefix filter alone is not a security boundary (review 8 detail 1).
  if (sid !== sessionId) return null;
  // Strict decoding gives each 32-byte MAC one spelling, so a changed last character cannot still match.
  const given = base64urlDecode(mac);
  if (given === null || given.length !== 32) return null;
  const expected = await hmacSha256(key, `${sid}.${gen}.${nonce}`);
  if (!(await timingSafeEqual(expected, given))) return null;
  const candidate = { generation: Number(gen), nonceHash: await nonceHash(nonce) };
  return Object.freeze(candidate) as VerifiedCandidate;
}
