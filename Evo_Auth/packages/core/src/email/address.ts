// SPDX-License-Identifier: MIT
// An email address as Evo Auth keeps it (review 15 section 2, ARC-0099): normalizeEmail trims, applies Unicode NFC and
// lower-cases, and removes no dot and no plus part, so Ada@Example.com and ada@example.com are one address and
// a.da@example.com another. The normalised address is the subject of the email account (provider email) and the subject
// of the email_recipient bucket. isEmailAddress is the shape a route accepts: it is no proof the mailbox exists, which
// only the code or link proves.

/** The longest address, in UTF-16 code units (RFC 5321's path limit less the angle brackets). */
export const MAX_EMAIL_ADDRESS_LENGTH = 254;
/** An unpaired surrogate, which no well-formed text holds. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** The longest local part, before the @. */
const MAX_LOCAL_PART_LENGTH = 64;

/**
 * The address as an account and a challenge keep it: trimmed of white space at both ends, in Unicode NFC, lower-cased
 * with String.prototype.toLowerCase, which uses no locale. Nothing else changes.
 */
export function normalizeEmail(address: string): string {
  if (typeof address !== "string") throw new TypeError("normalizeEmail: address must be a string");
  return address.trim().normalize("NFC").toLowerCase();
}

/** True for a code unit that is white space or a control character, which no address holds. */
function isSpaceOrControl(unit: number): boolean {
  return unit <= 0x20 || (unit >= 0x7f && unit <= 0x9f) || unit === 0x2028 || unit === 0x2029 || unit === 0xfeff || unit === 0x00a0;
}

/**
 * True for an address a route takes: a string of at most 254 code units with exactly one @, a local part of 1 to 64 code
 * units and a domain of at least one, no white space, control character or unpaired surrogate, and no angle bracket.
 * The caller normalises first.
 */
export function isEmailAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_EMAIL_ADDRESS_LENGTH || LONE_SURROGATE.test(value)) return false;
  const at = value.indexOf("@");
  if (at <= 0 || at > MAX_LOCAL_PART_LENGTH || at === value.length - 1 || value.indexOf("@", at + 1) !== -1) return false;
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (isSpaceOrControl(unit) || unit === 0x3c || unit === 0x3e) return false;
  }
  return true;
}
