// SPDX-License-Identifier: MIT
// The pending sign-in's cookie and answer (ARC-0116, ARC-0117; review 16 sections 13 to 15).
//
// The __Host-evo_signin cookie holds a challenge's id and a binding of 32 random bytes, sealed with seal() under the key
// from evo-auth/v1/signin-challenge and the cookie's own name as additional data, as {exp}.{sealed}, so it opens under
// no other cookie's name or key and no other cookie opens as it. Storage keeps only the binding's SHA-256 (bindingHash),
// so a stolen table cannot be turned into a cookie, and a stolen id alone cannot use a row.
//
// pendingAnswer builds the one shape the first factor's JSON answer carries as `secondFactor` and GET
// /signin/second-factor answers with: { step, methods, expiresAt, account }, built here alone so the two cannot drift
// apart (review 16 section 15 point 3). `account` is the email address masked as its first character, "•••", the @ and
// the domain, or, for a user with no address, the display name (section 14 point 4).
//
// otpauthLabel is the label set-up during sign-in and in the profile give the authenticator app (section 16 point 1):
// the email account's address, then the display name, then the provider account's login, then the word "account".
//
// This module writes no cookie header, reads no request, reads no clock and touches no storage.

import { sha256 } from "../crypto/digest.js";
import { base64urlDecode, base64urlEncode } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";
import { open, seal } from "../crypto/seal.js";
import type { PendingSignIn, SecondFactorMethod, SecondStep } from "../storage/operations.js";

/** How long the cookie lives, in seconds: the challenge's own ten minutes (ARC-0116). */
export const SIGN_IN_COOKIE_LIFETIME_SECONDS = 600;
/** The query marker a first factor that ends in a redirect adds to signInUrl (review 16 section 13 point 4). */
export const SECOND_STEP_MARKER = Object.freeze({ name: "evo_step", value: "second_factor" } as const);
/** The fixed last resort of the otpauth label (review 16 section 16 point 1). */
export const OTPAUTH_LABEL_FALLBACK = "account";

const CHALLENGE_ID = /^[A-Za-z0-9_-]{22}$/;
const BINDING = /^[A-Za-z0-9_-]{43}$/;
const CLEAR_EXP = /^(?:0|[1-9][0-9]{0,14})$/;
const MEMBERS = ["id", "binding", "exp"] as const;
const MASK = "•••";

/** What sealSignInCookie and openSignInCookie need: the derived key, the cookie's full name and the time. */
export interface SignInCookieContext {
  /** deriveSignInChallengeKey(masterSecret). */
  readonly key: CryptoKey;
  /** createCookies(config).names.signin. */
  readonly cookieName: string;
  /** The current time in milliseconds since the epoch. */
  readonly nowMs: number;
}

/** The cookie's contents: the challenge's id and the binding, 32 random bytes in base64url. */
export interface SignInCookieValue {
  readonly id: string;
  readonly binding: string;
}

/** A new binding: 32 random bytes as 43 base64url characters. */
export function newSignInBinding(): string {
  return base64urlEncode(randomBytes(32));
}

/** The binding's SHA-256 in base64url, over the 32 bytes it encodes: what storage keeps as bindingHash. */
export async function signInBindingHash(binding: string): Promise<string> {
  const bytes = typeof binding === "string" && BINDING.test(binding) ? base64urlDecode(binding) : null;
  if (bytes === null || bytes.length !== 32) throw new TypeError("signInBindingHash: the binding must be 32 bytes in base64url");
  return base64urlEncode(await sha256(bytes));
}

/** Seals the id and the binding as {exp}.{sealed}, exp being the challenge's expiry in whole seconds. */
export async function sealSignInCookie(ctx: SignInCookieContext, value: SignInCookieValue, expiresAtMs: number): Promise<string> {
  if (!CHALLENGE_ID.test(value.id) || !BINDING.test(value.binding)) throw new TypeError("sealSignInCookie: the value must hold a challenge id and a binding");
  if (typeof expiresAtMs !== "number" || !Number.isSafeInteger(expiresAtMs)) throw new TypeError("sealSignInCookie: expiresAtMs must be milliseconds");
  const exp = Math.floor(expiresAtMs / 1000);
  return `${exp}.${await seal(ctx.key, ctx.cookieName, JSON.stringify({ id: value.id, binding: value.binding, exp }))}`;
}

/**
 * Opens the cookie, or answers null for every refusal alike: no value, a malformed, truncated or tampered one, one sealed
 * under another name or key, a payload of another shape, or a sealed exp that differs from the clear one. The time is not
 * checked here: the stored challenge's expiry decides, so a cookie that opens and matches after its ten minutes reaches
 * storage and verify answers challenge_expired (review 16 section 15 point 2), while the GET answers the generic 404.
 */
export async function openSignInCookie(ctx: SignInCookieContext, value: unknown): Promise<SignInCookieValue | null> {
  if (typeof value !== "string") return null;
  const dot = value.indexOf(".");
  if (dot < 0) return null;
  const clear = value.slice(0, dot);
  if (!CLEAR_EXP.test(clear)) return null;
  const clearExp = Number(clear);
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
  const { id, binding, exp } = record;
  if (exp !== clearExp || typeof id !== "string" || !CHALLENGE_ID.test(id) || typeof binding !== "string" || !BINDING.test(binding)) return null;
  return { id, binding };
}

/** The address masked: its first character, "•••", the @ and the domain (review 16 section 14 point 4). */
export function maskedAddress(address: string): string {
  const at = address.lastIndexOf("@");
  const first = Array.from(address)[0] ?? "";
  return at <= 0 ? `${first}${MASK}` : `${first}${MASK}${address.slice(at)}`;
}

/** The step's answer: GET /signin/second-factor's whole body, and the first factor's `secondFactor` member. */
export interface PendingAnswer {
  readonly step: SecondStep;
  readonly methods: readonly SecondFactorMethod[];
  readonly expiresAt: number;
  readonly account: string;
}

/** Builds the answer from a pending challenge, the one function both the first factor and the read use. */
export function pendingAnswer(pending: PendingSignIn): PendingAnswer {
  const account =
    pending.email !== null ? maskedAddress(pending.email) : pending.displayName.length > 0 ? pending.displayName : (pending.login ?? OTPAUTH_LABEL_FALLBACK);
  return { step: pending.step, methods: [...pending.methods], expiresAt: pending.expiresAt, account };
}

/**
 * The otpauth label (review 16 section 16 point 1): the email account's address, then the display name, then the
 * provider account's login, then "account"; never empty and never the user id.
 */
export function otpauthLabel(email: string | null | undefined, displayName: string | null | undefined, login: string | null | undefined): string {
  for (const candidate of [email, displayName, login]) if (typeof candidate === "string" && candidate.length > 0) return candidate;
  return OTPAUTH_LABEL_FALLBACK;
}
