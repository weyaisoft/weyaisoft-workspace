// SPDX-License-Identifier: MIT
// Password hashing (review 15 section 2, ARC-0100, REQ-0166): PBKDF2-HMAC-SHA256 through WebCrypto deriveBits, with a
// 16-byte random salt and a 32-byte output, then an HMAC-SHA256 over that output keyed by the pepper
// (EVO_AUTH_PASSWORD_PEPPER). The stored value describes itself:
//
//   $evo-pbkdf2-sha256$i=<iterations>$p=1$<salt>$<hash>
//
// with the salt (16 bytes) and the peppered hash (32 bytes) in base64url without padding, and p=1 the one pepper scheme
// (the HMAC above). The count this module writes is PASSWORD_ITERATIONS, a constant of core read from no setting and no
// variable, so only a release raises it. verifyPassword reads the count from the string before it derives anything and
// refuses a value above MAX_PASSWORD_ITERATIONS, as it refuses a prefix it does not know, so an imported or tampered hash
// cannot make the runtime throw or burn CPU (Convex refuses a count somewhere between 2 and 3 million). It dispatches on
// the prefix, so a later import of other schemes (gap 10) adds prefixes there. It says whether a matching value was made
// with older parameters than the current ones, so the sign-in that verified it stores a new hash (rehash on sign-in).
//
// Hashing runs in the HTTP action or the server's handler, never in a storage operation: only the finished string
// crosses into storage. No function here logs, and no error quotes a password, a pepper or a hash.

import { base64urlDecode, base64urlEncode, utf8 } from "../crypto/encoding.js";
import { randomBytes } from "../crypto/random.js";

/** The iterations every new hash is made with: OWASP's figure for PBKDF2-HMAC-SHA256. */
export const PASSWORD_ITERATIONS = 600_000;
/** The most iterations a stored hash may name; above it the value is refused before anything is derived. */
export const MAX_PASSWORD_ITERATIONS = 2_000_000;
/** The prefix of the one scheme this module writes. */
export const PASSWORD_HASH_PREFIX = "$evo-pbkdf2-sha256$";

const SALT_BYTES = 16;
const HASH_BYTES = 32;
const ITERATIONS_FIELD = /^i=([1-9][0-9]{0,9})$/;
const PEPPER_FIELD = "p=1";
const SALT = /^[A-Za-z0-9_-]{22}$/;
const HASH = /^[A-Za-z0-9_-]{43}$/;

/**
 * The dummy hash a sign-in for an address with no password verifies against (ARC-0100), so the work done is the work of
 * a real account: a fixed value of the current parameters whose salt and hash were drawn at random once. No password
 * and pepper verify against it.
 */
export const DUMMY_PASSWORD_HASH = `${PASSWORD_HASH_PREFIX}i=${PASSWORD_ITERATIONS}$${PEPPER_FIELD}$q2mXcRZ0d3y5uFJb8xk1Ag$3xqPpVf1Jf8nYyAq7sCzT0bW5mH2rLk9dNcE4uGvXo8`;

/** The parts of a stored value this module made, as read back. */
interface ParsedHash {
  readonly iterations: number;
  readonly salt: Uint8Array;
  readonly hash: Uint8Array;
}

/** What verifyPassword answers: whether the password matches and, when it does, whether to store a new hash. */
export type PasswordCheck = { readonly ok: true; readonly rehash: boolean } | { readonly ok: false };

const NO_MATCH: PasswordCheck = Object.freeze({ ok: false });

function requirePassword(password: unknown, caller: string): string {
  if (typeof password !== "string") throw new TypeError(`${caller}: password must be a string`);
  return password;
}

function requirePepper(pepper: unknown, caller: string): Uint8Array {
  if (!(pepper instanceof Uint8Array) || pepper.length === 0) throw new TypeError(`${caller}: pepper must be the decoded EVO_AUTH_PASSWORD_PEPPER`);
  return pepper;
}

/** PBKDF2-HMAC-SHA256 of the password, then HMAC-SHA256 over the output keyed by the pepper: 32 bytes. */
async function peppered(password: string, pepper: Uint8Array, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey("raw", utf8(password), "PBKDF2", false, ["deriveBits"]);
  const derived = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations }, material, HASH_BYTES * 8);
  const key = await crypto.subtle.importKey("raw", new Uint8Array(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, derived));
}

/** The stored string of a salt, a count and a peppered hash. */
function format(iterations: number, salt: Uint8Array, hash: Uint8Array): string {
  return `${PASSWORD_HASH_PREFIX}i=${iterations}$${PEPPER_FIELD}$${base64urlEncode(salt)}$${base64urlEncode(hash)}`;
}

/**
 * Hashes with a given count. Internal: hashPassword is the one caller outside tests, and it always passes
 * PASSWORD_ITERATIONS; a test makes an older value with a smaller count to show that a sign-in rehashes it.
 */
export async function hashPasswordWithIterations(password: string, pepper: Uint8Array, iterations: number): Promise<string> {
  const text = requirePassword(password, "hashPassword");
  const key = requirePepper(pepper, "hashPassword");
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > MAX_PASSWORD_ITERATIONS) {
    throw new TypeError(`hashPassword: iterations must be a whole number from 1 to ${MAX_PASSWORD_ITERATIONS}`);
  }
  const salt = randomBytes(SALT_BYTES);
  return format(iterations, salt, await peppered(text, key, salt, iterations));
}

/** Hashes a new password with the current parameters: a fresh salt, PASSWORD_ITERATIONS and the pepper. */
export function hashPassword(password: string, pepper: Uint8Array): Promise<string> {
  return hashPasswordWithIterations(password, pepper, PASSWORD_ITERATIONS);
}

/**
 * Reads a stored value of this module's scheme, or null for anything else: another prefix, a malformed field, a count
 * of 0 or above MAX_PASSWORD_ITERATIONS. Nothing is derived here, so a refused value costs nothing.
 */
function parse(stored: string): ParsedHash | null {
  if (!stored.startsWith(PASSWORD_HASH_PREFIX)) return null;
  const fields = stored.slice(PASSWORD_HASH_PREFIX.length).split("$");
  if (fields.length !== 4) return null;
  const [count, pepperField, saltText, hashText] = fields as [string, string, string, string];
  const match = ITERATIONS_FIELD.exec(count);
  if (match === null) return null;
  const iterations = Number(match[1]);
  if (iterations > MAX_PASSWORD_ITERATIONS) return null;
  if (pepperField !== PEPPER_FIELD || !SALT.test(saltText) || !HASH.test(hashText)) return null;
  const salt = base64urlDecode(saltText);
  const hash = base64urlDecode(hashText);
  if (salt === null || hash === null || salt.length !== SALT_BYTES || hash.length !== HASH_BYTES) return null;
  return { iterations, salt, hash };
}

/** True for a stored value verifyPassword would derive from: this scheme, well formed, within the count bound. */
export function isPasswordHash(value: unknown): value is string {
  return typeof value === "string" && parse(value) !== null;
}

/** Compares two byte strings of the same length without stopping at the first difference. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= (a[i] as number) ^ (b[i] as number);
  return difference === 0;
}

/**
 * Checks a password against a stored value. A value of another prefix, a malformed one and one whose count is above
 * MAX_PASSWORD_ITERATIONS fail before anything is derived. A match made with fewer iterations than PASSWORD_ITERATIONS
 * answers rehash true, so the caller stores hashPassword's new value in the same operation as the sign-in.
 */
export async function verifyPassword(password: string, stored: string, pepper: Uint8Array): Promise<PasswordCheck> {
  const text = requirePassword(password, "verifyPassword");
  const key = requirePepper(pepper, "verifyPassword");
  if (typeof stored !== "string") throw new TypeError("verifyPassword: stored must be a string");
  const parsed = parse(stored);
  if (parsed === null) return NO_MATCH;
  const candidate = await peppered(text, key, parsed.salt, parsed.iterations);
  if (!sameBytes(candidate, parsed.hash)) return NO_MATCH;
  return { ok: true, rehash: parsed.iterations < PASSWORD_ITERATIONS };
}
