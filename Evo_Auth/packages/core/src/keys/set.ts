// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 ARC-0007 IMP-0030
// The public key set of ARC-0007 as values: each entry of EVO_AUTH_PUBLIC_KEYS is a P-256 public key with an optional
// removeAfter, and its kid is the RFC 7638 thumbprint, recomputed here on every read; a kid member is never read. The
// key module takes the set from the secrets object fromEnv returns (publicJwks()), never from the variable's text, and
// checks again whatever a caller hands it directly. Refusals name the variable, the entry's position or its kid
// (public), and what is wrong, never key material.

import { type Es256PublicJwk, jwkThumbprintSync } from "../crypto/ecdsa.js";
import { type AuthSecrets, type RenderSecrets, isAuthSecrets, isRenderSecrets } from "../secrets/index.js";

export const PUBLIC_KEYS_VARIABLE = "EVO_AUTH_PUBLIC_KEYS";
export const SIGNING_KEY_VARIABLE = "EVO_AUTH_SIGNING_KEY";

/**
 * One entry of the public set. removeAfter, on a retiring key only, is a whole number of seconds since
 * 1970-01-01T00:00:00Z (a JWT NumericDate, the unit of exp); only the command line uses it.
 */
export interface PublicKeyRecord extends Readonly<Es256PublicJwk> {
  readonly removeAfter?: number;
}

/** The public set: the active key plus any retiring ones. */
export type PublicKeySet = readonly PublicKeyRecord[];

/**
 * Whether a key of the public set is still a key at `now`, in whole seconds since 1970: kept while removeAfter is
 * absent or not earlier than now, dropped once it is. activate and the access-token verifier both apply this rule.
 */
export function isKeyLive(record: PublicKeyRecord, now: number): boolean {
  return record.removeAfter === undefined || record.removeAfter >= now;
}

/** A refusal from the key module: what it concerns (a variable or an argument) and what is wrong. */
export class KeysError extends Error {
  override readonly name = "KeysError";
  readonly subject: string;
  readonly problem: string;

  constructor(subject: string, problem: string) {
    super(`${subject}: ${problem}`);
    this.subject = subject;
    this.problem = problem;
  }
}

/** The members an entry of the public set may carry. kid is allowed and ignored: it is never trusted. */
const SET_MEMBERS: ReadonlySet<string> = new Set(["kty", "crv", "x", "y", "kid", "removeAfter"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads one public key: only the allowed members, no private member d, and kty EC, crv P-256 with 32-byte x and y.
 * Returns the key members and the recomputed kid. `what` names the entry in a refusal.
 */
export function readPublicKey(
  value: unknown,
  subject: string,
  what: string,
  allowed: ReadonlySet<string>,
): { readonly jwk: Readonly<Es256PublicJwk>; readonly kid: string } {
  if (!isPlainObject(value)) throw new KeysError(subject, `${what} is not a JSON object`);
  if (Object.hasOwn(value, "d")) {
    throw new KeysError(subject, `${what} holds the private member d; a public key carries no private member`);
  }
  for (const member of Object.keys(value)) {
    if (!allowed.has(member)) {
      throw new KeysError(subject, `${what} has the member ${JSON.stringify(member)}, which this key may not carry`);
    }
  }
  const jwk = { kty: value.kty, crv: value.crv, x: value.x, y: value.y };
  let kid: string;
  try {
    kid = jwkThumbprintSync(jwk);
  } catch {
    throw new KeysError(subject, `${what} is not an ES256 public JWK (kty EC, crv P-256, x and y of 32 bytes)`);
  }
  return { jwk: Object.freeze(jwk as Es256PublicJwk), kid };
}

/** A set entry with its recomputed kid. */
export interface ReadEntry {
  readonly record: PublicKeyRecord;
  readonly kid: string;
}

function isNumericDate(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Reads and checks a whole public set, recomputing every kid. */
export function readSetEntries(entries: unknown): readonly ReadEntry[] {
  const subject = PUBLIC_KEYS_VARIABLE;
  if (!Array.isArray(entries)) throw new KeysError(subject, "is not a list of public keys");
  if (entries.length === 0) throw new KeysError(subject, "lists no key");
  const read: ReadEntry[] = [];
  for (const [index, value] of entries.entries()) {
    const what = `entry ${index}`;
    const { jwk, kid } = readPublicKey(value, subject, what, SET_MEMBERS);
    const removeAfter = (value as Record<string, unknown>).removeAfter;
    let record: PublicKeyRecord = jwk;
    if (Object.hasOwn(value as object, "removeAfter")) {
      if (!isNumericDate(removeAfter)) {
        throw new KeysError(subject, `${what} has a removeAfter that is not a whole number of seconds since 1970`);
      }
      record = Object.freeze({ ...jwk, removeAfter });
    }
    const earlier = read.findIndex((e) => e.kid === kid);
    if (earlier !== -1) throw new KeysError(subject, `entries ${earlier} and ${index} are the same key (kid ${kid})`);
    read.push(Object.freeze({ record, kid }));
  }
  return read;
}

/** Checks a public set handed in as a value and returns it as frozen records with only the allowed members. */
export function readPublicSet(entries: unknown): PublicKeySet {
  return Object.freeze(readSetEntries(entries).map((e) => e.record));
}

/** The public set of a render-role or auth-role object from fromEnv, read synchronously and checked. */
export function publicSetOf(secrets: RenderSecrets | AuthSecrets): PublicKeySet {
  if (!isRenderSecrets(secrets) && !isAuthSecrets(secrets)) {
    throw new TypeError("publicSetOf: expected the render-role or auth-role object from fromEnv");
  }
  return readPublicSet(secrets.publicJwks());
}

/** The text of EVO_AUTH_PUBLIC_KEYS for a public set: a JSON list of kty, crv, x, y and removeAfter where set. */
export function serializePublicSet(set: PublicKeySet): string {
  return JSON.stringify(readPublicSet(set));
}
