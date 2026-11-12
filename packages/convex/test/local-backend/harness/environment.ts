// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0011 REQ-0035 REQ-0072 REQ-0075 REQ-0076 TST-0047 TST-0068
// The deployment's throwaway environment, made in memory with core's own functions for every run: the master secret,
// the signing key and its public set, and GitHub credentials that are never used against GitHub. A spare key pair is
// made for the key-pickup case and a foreign one for the refused-token case. Nothing here is written anywhere.

import { base64urlEncode, exportPrivateJwk, exportPublicJwk, randomBytes, type Es256PrivateJwk, type Es256PublicJwk } from "../../../../core/dist/crypto/index.js";

/** A generated P-256 key pair as JWKs. */
export interface KeyPair {
  readonly privateJwk: Es256PrivateJwk;
  readonly publicJwk: Es256PublicJwk;
}

export async function newKeyPair(): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { privateJwk: await exportPrivateJwk(pair.privateKey), publicJwk: await exportPublicJwk(pair.publicKey) };
}

/** Everything one run's deployment and cases need, all throwaway. */
export interface RunEnvironment {
  /** The EVO_AUTH_* variables the deployment gets, by name. */
  readonly variables: Readonly<Record<string, string>>;
  readonly active: KeyPair;
  /** Added to EVO_AUTH_PUBLIC_KEYS by the key-pickup case. */
  readonly spare: KeyPair;
  /** Never in any set. */
  readonly foreign: KeyPair;
}

export async function newRunEnvironment(): Promise<RunEnvironment> {
  const active = await newKeyPair();
  const variables = {
    EVO_AUTH_SECRET: base64urlEncode(randomBytes(32)),
    EVO_AUTH_SIGNING_KEY: JSON.stringify(active.privateJwk),
    EVO_AUTH_PUBLIC_KEYS: JSON.stringify([active.publicJwk]),
    EVO_AUTH_GITHUB_CLIENT_ID: `Iv1.${Buffer.from(randomBytes(8)).toString("hex")}`,
    EVO_AUTH_GITHUB_CLIENT_SECRET: Buffer.from(randomBytes(20)).toString("hex"),
  };
  return { variables, active, spare: await newKeyPair(), foreign: await newKeyPair() };
}

/** Every value of the environment that must never appear in output: each variable and each private key's d. */
export function secretValues(environment: RunEnvironment): string[] {
  return [
    ...Object.values(environment.variables),
    environment.active.privateJwk.d,
    environment.spare.privateJwk.d,
    environment.foreign.privateJwk.d,
    JSON.stringify(environment.spare.privateJwk),
    JSON.stringify(environment.foreign.privateJwk),
  ];
}
