// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0026 REQ-0045 REQ-0051 REQ-0072 ARC-0007 ARC-0015 IMP-0040
// authConfigProvider (REQ-0026, ARC-0015, ARC-0007): the customJwt entry for the app's convex/auth.config.ts. Convex
// verifies tokens against a data-URI JWKS built synchronously from EVO_AUTH_PUBLIC_KEYS, the one public-key value,
// so the deployment never fetches its own JWKS and there is no second copy of the keys. Each key in it is exactly kty,
// crv, x, y and its recomputed kid, with no removeAfter and nothing private. The issuer is publicUrl, the token's iss,
// and applicationID is appId, the token's aud.

import { createGetAuth, fromEnv, jwksDataUri, publicSetOf, type AuthConfig } from "@evo-auth/core";
import { deploymentEnv } from "./env.js";

/** The customJwt provider entry, a plain object Convex reads from auth.config.ts. */
export interface CustomJwtProvider {
  readonly type: "customJwt";
  readonly issuer: string;
  readonly applicationID: string;
  readonly algorithm: "ES256";
  readonly jwks: string;
}

/**
 * Returns the customJwt entry, synchronously. The public set comes from fromEnv(process.env, "render"), so a missing
 * or malformed EVO_AUTH_PUBLIC_KEYS is refused naming the variable. The config is checked as getAuth checks it:
 * createGetAuth refuses an object validateConfig did not return before reading any member of it.
 */
export function authConfigProvider(config: AuthConfig): CustomJwtProvider {
  const secrets = fromEnv(deploymentEnv(), "render");
  createGetAuth(config, secrets);
  return Object.freeze({
    type: "customJwt",
    issuer: config.publicUrl,
    applicationID: config.appId,
    algorithm: "ES256",
    jwks: jwksDataUri(publicSetOf(secrets)),
  });
}
