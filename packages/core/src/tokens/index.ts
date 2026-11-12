// SPDX-License-Identifier: MIT
// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0026 BRN-0027 BRN-0029 BRN-0031 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0010 REQ-0012 REQ-0068 REQ-0069 ARC-0006 IMP-0009
// The access-token service of ARC-0006: the verifier and the claim types. The package's root exports are a later
// task. The signer is deliberately not exported here: only the signing pipeline imports it, from
// ./sign.js, so a module that verifies on the render side never reaches signing code.

export { type AccessTokenClaims, CLAIM_NAMES, MAX_TOKEN_LENGTH } from "./claims.js";
export {
  ACCESS_TOKEN_FAILURES,
  type AccessTokenFailure,
  type AccessTokenVerifier,
  type AccessTokenVerifierOptions,
  type VerifyAccessTokenResult,
  createAccessTokenVerifier,
} from "./verify.js";
