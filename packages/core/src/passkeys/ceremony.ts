// SPDX-License-Identifier: MIT
// The passkey ceremony's sealed challenge (ARC-0075) and the credential hash every verify route computes.
//
// An options route makes 32 random bytes, sends them in the options and seals them, with the ceremony's purpose and,
// for register and reverify, the signed-in session id, into the passkey cookie as {exp}.{IV and ciphertext in
// base64url}. It writes nothing to storage. The value is sealed with seal() under the passkey cookie's own name, so it
// never opens as the oauth cookie or a pending rerun, and they never open as it. openChallenge reads the clear exp
// before anything is decoded or decrypted, requires the sealed exp to equal it, and checks the purpose and the session
// id; every refusal is the same null. Clearing the cookie after a verify, whatever its outcome, is the route's job.
//
// credentialIdHash is the one place the SHA-256 of a credential id is made: registration hashes the id from the
// verified authenticator data, sign-in and reverify hash the id the browser sent, and both reach the same index.
//
// This module writes no cookie, reads no request, reads no clock and touches no storage.

import { sha256, timingSafeEqual } from "../crypto/digest.js";
import { type Bytes, base64urlDecode, base64urlEncode } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";
import { open, seal } from "../crypto/seal.js";

/** How long a ceremony's challenge lives, in seconds; the passkey cookie's Max-Age is the same. */
export const PASSKEY_CHALLENGE_LIFETIME_SECONDS = 120;

/** The bytes of a challenge. */
export const PASSKEY_CHALLENGE_BYTES = 32;

/**
 * The ceremonies a challenge is bound to. second_factor is a passkey as the second step at sign-in (ARC-0117): its
 * challenge is bound to the pending challenge's id where register and reverify bind the session's, so a response made
 * for any other ceremony or another person's pending sign-in never opens as it. sign_up is passkey sign-up's ceremony
 * (ARC-0128): its challenge is bound to the sign_up_passkey row's id, the row the email cookie names too.
 */
export const PASSKEY_PURPOSES = Object.freeze(["register", "signin", "reverify", "second_factor", "sign_up"] as const);

export type PasskeyPurpose = (typeof PASSKEY_PURPOSES)[number];

/** What sealChallenge and openChallenge need, and nothing else. */
export interface ChallengeContext {
  /** The sealing key from deriveOAuthFlowKey, derived once by the caller. */
  readonly key: CryptoKey;
  /** The passkey cookie's full name as the cookie module builds it: createCookies(config).names.passkey. */
  readonly cookieName: string;
  /** The current time in milliseconds since the epoch. */
  readonly nowMs: number;
}

/** A challenge made for one ceremony: the bytes to send in the options, and the cookie value that keeps them. */
export interface IssuedChallenge {
  readonly challenge: Bytes;
  readonly sealed: string;
}

const MEMBERS = ["challenge", "purpose", "sessionId", "exp"] as const;
// The clear exp: decimal digits only, no sign, no leading zero, at most 15 digits.
const CLEAR_EXP = /^(?:0|[1-9][0-9]{0,14})$/;

function isPurpose(value: unknown): value is PasskeyPurpose {
  return (PASSKEY_PURPOSES as readonly unknown[]).includes(value);
}

/**
 * True for the purposes that bind an id: the signed-in session's, for second_factor the pending challenge's, and for
 * sign_up the sign-up row's.
 */
function bindsSession(purpose: PasskeyPurpose): boolean {
  return purpose !== "signin";
}

// A wrong ctx or argument is a fault in the calling code, never request input, so it throws.
function requireContext(ctx: ChallengeContext, what: string): void {
  if (ctx === null || typeof ctx !== "object") throw new TypeError(`${what}: ctx must be an object`);
  const algorithm = (ctx.key as { algorithm?: { name?: unknown; length?: unknown } } | null | undefined)?.algorithm;
  if (algorithm?.name !== "AES-GCM" || algorithm.length !== 256) throw new TypeError(`${what}: ctx.key must be the AES-256-GCM key from deriveOAuthFlowKey`);
  if (typeof ctx.cookieName !== "string" || ctx.cookieName.length === 0) throw new TypeError(`${what}: ctx.cookieName must be the passkey cookie's name`);
  if (typeof ctx.nowMs !== "number" || !Number.isFinite(ctx.nowMs) || ctx.nowMs < 0 || ctx.nowMs > Number.MAX_SAFE_INTEGER) {
    throw new TypeError(`${what}: ctx.nowMs must be the current time in milliseconds since the epoch`);
  }
}

function requireBinding(purpose: unknown, sessionId: unknown, what: string): void {
  if (!isPurpose(purpose)) throw new TypeError(`${what}: purpose must be one of ${PASSKEY_PURPOSES.join(", ")}`);
  if (bindsSession(purpose) ? typeof sessionId !== "string" || sessionId.length === 0 : sessionId !== null) {
    throw new TypeError(`${what}: sessionId must be the session id for register and reverify, the challenge id for second_factor and null for signin`);
  }
}

function nowSeconds(ctx: ChallengeContext): number {
  return Math.floor(ctx.nowMs / 1000);
}

/**
 * Makes a new challenge of 32 random bytes for one ceremony and seals it with the purpose and the session id (null for
 * signin) as {exp}.{sealed}, exp being the time in ctx rounded down to a second plus 120.
 */
export async function sealChallenge(ctx: ChallengeContext, purpose: PasskeyPurpose, sessionId: string | null): Promise<IssuedChallenge> {
  requireContext(ctx, "sealChallenge");
  requireBinding(purpose, sessionId, "sealChallenge");
  const challenge = randomBytes(PASSKEY_CHALLENGE_BYTES);
  const exp = nowSeconds(ctx) + PASSKEY_CHALLENGE_LIFETIME_SECONDS;
  const payload = JSON.stringify({ challenge: base64urlEncode(challenge), purpose, sessionId, exp });
  return Object.freeze({ challenge, sealed: `${exp}.${await seal(ctx.key, ctx.cookieName, payload)}` });
}

/**
 * Opens the passkey cookie's value for a verify route and returns the challenge's bytes, or null for every other case
 * alike: no value, an expired, malformed, truncated or tampered one, one sealed under another name or key, a payload of
 * the wrong shape, a sealed exp that differs from the clear one, another purpose, or another session (for signin, any
 * session at all).
 */
export async function openChallenge(ctx: ChallengeContext, value: unknown, purpose: PasskeyPurpose, sessionId: string | null): Promise<Bytes | null> {
  requireContext(ctx, "openChallenge");
  requireBinding(purpose, sessionId, "openChallenge");
  if (typeof value !== "string") return null;
  const dot = value.indexOf(".");
  if (dot < 0) return null;
  const clear = value.slice(0, dot);
  if (!CLEAR_EXP.test(clear)) return null;
  const clearExp = Number(clear);
  if (nowSeconds(ctx) >= clearExp) return null;
  const text = await open(ctx.key, ctx.cookieName, value.slice(dot + 1));
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Object.getPrototypeOf(parsed) !== Object.prototype) return null;
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).length !== MEMBERS.length || !MEMBERS.every((member) => Object.hasOwn(record, member))) return null;
  if (record.exp !== clearExp || record.purpose !== purpose) return null;
  const challenge = base64urlDecode(record.challenge);
  if (challenge === null || challenge.length !== PASSKEY_CHALLENGE_BYTES) return null;
  const sealedSession = record.sessionId;
  if (sessionId === null) return sealedSession === null ? challenge : null;
  if (typeof sealedSession !== "string") return null;
  return (await timingSafeEqual(sealedSession, sessionId)) ? challenge : null;
}

/**
 * The credential hash the passkeys index holds (ARC-0076): the SHA-256 of the credential id's bytes, in base64url.
 * Registration, sign-in and reverify all make it here, so a passkey stored by one is found by the others.
 */
export async function credentialIdHash(credentialId: Uint8Array): Promise<string> {
  if (!(credentialId instanceof Uint8Array) || credentialId.length === 0) throw new TypeError("credentialIdHash: credentialId must be non-empty bytes");
  return base64urlEncode(await sha256(credentialId));
}
