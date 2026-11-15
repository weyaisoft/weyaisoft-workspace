// SPDX-License-Identifier: MIT
// The password rules (review 15 section 2, ARC-0101, REQ-0167): at least password.minLength characters (15 by default,
// 8 at the least), at most 128, each Unicode code point counting as one; no composition rule and no expiry. With
// password.breachCheck on, a password found in Have I Been Pwned's Pwned Passwords list is refused: only the first 5 hex
// characters of the password's SHA-1 leave the server, to the range API, with padding asked for (Add-Padding: true), and
// the rest of the hash is looked for in the answer, where padding rows have a count of 0. When the service cannot be
// reached, answers with anything but 200, or takes longer than the timeout, the check is skipped and
// password.breach_check_unavailable is logged; the service needs no account. A refusal says why, as NIST asks, through
// its reason, which the routes return. Nothing here logs the password or any part of its hash.

import type { Logger } from "../log/index.js";
import { REQUEST_TIMEOUT_MS, USER_AGENT } from "../providers/request.js";

/** The most characters (code points) a password may have. */
export const MAX_PASSWORD_LENGTH = 128;
/** The Pwned Passwords range API: the 5 hex characters of the prefix are added to this address. */
export const PWNED_RANGE_URL = "https://api.pwnedpasswords.com/range/";
/** The event logged when the breach check could not be made and the password was let through. */
export const BREACH_CHECK_UNAVAILABLE = "password.breach_check_unavailable";
/** The most bytes of the range API's answer that are read; a real answer is well under it. */
const MAX_RANGE_BYTES = 1_048_576;

/** Why a password was refused: too few characters, too many, or found in a breach. */
export type PasswordRefusal = "password_too_short" | "password_too_long" | "password_breached";

export type PasswordRulesCheck = { readonly ok: true } | { readonly ok: false; readonly reason: PasswordRefusal };

/** The two settings of the password block. */
export interface PasswordRules {
  readonly minLength: number;
  readonly breachCheck: boolean;
}

/** What the breach check needs besides the password: the logger, and, for tests, the range address and the fetch. */
export interface BreachCheckOptions {
  readonly logger: Logger;
  /** The range API's address, ending in a slash; PWNED_RANGE_URL unless a test points it at a fake. */
  readonly rangeUrl?: string;
  readonly fetch?: typeof fetch;
}

const ACCEPTED: PasswordRulesCheck = Object.freeze({ ok: true });

/** The number of code points in the text, counted up to `stop`, past which the exact count does not matter. */
function codePoints(text: string, stop: number): number {
  let count = 0;
  for (const _ of text) {
    count += 1;
    if (count > stop) break;
  }
  return count;
}

/** The SHA-1 of the password's UTF-8 bytes, in upper-case hex, as the range API lists hashes. */
async function sha1Hex(password: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password)));
  let hex = "";
  for (const byte of digest) hex += byte.toString(16).padStart(2, "0");
  return hex.toUpperCase();
}

/** Reads at most MAX_RANGE_BYTES of the answer as text; null when it is longer. */
async function boundedText(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_RANGE_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return new TextDecoder().decode(all);
}

/**
 * Whether the range API lists the password: true when listed with a count above 0, false when not, null when the
 * service could not be asked (unreachable, a status other than 200, an answer too large, or the timeout).
 */
async function isBreached(password: string, options: BreachCheckOptions): Promise<boolean | null> {
  const hash = await sha1Hex(password);
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  const request = options.fetch ?? fetch;
  try {
    const response = await request(`${options.rangeUrl ?? PWNED_RANGE_URL}${prefix}`, {
      method: "GET",
      headers: { "Add-Padding": "true", "User-Agent": USER_AGENT },
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return null;
    }
    const text = await boundedText(response);
    if (text === null) return null;
    for (const line of text.split("\n")) {
      const colon = line.indexOf(":");
      if (colon !== 35) continue;
      if (line.slice(0, colon).toUpperCase() !== suffix) continue;
      const count = Number.parseInt(line.slice(colon + 1).trim(), 10);
      return Number.isFinite(count) && count > 0;
    }
    return false;
  } catch {
    return null;
  }
}

/**
 * Checks a new password against the rules: the length in code points first, then, with breachCheck on, the range API.
 * A refusal carries its reason; an unreachable service lets the password through and logs
 * password.breach_check_unavailable. With breachCheck off no request is made.
 */
export async function checkPassword(password: string, rules: PasswordRules, options: BreachCheckOptions): Promise<PasswordRulesCheck> {
  if (typeof password !== "string") throw new TypeError("checkPassword: password must be a string");
  const length = codePoints(password, MAX_PASSWORD_LENGTH);
  if (length < rules.minLength) return { ok: false, reason: "password_too_short" };
  if (length > MAX_PASSWORD_LENGTH) return { ok: false, reason: "password_too_long" };
  if (!rules.breachCheck) return ACCEPTED;
  const breached = await isBreached(password, options);
  if (breached === null) {
    options.logger(BREACH_CHECK_UNAVAILABLE);
    return ACCEPTED;
  }
  return breached ? { ok: false, reason: "password_breached" } : ACCEPTED;
}
