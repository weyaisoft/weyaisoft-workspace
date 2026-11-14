// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0020 REQ-0058 REQ-0068 ARC-0005 IMP-0008
// The branded type that storage operations take in place of a bare session id (ARC-0005, REQ-0081). It is
// declared here, not in crypto, because the Convex component bundles the storage entry and must hold no
// signing code, and lint refuses any import of the crypto module under storage (component-no-signing).
// Only verifyRefresh in crypto/refresh.ts makes a value of this type.

declare const verified: unique symbol;

/**
 * A refresh token whose MAC verified for the session id named in uat: its generation and the hash of its
 * nonce. Only verifyRefresh makes one, so a storage operation typed to take it cannot be handed an
 * unverified value. It carries no sid; the sid check happens inside verifyRefresh.
 */
export type VerifiedCandidate = {
  readonly generation: number;
  readonly nonceHash: string;
  readonly [verified]: true;
};
