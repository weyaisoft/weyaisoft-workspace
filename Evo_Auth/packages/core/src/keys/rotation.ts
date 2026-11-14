// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 ARC-0007 IMP-0030
// The two-step rotation plan of ARC-0007 as pure functions over values. They read no file, no environment and no
// clock: now and the lifetimes come in as arguments, and the command line does the reading and writing. rotate adds a
// new public key and leaves signing where it is; the staged private key is the caller's to keep. activate makes the
// staged key the signing key and gives the retired key a removeAfter. Refusals name the argument or the variable and
// what is wrong, and a kid where it helps (kids are public), never key material.

import { JWKS_CACHE_SECONDS } from "./jwks.js";
import { KeysError, PUBLIC_KEYS_VARIABLE, type PublicKeyRecord, type PublicKeySet, isKeyLive, readPublicKey, readSetEntries } from "./set.js";
import { type Es256PrivateJwk, jwkThumbprintSync } from "../crypto/ecdsa.js";
import { base64urlDecode } from "../crypto/encoding.js";
import type { AuthConfig } from "../config/validate.js";

const NEW_KEY = "the new public key";
const STAGED_KEY = "the staged key";
const NEW_KEY_MEMBERS: ReadonlySet<string> = new Set(["kty", "crv", "x", "y", "kid"]);
const STAGED_KEY_MEMBERS: ReadonlySet<string> = new Set(["kty", "crv", "x", "y", "d", "kid"]);

/** The lifetimes activate needs, from a validated AuthConfig. */
export type RotationTimes = Pick<AuthConfig, "accessToken" | "clockSkewSeconds">;

/** What activate returns: the value for EVO_AUTH_SIGNING_KEY and the new public set. */
export interface Activation {
  readonly signingKey: Readonly<Es256PrivateJwk>;
  readonly publicSet: PublicKeySet;
}

/**
 * Step one: the public set with newPublicKey added at the end, with no removeAfter. The signing key does not change.
 * Refuses a new key that holds a private member, carries any member other than kty, crv, x, y and kid, is not a P-256
 * public key or is already in the set.
 */
export function rotate(publicSet: PublicKeySet, newPublicKey: unknown): PublicKeySet {
  const entries = readSetEntries(publicSet);
  const { jwk, kid } = readPublicKey(newPublicKey, NEW_KEY, "it", NEW_KEY_MEMBERS);
  if (entries.some((e) => e.kid === kid)) {
    throw new KeysError(NEW_KEY, `is already in ${PUBLIC_KEYS_VARIABLE} (kid ${kid})`);
  }
  return Object.freeze([...entries.map((e) => e.record), jwk]);
}

function requireWholeSeconds(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`activate: ${name} must be a whole number of seconds, 0 or more`);
  }
  return value;
}

/** The removeAfter activate gives a retiring key: now plus the access-token lifetime, the skew and the JWKS cache. */
export function retiringRemoveAfter(now: number, times: RotationTimes): number {
  return (
    requireWholeSeconds(now, "now") +
    requireWholeSeconds(times?.accessToken?.lifetimeSeconds, "accessToken.lifetimeSeconds") +
    requireWholeSeconds(times?.clockSkewSeconds, "clockSkewSeconds") +
    JWKS_CACHE_SECONDS
  );
}

/** Reads the staged private key: kty EC, crv P-256, 32-byte x, y and d; a kid member is ignored. */
function readStagedKey(value: unknown): { readonly jwk: Readonly<Es256PrivateJwk>; readonly kid: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new KeysError(STAGED_KEY, "is not a JSON object");
  }
  const j = value as Record<string, unknown>;
  for (const member of Object.keys(j)) {
    if (!STAGED_KEY_MEMBERS.has(member)) {
      throw new KeysError(STAGED_KEY, `has the member ${JSON.stringify(member)}, which a signing key may not carry`);
    }
  }
  const notPrivate = (): KeysError =>
    new KeysError(STAGED_KEY, "is not an ES256 private JWK (kty EC, crv P-256, x, y and d of 32 bytes)");
  if (base64urlDecode(j.d)?.length !== 32) throw notPrivate();
  let kid: string;
  try {
    kid = jwkThumbprintSync({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });
  } catch {
    throw notPrivate();
  }
  const jwk = { kty: "EC", crv: "P-256", x: j.x as string, y: j.y as string, d: j.d as string } as const;
  return { jwk: Object.freeze(jwk), kid };
}

/**
 * Step two: the staged key becomes the signing key. The staged key must already be in the public set (rotate put it
 * there) and loses any removeAfter it had; the key with retiringKid gets removeAfter = now + access-token lifetime +
 * skew + 300 seconds; every other key whose removeAfter is earlier than now is dropped. now is in whole seconds since
 * 1970. Activating a previous key that is still published (a rollback) works the same way.
 */
export function activate(
  publicSet: PublicKeySet,
  stagedKey: unknown,
  retiringKid: string,
  now: number,
  times: RotationTimes,
): Activation {
  const entries = readSetEntries(publicSet);
  const staged = readStagedKey(stagedKey);
  const removeAfter = retiringRemoveAfter(now, times);
  if (!entries.some((e) => e.kid === staged.kid)) {
    throw new KeysError(STAGED_KEY, `(kid ${staged.kid}) is not in ${PUBLIC_KEYS_VARIABLE}; run rotate first`);
  }
  if (typeof retiringKid !== "string" || !entries.some((e) => e.kid === retiringKid)) {
    throw new KeysError("retiringKid", `names no key in ${PUBLIC_KEYS_VARIABLE}`);
  }
  if (retiringKid === staged.kid) throw new KeysError(STAGED_KEY, "is the key being retired");

  const next: PublicKeyRecord[] = [];
  for (const { record, kid } of entries) {
    const { kty, crv, x, y } = record;
    if (kid === staged.kid) next.push(Object.freeze({ kty, crv, x, y }));
    else if (kid === retiringKid) next.push(Object.freeze({ kty, crv, x, y, removeAfter }));
    else if (isKeyLive(record, now)) next.push(record);
  }
  return Object.freeze({ signingKey: staged.jwk, publicSet: Object.freeze(next) });
}
