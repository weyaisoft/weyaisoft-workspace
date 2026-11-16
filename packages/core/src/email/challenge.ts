// SPDX-License-Identifier: MIT
// The pieces of one email challenge that never reach storage (review 15 section 1, ARC-0095): the 6-digit code, the
// link token, the binding, their keyed hashes, the link and the sealed email cookie.
//
// - The code is six decimal digits drawn uniformly from the random source; the token is 32 random bytes in base64url, as
//   an invitation's is; the binding 16 random bytes in base64url.
// - Each is hashed with HMAC-SHA-256 under the key deriveEmailChallengeKey makes from EVO_AUTH_SECRET, so a stolen table
//   cannot be reversed to a code. The code's hash is bound to its challenge's row id, `code:{id}:{code}`, which the email job knows before
//   it reads the row and the email cookie names; the
//   token's is `link:{token}`, since a link finds its challenge by the hash alone.
// - The link is the app's signInUrl, made absolute against publicUrl's origin, with ?evo_email_link={token} added after
//   any query it has and before any fragment.
// - The cookie holds {exp}.{sealed}, exp in whole seconds, and the sealed JSON { id, binding, subject, exp }: the
//   challenge's row id and binding, and accountSubject("email", address), the sign_in_account bucket's subject, which a
//   flow cannot make because it never hashes. It is sealed with seal() under the email cookie's own name, so it opens as
//   no other cookie. openEmailCookie answers null for every refusal alike.
//
// This module writes no cookie header, reads no request, reads no clock and touches no storage.

import { hmacSha256 } from "../crypto/digest.js";
import { base64urlEncode } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";
import { open, seal } from "../crypto/seal.js";

/** The query parameter an email link carries its token in. */
export const EMAIL_LINK_PARAMETER = "evo_email_link";
/**
 * The query parameter a passkey sign-up's link carries its token in (review 17 section 12 point 8), so the sign-in page
 * can tell it from a sign-in link and open the sign-up's landing.
 */
export const PASSKEY_SIGN_UP_LINK_PARAMETER = "evo_passkey_sign_up";
/** How long a challenge and its cookie live, in seconds: the flows' EMAIL_CHALLENGE_LIFETIME_MS. */
export const EMAIL_COOKIE_LIFETIME_SECONDS = 600;

const CODE = /^[0-9]{6}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const BINDING = /^[A-Za-z0-9_-]{22}$/;
const SUBJECT = /^[A-Za-z0-9_-]{43}$/;
const CLEAR_EXP = /^(?:0|[1-9][0-9]{0,14})$/;
const COOKIE_MEMBERS = ["id", "binding", "subject", "exp"] as const;
/** The largest multiple of a million under 2^32: a draw at or above it is drawn again, so every code is equally likely. */
const CODE_DRAW_LIMIT = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;

/** A new 6-digit code, uniform over 000000 to 999999. */
export function newEmailCode(): string {
  for (;;) {
    const bytes = randomBytes(4);
    const draw = ((bytes[0] as number) * 0x1000000 + ((bytes[1] as number) << 16) + ((bytes[2] as number) << 8) + (bytes[3] as number)) >>> 0;
    if (draw < CODE_DRAW_LIMIT) return String(draw % 1_000_000).padStart(6, "0");
  }
}

/** A new link token: 32 random bytes in base64url. */
export function newEmailLinkToken(): string {
  return base64urlEncode(randomBytes(32));
}

/** A new binding: 16 random bytes in base64url. */
export function newEmailBinding(): string {
  return base64urlEncode(randomBytes(16));
}

/** True for text shaped like a code a person types: six decimal digits. */
export function isEmailCode(value: unknown): value is string {
  return typeof value === "string" && CODE.test(value);
}

/** True for text shaped like a link token this module makes. */
export function isEmailLinkToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

/** The keyed hash of a code for the challenge with this row id. */
export async function emailCodeHash(key: CryptoKey, challengeId: string, code: string): Promise<string> {
  return base64urlEncode(await hmacSha256(key, `code:${challengeId}:${code}`));
}

/** The keyed hash of a link token, the value emailChallenges.by_linkHash is read by. */
export async function emailLinkHash(key: CryptoKey, token: string): Promise<string> {
  return base64urlEncode(await hmacSha256(key, `link:${token}`));
}

/**
 * `target` (a path such as signInUrl, or an absolute URL) as an absolute URL against publicUrl's origin, with
 * `parameter`={value} added after any query it has and before any fragment; nothing else of the address is rewritten.
 */
export function absoluteLink(publicUrl: string, target: string, parameter?: string, value?: string): string {
  const absolute = target.startsWith("/") ? `${new URL(publicUrl).origin}${target}` : target;
  if (parameter === undefined || value === undefined) return absolute;
  const hash = absolute.indexOf("#");
  const base = hash === -1 ? absolute : absolute.slice(0, hash);
  const fragment = hash === -1 ? "" : absolute.slice(hash);
  return `${base}${base.includes("?") ? "&" : "?"}${parameter}=${value}${fragment}`;
}

/** What the email cookie holds. */
export interface EmailCookieValue {
  /** The challenge's row id. */
  readonly id: string;
  readonly binding: string;
  /** accountSubject("email", address). */
  readonly subject: string;
}

/** What sealing and opening need. */
export interface EmailCookieContext {
  /** deriveOAuthFlowKey(secrets.masterSecret()). */
  readonly key: CryptoKey;
  /** The email cookie's full name: createCookies(config).names.email. */
  readonly cookieName: string;
  /** The current time in milliseconds since the epoch. */
  readonly nowMs: number;
}

/** Seals the cookie's value, to expire with the challenge at `expiresAtMs`. */
export async function sealEmailCookie(ctx: EmailCookieContext, value: EmailCookieValue, expiresAtMs: number): Promise<string> {
  if (typeof value.id !== "string" || value.id.length === 0 || !BINDING.test(value.binding) || !SUBJECT.test(value.subject)) {
    throw new TypeError("sealEmailCookie: the value must hold a row id, a binding and a subject");
  }
  const exp = Math.floor(expiresAtMs / 1000);
  const payload = JSON.stringify({ id: value.id, binding: value.binding, subject: value.subject, exp });
  return `${exp}.${await seal(ctx.key, ctx.cookieName, payload)}`;
}

/**
 * Opens the email cookie, or answers null for every refusal alike: no value, an expired, malformed or tampered one, one
 * sealed under another name or key, a payload of another shape, or a sealed exp that differs from the clear one.
 */
export async function openEmailCookie(ctx: EmailCookieContext, value: unknown): Promise<EmailCookieValue | null> {
  if (typeof value !== "string") return null;
  const dot = value.indexOf(".");
  if (dot < 0) return null;
  const clear = value.slice(0, dot);
  if (!CLEAR_EXP.test(clear)) return null;
  const clearExp = Number(clear);
  if (Math.floor(ctx.nowMs / 1000) >= clearExp) return null;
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
  if (Object.keys(record).length !== COOKIE_MEMBERS.length || !COOKIE_MEMBERS.every((member) => Object.hasOwn(record, member))) return null;
  const { id, binding, subject, exp } = record;
  if (exp !== clearExp || typeof id !== "string" || id.length === 0 || typeof binding !== "string" || !BINDING.test(binding)) return null;
  if (typeof subject !== "string" || !SUBJECT.test(subject)) return null;
  return { id, binding, subject };
}
