// trace: BRN-0001 BRN-0002 BRN-0003 BRN-0004 BRN-0005 BRN-0007 BRN-0008 BRN-0009 BRN-0010 BRN-0011 BRN-0012 BRN-0013 BRN-0014 BRN-0015 BRN-0016 BRN-0019 BRN-0020 BRN-0021 BRN-0022 BRN-0023 BRN-0024 BRN-0025 BRN-0026 BRN-0027 BRN-0028 BRN-0029 BRN-0031 BRN-0032 BRN-0033 BRN-0034 BRN-0035 BRN-0036 BRN-0037 BRN-0038 BRN-0039 BRN-0040 BRN-0041 BRN-0042 BRN-0043 BRN-0044 BRN-0045 BRN-0046 BRN-0047 BRN-0048 BRN-0049 BRN-0050 BRN-0051 BRN-0052 BRN-0053 BRN-0054 BRN-0055 REQ-0035 ARC-0025 IMP-0022
// createTestConfig() (ARC-0025): a valid configuration and secrets for core tests. The configuration is the object
// validateConfig returns, never a look-alike, so the factories that refuse any other object accept it (ARC-0004). The
// secrets come from fromEnv over an env object built here with freshly generated values. Nothing is read from
// process.env and nothing is written to it.

import type { AuthConfig, AuthConfigInput } from "../src/config/validate.js";
import { validateConfig } from "../src/config/validate.js";
import {
  type Es256PrivateJwk,
  type Es256PublicJwk,
  exportPrivateJwk,
  exportPublicJwk,
  jwkThumbprint,
} from "../src/crypto/ecdsa.js";
import { base64urlEncode } from "../src/crypto/encoding.js";
import { randomBytes } from "../src/crypto/random.js";
import { github } from "../src/providers/github.js";
import { type AuthSecrets, fromEnv } from "../src/secrets/index.js";
import { FAKE_GITHUB_CLIENT_ID } from "./fake-github.js";

export interface TestConfigOptions {
  /** Members laid over the default configuration input (a shallow merge) before validateConfig reads it. */
  readonly config?: Partial<AuthConfigInput>;
  /** Variables laid over the generated env; a variable set to undefined is removed. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface TestConfig {
  /** What validateConfig returned. */
  readonly config: AuthConfig;
  /** What fromEnv(env, "auth") returned. */
  readonly secrets: AuthSecrets;
  /** The env object fromEnv read, with the overrides applied. */
  readonly env: Readonly<Record<string, string>>;
  /** The generated signing key as a private JWK, its public part, and the public part's RFC 7638 thumbprint. */
  readonly signingJwk: Es256PrivateJwk;
  readonly publicJwk: Es256PublicJwk;
  readonly kid: string;
}

interface KeyMaterial {
  readonly signingJwk: Es256PrivateJwk;
  readonly publicJwk: Es256PublicJwk;
  readonly kid: string;
}

// Generating a P-256 key pair is the slow step, so one pair is made per test file (vitest gives each file its own module
// graph) and reused by every createTestConfig() call in it. Master secrets and GitHub credentials are fresh on every call.
let keyMaterial: Promise<KeyMaterial> | undefined;

function generateKeyMaterial(): Promise<KeyMaterial> {
  keyMaterial ??= (async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const signingJwk = await exportPrivateJwk(pair.privateKey);
    const publicJwk = await exportPublicJwk(pair.publicKey);
    return Object.freeze({ signingJwk, publicJwk, kid: await jwkThumbprint(publicJwk) });
  })();
  return keyMaterial;
}

/** Builds a valid configuration, its secrets and the env they were read from. */
export async function createTestConfig(options: TestConfigOptions = {}): Promise<TestConfig> {
  const { signingJwk, publicJwk, kid } = await generateKeyMaterial();
  const generated: Record<string, string | undefined> = {
    EVO_AUTH_SECRET: base64urlEncode(randomBytes(32)),
    EVO_AUTH_SIGNING_KEY: JSON.stringify(signingJwk),
    EVO_AUTH_PUBLIC_KEYS: JSON.stringify([publicJwk]),
    EVO_AUTH_GITHUB_CLIENT_ID: FAKE_GITHUB_CLIENT_ID,
    EVO_AUTH_GITHUB_CLIENT_SECRET: base64urlEncode(randomBytes(24)),
    ...options.env,
  };
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(generated)) if (value !== undefined) env[name] = value;

  const config = validateConfig({
    publicUrl: "https://app.example.com/auth",
    // The real provider with its default endpoints, which the fetch guard refuses; a test that signs in passes
    // github({ loginBase, apiBase }) from the fake's urls through the config override.
    providers: [github()],
    ...options.config,
  });
  const secrets = fromEnv(env, "auth");
  return Object.freeze({ config, secrets, env: Object.freeze(env), signingJwk, publicJwk, kid });
}
