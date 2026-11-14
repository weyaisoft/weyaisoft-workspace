// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 ARC-0007 IMP-0030
// The loader of ARC-0007: the active signing key, taken from the auth-role object through signingKey() and
// publicKeys(), refused unless its recomputed kid is in the public set, so every verifier knows the active kid
// before any token is signed with it. fromEnv already refuses a signing key whose public part is not in the set;
// this check stays as the invariant itself, over recomputed kids.

import { KeysError, PUBLIC_KEYS_VARIABLE, SIGNING_KEY_VARIABLE } from "./set.js";
import { type AuthSecrets, type SigningKeyEntry, isAuthSecrets } from "../secrets/index.js";

/** Throws a KeysError naming EVO_AUTH_SIGNING_KEY unless activeKid is one of the published kids. */
export function requireActiveKidPublished(activeKid: string, publishedKids: readonly string[]): void {
  if (!publishedKids.includes(activeKid)) {
    throw new KeysError(SIGNING_KEY_VARIABLE, `its recomputed kid ${activeKid} is not in ${PUBLIC_KEYS_VARIABLE}`);
  }
}

/** The active signing key and its recomputed kid, once the kid is known to be in the public set. */
export async function loadSigningKey(secrets: AuthSecrets): Promise<SigningKeyEntry> {
  if (!isAuthSecrets(secrets)) throw new TypeError("loadSigningKey: expected the auth-role object from fromEnv");
  const [signing, published] = await Promise.all([secrets.signingKey(), secrets.publicKeys()]);
  requireActiveKidPublished(
    signing.kid,
    published.map((entry) => entry.kid),
  );
  return signing;
}
