// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 ARC-0007 IMP-0030
// The published key set (ARC-0007) and the jwks data URI Convex's auth config uses (ARC-0015, review 10 sections 1
// and 4). Both are built synchronously, so auth.config.ts can build its plain object at load. Each published key
// carries exactly kty, crv, x, y and its recomputed kid (IMP-0030): removeAfter is stripped and nothing else from the
// raw variable is published; a private member is refused by readSetEntries. The JWKS route itself is a later task;
// it takes jwksBody and JWKS_CACHE_CONTROL from here.

import { type PublicKeySet, readSetEntries } from "./set.js";
import { utf8 } from "../crypto/encoding.js";

/** How long a verifier may cache the JWKS, in seconds; activate adds it to a retiring key's removeAfter. */
export const JWKS_CACHE_SECONDS = 300;

/** The JWKS route's Cache-Control value. */
export const JWKS_CACHE_CONTROL = `public, max-age=${JWKS_CACHE_SECONDS}`;

/** One published key. */
export interface PublishedKey {
  readonly kty: "EC";
  readonly crv: "P-256";
  readonly x: string;
  readonly y: string;
  readonly kid: string;
}

/** The JWKS document. */
export interface Jwks {
  readonly keys: readonly PublishedKey[];
}

/** The JWKS document for a public set, each key with its recomputed kid. */
export function buildJwks(set: PublicKeySet): Jwks {
  const keys = readSetEntries(set).map(({ record, kid }) =>
    Object.freeze({ kty: record.kty, crv: record.crv, x: record.x, y: record.y, kid }),
  );
  return Object.freeze({ keys: Object.freeze(keys) });
}

/** The JWKS route's body: the JSON text of buildJwks. */
export function jwksBody(set: PublicKeySet): string {
  return JSON.stringify(buildJwks(set));
}

const DATA_URI_PREFIX = "data:text/plain;charset=utf-8;base64,";

/** The jwks data URI for Convex's customJwt provider: the JWKS body as standard base64 (not base64url). */
export function jwksDataUri(set: PublicKeySet): string {
  let binary = "";
  for (const byte of utf8(jwksBody(set))) binary += String.fromCharCode(byte);
  return DATA_URI_PREFIX + btoa(binary);
}
